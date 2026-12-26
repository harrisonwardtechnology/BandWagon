import crypto from "node:crypto";
import pg from "pg";

// People, communities and rides for the /api/v1 request tests, written straight to the database.

const authSecret = process.env.AUTH_SECRET || process.env.DATA_ENCRYPTION_KEY;

export function tokenHash(token: string) {
  return crypto.createHmac("sha256", authSecret!).update(`session:${token}`).digest("hex");
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** One for each spec file. Call remove() and then pool.end() when it's done. */
export function createV1Seeds() {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : false });
  const createdOrganizations: string[] = [];
  const createdPeople: string[] = [];
  const createdHouseholds: string[] = [];

  async function seedOrganization(slug: string) {
    const org = await pool.query(
      "insert into organizations(name,display_name,slug,status,discoverability,pickup_verification_mode) values($1,$1,$2,'active','unlisted','off') returning id",
      [`BandWagon ${slug}`, slug],
    );
    createdOrganizations.push(org.rows[0].id);
    return org.rows[0].id as string;
  }

  /** An active adult member of one community. Returns the user account id. */
  async function seedAccount(displayName: string, organizationId: string) {
    const household = await pool.query("insert into households(name,status) values($1,'active') returning id", [`${displayName} Household`]);
    createdHouseholds.push(household.rows[0].id);
    const person = await pool.query("insert into people(household_id,display_name,person_type,status) values($1,$2,'adult','active') returning id", [household.rows[0].id, displayName]);
    createdPeople.push(person.rows[0].id);
    const account = await pool.query("insert into user_accounts(person_id,status,onboarding_completed_at) values($1,'active',now()) returning id", [person.rows[0].id]);
    await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [organizationId, person.rows[0].id]);
    return account.rows[0].id as string;
  }

  async function seedAppSession(userAccountId: string, label = "Test iPhone"): Promise<{ token: string; deviceId: string }> {
    const token = crypto.randomBytes(32).toString("base64url");
    const device = await pool.query("insert into app_devices(user_account_id,platform,label) values($1,'ios',$2) returning id", [userAccountId, label]);
    await pool.query("insert into auth_sessions(user_account_id,token_hash,expires_at,client_kind,device_id) values($1,$2,now()+interval '1 day','ios',$3)", [userAccountId, tokenHash(token), device.rows[0].id]);
    return { token, deviceId: device.rows[0].id };
  }

  /** Signs in on the website. Send the token as the bw_session cookie. */
  async function seedWebSession(userAccountId: string): Promise<{ token: string }> {
    const token = crypto.randomBytes(32).toString("base64url");
    await pool.query("insert into auth_sessions(user_account_id,token_hash,expires_at) values($1,$2,now()+interval '1 day')", [userAccountId, tokenHash(token)]);
    return { token };
  }

  const personIdFor = async (userAccountId: string) => (await pool.query("select person_id from user_accounts where id=$1", [userAccountId])).rows[0].person_id as string;

  async function seedEvent(organizationId: string, title: string) {
    const event = await pool.query("insert into events(organization_id,title,starts_at) values($1,$2,now()+interval '1 day') returning id", [organizationId, title]);
    return event.rows[0].id as string;
  }

  async function seedRideRequest(organizationId: string, eventId: string, userAccountId: string) {
    const personId = await personIdFor(userAccountId);
    const rideRequest = await pool.query(
      "insert into ride_requests(organization_id,event_id,requester_person_id,passenger_person_id,direction,created_via) values($1,$2,$3,$3,'to_event','user') returning id",
      [organizationId, eventId, personId],
    );
    return rideRequest.rows[0].id as string;
  }

  /** A confirmed carpool for one ride request, with an accepted offer from a driver in that community. */
  async function seedRide(organizationId: string, eventId: string | null, rideRequestId: string, driverAccountId: string) {
    const driverId = await personIdFor(driverAccountId);
    await pool.query("insert into driver_profiles(person_id,default_capacity,status,willing_by_default) values($1,4,'active',true) on conflict do nothing", [driverId]);
    await pool.query("insert into driver_organization_settings(organization_id,driver_person_id,status,default_capacity,willing_by_default) values($1,$2,'active',4,true) on conflict do nothing", [organizationId, driverId]);
    const offer = await pool.query("insert into ride_offers(ride_request_id,driver_person_id,seats_offered,status) values($1,$2,3,'accepted') returning id", [rideRequestId, driverId]);
    const ride = await pool.query(
      "insert into rides(organization_id,event_id,ride_request_id,accepted_offer_id,driver_person_id) values($1,$2,$3,$4,$5) returning id",
      [organizationId, eventId, rideRequestId, offer.rows[0].id, driverId],
    );
    await pool.query("insert into ride_passengers(ride_id,person_id,ride_request_id) select $1,passenger_person_id,id from ride_requests where id=$2 on conflict do nothing", [ride.rows[0].id, rideRequestId]);
    await pool.query("update ride_requests set status='matched' where id=$1", [rideRequestId]);
    return ride.rows[0].id as string;
  }

  /** Deletes everything seeded here, and what belongs to it. */
  async function remove() {
    if (createdOrganizations.length) await pool.query("delete from organizations where id=any($1::uuid[])", [createdOrganizations]);
    if (createdPeople.length) await pool.query("delete from people where id=any($1::uuid[])", [createdPeople]);
    if (createdHouseholds.length) await pool.query("delete from households where id=any($1::uuid[])", [createdHouseholds]);
  }

  return { pool, createdPeople, createdHouseholds, remove, personIdFor, seedOrganization, seedAccount, seedAppSession, seedWebSession, seedEvent, seedRideRequest, seedRide };
}
