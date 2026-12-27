import crypto from "node:crypto";
import type { PoolClient } from "pg";
import type { SessionIdentity } from "@/lib/auth";
import { assertCanActForChild, canActForChild, delegateNotificationRecipients, guardianIdsForChild } from "@/lib/child-access";
import { getDb } from "@/lib/db";
import { queueNotification } from "@/lib/notification-queue";
import {
  checkInRefusal,
  parseRideCode,
  passesAvailable,
  passWindow,
  REFUSAL_TEXT,
  shouldMarkPickedUp,
  type CheckInMethod,
} from "@/lib/ride-pass-policy";
import { requestWaitlistProcessing } from "@/lib/ride-waitlist-queue";

// Ride passes: the rider shows a QR, the assigned driver scans it.
// Rules are in ride-pass-policy.ts. See docs/RIDE-PASSES.md.

type Scope = string | null | undefined;
export type ScanResult = {
  result: "checked_in" | "already" | "refused";
  message: string;
  riderName?: string;
  rideId?: string;
  ridersLeft?: number;
  checkedInAt?: string;
};

function dbRequired() {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  return db;
}

function secret() {
  const value = process.env.AUTH_SECRET || process.env.DATA_ENCRYPTION_KEY;
  if (!value) throw new Error("AUTH_SECRET or DATA_ENCRYPTION_KEY is required");
  return value;
}

/** 256-bit code rebuilt on demand, so the code itself is never stored. */
function makeToken(kind: "ride-pass" | "rider-badge", id: string, nonce: string) {
  return crypto.createHmac("sha256", secret()).update(`${kind}:${id}:${nonce}`).digest("base64url");
}

// The code is random and long, so a plain hash is safe. Leaving the server
// secret out means printed badges keep working if that secret is ever changed.
function tokenHash(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function newNonce() {
  return crypto.randomBytes(18).toString("base64url");
}

function assertNotSupport(identity: SessionIdentity) {
  if (identity.supportMode) throw new Error("Support View cannot open or use ride passes");
}

const REFUSED = (reason: keyof typeof REFUSAL_TEXT): ScanResult => ({ result: "refused", message: REFUSAL_TEXT[reason] });

function rideWindow(ride: any) {
  return passWindow({
    scheduledPickupAt: ride.scheduled_pickup_at,
    eventStartsAt: ride.event_starts_at,
    eventEndsAt: ride.event_ends_at,
    eventAllDay: ride.event_all_day,
  });
}

/** Everyone still on the ride. A rider confirmed with the older two-sided check counts as in. */
async function loadRiders(client: Pick<PoolClient, "query">, rideId: string) {
  return (await client.query(
    `select rp.person_id,coalesce(nullif(p.preferred_name,''),p.display_name) as name,p.person_type,rr.requester_person_id,
            (o.pickup_verification_mode='required' or exists(select 1 from guardian_relationships gr where gr.minor_person_id=rp.person_id and gr.require_verified_pickup=true)) as verified_required,
            coalesce(pass.checked_in_at,(select h.verified_at from ride_pickup_handshakes h where h.ride_id=rp.ride_id and h.passenger_person_id=rp.person_id and h.status='verified' limit 1)) as checked_in_at,
            pass.check_in_method
       from ride_passengers rp
       join rides r on r.id=rp.ride_id
       join organizations o on o.id=r.organization_id
       join people p on p.id=rp.person_id
       left join ride_requests rr on rr.id=rp.ride_request_id
       left join ride_passes pass on pass.ride_id=rp.ride_id and pass.person_id=rp.person_id
      where rp.ride_id=$1 and rp.assignment_status in ('confirmed','completed')
      order by name,rp.person_id`,
    [rideId]
  )).rows;
}

/**
 * Who may open a rider's pass: the rider, a guardian, a trusted adult who can
 * see ride details, or the adult who asked for another adult's ride. Never the
 * driver (unless the driver is the child's own guardian), because holding the
 * pass is what proves the rider is there.
 */
async function mayShowPass(identity: SessionIdentity, ride: any, rider: any) {
  const isDriver = identity.personId === ride.driver_person_id;
  if (identity.personId === rider.person_id) return !isDriver;
  const access = await canActForChild(identity, rider.person_id, "view_ride_details", { organizationId: ride.organization_id });
  if (access.allowed) return !isDriver || access.via === "guardian";
  return !isDriver && rider.person_type === "adult" && identity.personId === rider.requester_person_id;
}

/** pickupAt falls back to the event's start, which isn't a time when the event is all day. These say which it is. */
function rideTimes(ride: any) {
  return {
    scheduledPickupAt: ride.scheduled_pickup_at,
    eventStartsAt: ride.event_starts_at,
    eventAllDay: Boolean(ride.event_starts_at && ride.event_all_day),
  };
}

/** A ride and the riders whose passes this person may show for it. Every way to a pass goes through this. */
async function passesToShowFor(identity: SessionIdentity, rideId: string, scope: Scope) {
  assertNotSupport(identity);
  const db = dbRequired();
  const ride = (await db.query(
    `select r.id,r.organization_id,r.driver_person_id,r.status,r.scheduled_pickup_at,o.pickup_verification_mode,
            e.title as event_title,e.starts_at as event_starts_at,e.ends_at as event_ends_at,e.all_day as event_all_day,
            coalesce(nullif(d.preferred_name,''),d.display_name) as driver_name,
            nullif(trim(concat_ws(' ',dp.vehicle_color,dp.vehicle_make,dp.vehicle_model)),'') as vehicle,dp.vehicle_label
       from rides r join organizations o on o.id=r.organization_id join people d on d.id=r.driver_person_id
       left join driver_profiles dp on dp.person_id=r.driver_person_id left join events e on e.id=r.event_id
      where r.id::text=$1`,
    [rideId]
  )).rows[0];
  if (!ride || (scope && scope !== ride.organization_id)) throw new Error("Ride not found");

  const over = ["completed", "cancelled", "no_show"].includes(ride.status);
  const riders = [];
  let allowed = false;
  for (const rider of await loadRiders(db, ride.id)) {
    if (!(await mayShowPass(identity, ride, rider))) continue;
    allowed = true;
    if (!passesAvailable(ride.pickup_verification_mode, rider.verified_required)) continue;
    riders.push({ personId: rider.person_id as string, name: rider.name, checkedInAt: rider.checked_in_at, usable: !over && !rider.checked_in_at });
  }
  // Same answer as a ride that does not exist, so ride ids cannot be probed.
  if (!allowed) throw new Error("Ride not found");
  return { ride, riders, window: rideWindow(ride) };
}

/** The passes this person may show for a ride. */
export async function getRidePasses(identity: SessionIdentity, rideId: string, scope?: Scope) {
  const { ride, riders, window } = await passesToShowFor(identity, rideId, scope);
  const passes = [];
  for (const { personId, name, checkedInAt, usable } of riders) {
    // A used or finished pass has no code left to copy.
    const token = usable ? (await openPass(ride.id, personId)).token : null;
    passes.push({ personId, name, token, checkedInAt });
  }
  return {
    rideId: ride.id,
    status: ride.status,
    title: ride.event_title || "Your Ride",
    pickupAt: ride.scheduled_pickup_at || ride.event_starts_at,
    ...rideTimes(ride),
    driverName: ride.driver_name,
    vehicle: ride.vehicle || ride.vehicle_label || null,
    opensAt: window?.opensAt ?? null,
    passes,
  };
}

/** Who is in, for the riders getRidePasses lists and in its order. It only reads: no pass row is made or changed, and no code is worked out. */
export async function getRidePassesStatus(identity: SessionIdentity, rideId: string, scope?: Scope) {
  const { ride, riders } = await passesToShowFor(identity, rideId, scope);
  return {
    rideId: ride.id as string,
    status: ride.status,
    passes: riders.map(({ personId, checkedInAt }) => ({ personId, checkedInAt })),
  };
}

/**
 * One rider's pass, to keep somewhere other than the passes page, such as Apple
 * Wallet. It names no one. `pass` is null once it's used or the ride is over, and
 * a rider whose pass this person may not show is a ride that does not exist.
 */
export async function getRidePassFor(identity: SessionIdentity, rideId: string, personId: string, scope?: Scope) {
  const { ride, riders, window } = await passesToShowFor(identity, rideId, scope);
  const index = riders.findIndex((rider) => rider.personId === personId);
  if (index < 0) throw new Error("Ride not found");
  return {
    pass: riders[index].usable ? await openPass(ride.id, personId) : null,
    ...rideTimes(ride),
    closesAt: window?.closesAt ?? null,
    riderNumber: index + 1,
    riderCount: riders.length,
  };
}

/** The row and the code of a pass that can still be used. Makes the row the first time. */
async function openPass(rideId: string, personId: string): Promise<{ id: string; token: string }> {
  const db = dbRequired();
  await db.query(`insert into ride_passes(ride_id,person_id,nonce) values($1,$2,$3) on conflict (ride_id,person_id) do nothing`, [rideId, personId, newNonce()]);
  const pass = (await db.query(`select id,nonce,code_hash from ride_passes where ride_id=$1 and person_id=$2`, [rideId, personId])).rows[0];
  const token = makeToken("ride-pass", pass.id, pass.nonce);
  const hash = tokenHash(token);
  if (pass.code_hash !== hash) await db.query(`update ride_passes set code_hash=$2,updated_at=now() where id=$1`, [pass.id, hash]);
  return { id: pass.id, token };
}

/** The signed-in driver's rides that are happening now, with who is in and who is not. */
export async function getDriverRoster(identity: SessionIdentity, scope?: Scope) {
  assertNotSupport(identity);
  const db = dbRequired();
  const rides = (await db.query(
    `select r.id,r.status,r.scheduled_pickup_at,o.pickup_verification_mode,e.title as event_title,e.starts_at as event_starts_at,e.ends_at as event_ends_at,e.all_day as event_all_day
       from rides r join organizations o on o.id=r.organization_id left join events e on e.id=r.event_id
      where r.driver_person_id=$1 and r.organization_id=any($2::uuid[]) and ($3::uuid is null or r.organization_id=$3::uuid)
        and r.status in ('confirmed','driver_en_route','arrived','picked_up')
      order by coalesce(r.scheduled_pickup_at,e.starts_at,r.created_at) limit 50`,
    [identity.personId, identity.organizationIds, scope || null]
  )).rows;
  const now = new Date();
  const active = [];
  for (const ride of rides) {
    const window = rideWindow(ride);
    if (window && (now < window.opensAt || now > window.closesAt)) continue;
    const riders = (await loadRiders(db, ride.id)).filter(r => passesAvailable(ride.pickup_verification_mode, r.verified_required));
    if (!riders.length) continue;
    active.push({
      rideId: ride.id,
      status: ride.status,
      title: ride.event_title || "Ride",
      pickupAt: ride.scheduled_pickup_at || ride.event_starts_at,
      ...rideTimes(ride),
      riders: riders.map(r => ({ personId: r.person_id, name: r.name, checkedInAt: r.checked_in_at, needsPass: r.verified_required })),
    });
  }
  return active;
}

export async function scanRideCode(identity: SessionIdentity, raw: unknown, scope?: Scope): Promise<ScanResult> {
  assertNotSupport(identity);
  const code = parseRideCode(raw);
  if (!code) return REFUSED("invalid");
  const db = dbRequired();
  if (code.kind === "pass") {
    const pass = (await db.query(`select ride_id,person_id from ride_passes where code_hash=$1`, [tokenHash(code.token)])).rows[0];
    return pass ? checkIn(identity, pass.ride_id, pass.person_id, "pass", scope) : REFUSED("invalid");
  }
  const badge = (await db.query(`select person_id from rider_badges where code_hash=$1 and revoked_at is null`, [tokenHash(code.token)])).rows[0];
  if (!badge) return REFUSED("invalid");
  // A badge says who the rider is, not which ride. Look only at this driver's
  // own rides in communities they are in, or in this one when one is named, and prefer one that is underway and still waiting for them.
  const rides = (await db.query(
    `select r.id,r.status,r.scheduled_pickup_at,e.starts_at as event_starts_at,e.ends_at as event_ends_at,e.all_day as event_all_day
       from rides r join ride_passengers rp on rp.ride_id=r.id and rp.person_id=$2 and rp.assignment_status='confirmed'
       left join events e on e.id=r.event_id left join ride_passes pass on pass.ride_id=r.id and pass.person_id=rp.person_id
      where r.driver_person_id=$1 and r.organization_id=any($4::uuid[]) and ($3::uuid is null or r.organization_id=$3::uuid) and r.status in ('confirmed','driver_en_route','arrived','picked_up')
      order by (r.status='confirmed'),(pass.checked_in_at is not null),coalesce(r.scheduled_pickup_at,e.starts_at,r.created_at) limit 20`,
    [identity.personId, badge.person_id, scope || null, identity.organizationIds]
  )).rows;
  if (!rides.length) return REFUSED("wrong_ride");
  const now = new Date();
  const today = rides.find(ride => { const w = rideWindow(ride); return !w || (now >= w.opensAt && now <= w.closesAt); });
  return checkIn(identity, (today || rides[0]).id, badge.person_id, "badge", scope);
}

export async function checkOffRider(identity: SessionIdentity, rideId: string, personId: string, scope?: Scope) {
  assertNotSupport(identity);
  return checkIn(identity, rideId, personId, "list", scope);
}

async function checkIn(identity: SessionIdentity, rideId: string, personId: string, method: CheckInMethod, scope: Scope): Promise<ScanResult> {
  const client = await dbRequired().connect();
  let done: { ride: any; rider: any; ridersLeft: number; pickedUp: boolean; at: string } | null = null;
  try {
    await client.query("BEGIN");
    // Locking the ride makes two scans, or a scan and a cancellation, take turns.
    const ride = (await client.query(
      `select r.id,r.organization_id,r.driver_person_id,r.ride_request_id,r.status,r.scheduled_pickup_at,o.pickup_verification_mode,
              e.starts_at as event_starts_at,e.ends_at as event_ends_at,e.all_day as event_all_day
         from rides r join organizations o on o.id=r.organization_id left join events e on e.id=r.event_id
        where r.id::text=$1 for update of r`,
      [rideId]
    )).rows[0];
    const mine = ride && ride.driver_person_id === identity.personId && identity.organizationIds.includes(ride.organization_id) && (!scope || scope === ride.organization_id);
    const riders = mine ? await loadRiders(client, ride.id) : [];
    const rider = riders.find(r => r.person_id === personId);
    if (!mine || !rider) {
      // Tell the wrong driver nothing about the rider or the ride.
      if (ride) await recordRefusal(client, ride, identity, method, "wrong_ride");
      await client.query("COMMIT");
      return REFUSED("wrong_ride");
    }
    const refusal = passesAvailable(ride.pickup_verification_mode, rider.verified_required)
      ? checkInRefusal({ rideStatus: ride.status, method, verifiedRequired: rider.verified_required, window: rideWindow(ride), now: new Date() })
      : "invalid" as const;
    if (rider.checked_in_at && refusal !== "ride_over") {
      await client.query("COMMIT");
      return { result: "already", message: `${rider.name} already checked in.`, riderName: rider.name, rideId: ride.id, checkedInAt: rider.checked_in_at, ridersLeft: riders.filter(r => !r.checked_in_at).length };
    }
    if (refusal) {
      await recordRefusal(client, ride, identity, method, refusal);
      await client.query("COMMIT");
      return { ...REFUSED(refusal), rideId: ride.id };
    }

    // Checking someone in means the car is there.
    if (ride.status === "driver_en_route") {
      await client.query(`update rides set status='arrived',driver_arrived_at=coalesce(driver_arrived_at,now()),updated_at=now() where id=$1`, [ride.id]);
      await recordStatus(client, ride, identity, "ride_status_changed", "driver_en_route", "arrived", { via: "ride_pass" });
      ride.status = "arrived";
    }
    const at = (await client.query(
      `insert into ride_passes(ride_id,person_id,nonce,checked_in_at,checked_in_by_person_id,check_in_method) values($1,$2,$3,now(),$4,$5)
       on conflict (ride_id,person_id) do update set checked_in_at=now(),checked_in_by_person_id=excluded.checked_in_by_person_id,check_in_method=excluded.check_in_method,updated_at=now()
       returning checked_in_at`,
      [ride.id, personId, newNonce(), identity.personId, method]
    )).rows[0].checked_in_at;
    await client.query(`update ride_passengers set pickup_confirmed_at=now() where ride_id=$1 and person_id=$2`, [ride.id, personId]);
    await recordStatus(client, ride, identity, "rider_checked_in", ride.status, ride.status, { method, passengerPersonId: personId });
    const ridersLeft = riders.filter(r => !r.checked_in_at && r.person_id !== personId).length;
    const pickedUp = shouldMarkPickedUp(ride.status, ridersLeft) && await markPickedUp(client, ride, identity);
    await client.query("COMMIT");
    done = { ride, rider, ridersLeft, pickedUp, at };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  if (done.pickedUp) await requestWaitlistProcessing(done.ride.id, "ride_picked_up");
  await notifyFamily(done.ride, done.rider, identity.personId);
  return { result: "checked_in", message: `${done.rider.name} is checked in.`, riderName: done.rider.name, rideId: done.ride.id, ridersLeft: done.ridersLeft, checkedInAt: done.at };
}

/**
 * The database guard refuses "picked up" until the primary rider is verified
 * (for example, a guardian turned the setting on after a name was tapped). That
 * must not undo the check-in, so the ride just stays at "arrived".
 */
async function markPickedUp(client: PoolClient, ride: any, identity: SessionIdentity) {
  await client.query("SAVEPOINT picked_up");
  try {
    await client.query(`update rides set status='picked_up',picked_up_at=coalesce(picked_up_at,now()),updated_at=now() where id=$1`, [ride.id]);
  } catch (error) {
    if ((error as { code?: string }).code !== "P0001") throw error;
    await client.query("ROLLBACK TO SAVEPOINT picked_up");
    return false;
  }
  await recordStatus(client, ride, identity, "ride_status_changed", "arrived", "picked_up", { via: "ride_pass" });
  return true;
}

async function recordStatus(client: PoolClient, ride: any, identity: SessionIdentity, type: string, from: string, to: string, metadata: Record<string, unknown>) {
  await client.query(
    `insert into ride_status_events(ride_id,ride_request_id,actor_person_id,event_type,from_status,to_status,metadata) values($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [ride.id, ride.ride_request_id, identity.personId, type, from, to, JSON.stringify(metadata)]
  );
}

async function recordRefusal(client: PoolClient, ride: any, identity: SessionIdentity, method: CheckInMethod, reason: string) {
  await recordStatus(client, ride, identity, "check_in_refused", ride.status, ride.status, { method, reason });
}

/** Best effort. No names: the message can show on a locked screen. */
async function notifyFamily(ride: any, rider: any, driverPersonId: string) {
  try {
    const people = new Set<string>();
    if (rider.person_type === "minor") {
      for (const id of await guardianIdsForChild(rider.person_id)) people.add(id);
      for (const id of await delegateNotificationRecipients(rider.person_id, ride.organization_id)) people.add(id);
    } else if (rider.requester_person_id) {
      people.add(String(rider.requester_person_id));
    }
    people.delete(driverPersonId);
    people.delete(String(rider.person_id));
    await Promise.allSettled([...people].map(personId => queueNotification({
      notificationType: "rider_checked_in",
      title: "Your Rider Is Checked In",
      body: "Your rider is checked in with their driver.",
      personId,
      organizationId: ride.organization_id,
      url: "/app/rides",
    })));
  } catch {
    // The check-in already happened. A failed notice must not undo it.
  }
}

// Printed badges

async function assertBadgeGuardian(identity: SessionIdentity, personId: string) {
  assertNotSupport(identity);
  if (identity.personId === personId) throw new Error("Only a guardian can manage a rider badge");
  await assertCanActForChild(identity, personId, "edit_child_profile", { message: "Only a guardian can manage a rider badge" });
  const child = (await dbRequired().query(
    `select coalesce(nullif(p.preferred_name,''),p.display_name) as name,
            exists(select 1 from guardian_consents gc where gc.minor_person_id=p.id and gc.consent_type='platform_minor_use' and gc.status='active') as consented
       from people p where p.id=$1 and p.person_type='minor' and p.status='active'`,
    [personId]
  )).rows[0];
  if (!child) throw new Error("Only a guardian can manage a rider badge");
  return child as { name: string; consented: boolean };
}

export async function getRiderBadge(identity: SessionIdentity, personId: string) {
  const child = await assertBadgeGuardian(identity, personId);
  const badge = (await dbRequired().query(`select id,nonce,code_hash,created_at from rider_badges where person_id=$1 and revoked_at is null`, [personId])).rows[0];
  if (!badge) return { name: child.name, badge: null };
  const token = makeToken("rider-badge", badge.id, badge.nonce);
  // After a server secret change the printed badge still works, but this page can
  // no longer redraw it. Say so instead of showing a code that will not scan.
  return { name: child.name, badge: { createdAt: badge.created_at, token: tokenHash(token) === badge.code_hash ? token : null } };
}

/** Makes a new badge. Any earlier badge for this child stops working. */
export async function createRiderBadge(identity: SessionIdentity, personId: string) {
  const child = await assertBadgeGuardian(identity, personId);
  if (!child.consented) throw new Error("Turn on Guardian Consent for this child first");
  const client = await dbRequired().connect();
  try {
    await client.query("BEGIN");
    await client.query(`select id from people where id=$1 for update`, [personId]);
    await client.query(`update rider_badges set revoked_at=now() where person_id=$1 and revoked_at is null`, [personId]);
    const id = crypto.randomUUID();
    const nonce = newNonce();
    await client.query(`insert into rider_badges(id,person_id,nonce,code_hash,created_by_person_id) values($1,$2,$3,$4,$5)`, [id, personId, nonce, tokenHash(makeToken("rider-badge", id, nonce)), identity.personId]);
    await badgeAudit(client, identity, personId, "rider_badge.created");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return getRiderBadge(identity, personId);
}

export async function revokeRiderBadge(identity: SessionIdentity, personId: string) {
  await assertBadgeGuardian(identity, personId);
  const db = dbRequired();
  const revoked = await db.query(`update rider_badges set revoked_at=now() where person_id=$1 and revoked_at is null`, [personId]);
  if (revoked.rowCount) await badgeAudit(db, identity, personId, "rider_badge.turned_off");
  return getRiderBadge(identity, personId);
}

async function badgeAudit(db: Pick<PoolClient, "query">, identity: SessionIdentity, personId: string, action: string) {
  await db.query(
    `insert into audit_events(actor_person_id,on_behalf_of_person_id,action,target_type,target_id) values($1,$2::uuid,$3,'person',$2::text)`,
    [identity.personId, personId, action]
  );
}
