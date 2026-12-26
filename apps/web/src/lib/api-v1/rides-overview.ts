import type { SessionIdentity } from "@/lib/auth";
import { mapRideOverview, nextStatusesFor, trustedAdultMayCancel, type HelpedChild, type RideFacts, type RideOverview } from "@/lib/api-v1/ride-overview-map";
import type { Repeat } from "@/lib/api-v1/ride-route";
import { canActForChild } from "@/lib/child-access";
import { getDb } from "@/lib/db";
import { DELEGATE_SCOPES, type ChildAction } from "@/lib/household-delegate-policy";
import { getDelegateOverview } from "@/lib/household-delegates";
import { platformOrigin } from "@/lib/platform-hosts";
import { getProductDashboard } from "@/lib/product";

export type { RideOverview };

type Row = Record<string, any>;

function dbRequired() {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  return db;
}

/** Which of these people are active members of the community. */
async function membersAmong(personIds: string[], organizationId: string) {
  const result = await dbRequired().query(
    `select distinct person_id from memberships where organization_id=$1 and person_id=any($2::uuid[]) and status='active'`,
    [organizationId, personIds],
  );
  return new Set<string>(result.rows.map((row) => row.person_id));
}

/**
 * Which of these events a member may see, with when each starts. The website has
 * no rule for members yet and nothing records who a group event is for, so only
 * events for the whole community are shown.
 */
async function eventsForMembers(eventIds: string[], organizationId: string) {
  const result = await dbRequired().query(
    `select id,starts_at from events where organization_id=$1 and id=any($2::uuid[]) and visibility='organization'`,
    [organizationId, eventIds],
  );
  return new Map<string, Date | null>(result.rows.map((row) => [row.id, row.starts_at]));
}

/**
 * The event behind each of these rides, requests and places in line, where there is
 * one: whether it's all day, and whether anyone set a time on the ride. The library's
 * rows don't say. IDs from the three tables never match, so one list holds them all.
 * A place in line has the same event and time as the website's departure for it.
 */
async function eventsBehind(organizationId: string, rideIds: string[], requestIds: string[], entryIds: string[]) {
  const result = await dbRequired().query(
    `select item.id,item.event_id,e.all_day,item.timed from (
       select r.id,r.event_id,coalesce(r.scheduled_pickup_at,rr.requested_pickup_at) is not null as timed
         from rides r join ride_requests rr on rr.id=r.ride_request_id where r.organization_id=$1 and r.id=any($2::uuid[])
       union all select id,event_id,requested_pickup_at is not null from ride_requests where organization_id=$1 and id=any($3::uuid[])
       union all select w.id,w.event_id,r.scheduled_pickup_at is not null
         from ride_waitlist_entries w join rides r on r.id=w.ride_id where w.organization_id=$1 and w.id=any($4::uuid[])
     ) item join events e on e.id=item.event_id where e.organization_id=$1`,
    [organizationId, rideIds, requestIds, entryIds],
  );
  return result.rows as { id: string; event_id: string; all_day: boolean; timed: boolean }[];
}

/** What canActForChild says about each of these riders. It decides every ride action too. */
async function decisionsFor(identity: SessionIdentity, organizationId: string, passengerIds: string[], action: ChildAction) {
  const unique = [...new Set(passengerIds)];
  return new Map(await Promise.all(unique.map(async (id) => [id, await canActForChild(identity, id, action, { organizationId })] as const)));
}

/** Which of these riders the person may do something for. */
async function ridersAllowed(identity: SessionIdentity, organizationId: string, passengerIds: string[], action: ChildAction) {
  const decisions = await decisionsFor(identity, organizationId, passengerIds, action);
  return new Set([...decisions].filter(([, decision]) => decision.allowed).map(([id]) => id));
}

const byId = (rows: Row[]) => [...new Map(rows.map((row) => [row.id, row])).values()];

/**
 * The other families' children this person helps, with the rows the household page
 * shows them. getDelegateOverview decides what those are, and canActForChild what the
 * person may do. A child in the person's own family is left to the dashboard.
 */
async function childrenHelped(identity: SessionIdentity, organizationId: string, familyIds: string[]): Promise<HelpedChild[]> {
  const { families } = await getDelegateOverview(identity);
  // One child can come from two households.
  const found = new Map<string, Row>();
  for (const family of families) {
    if (family.state !== "active") continue;
    for (const child of family.children as Row[]) {
      if (familyIds.includes(child.id)) continue;
      const before = found.get(child.id);
      const rows = (list: string) => byId([...(before?.[list] ?? []), ...child[list].filter((row: Row) => row.organization_id === organizationId)]);
      found.set(child.id, { id: child.id, name: child.name, requests: rows("requests"), pendingApprovals: rows("pendingApprovals"), rides: rows("rides") });
    }
  }
  if (!found.size) return [];
  const memberIds = [...await membersAmong([...found.keys()], organizationId)];
  const [starters, ...allowed] = await Promise.all([
    dbRequired().query(
      `select r.id,rr.passenger_person_id from rides r join ride_requests rr on rr.id=r.ride_request_id where r.organization_id=$1 and r.id=any($2::uuid[])`,
      [organizationId, [...found.values()].flatMap((child) => child.rides.map((ride: Row) => ride.id))],
    ),
    ...DELEGATE_SCOPES.map((scope) => ridersAllowed(identity, organizationId, memberIds, scope)),
  ]);
  return [...found.values()].map((child) => ({
    id: child.id,
    name: child.name,
    mayDo: DELEGATE_SCOPES.filter((_, index) => allowed[index].has(child.id)),
    startedRideIds: new Set<string>(starters.rows.filter((row) => row.passenger_person_id === child.id).map((row) => row.id)),
    requests: child.requests,
    pendingApprovals: child.pendingApprovals,
    rides: child.rides,
  })).filter((child) => child.mayDo.length > 0);
}

/**
 * What the person may do on each ride, and which riders they may be told about. A
 * trusted adult's own child can share a carpool that a child they help started. The
 * library lets whoever asked for a ride cancel it, even after they've lost the child,
 * so having asked counts here only for the person's own family.
 */
async function factsForRides(identity: SessionIdentity, organizationId: string, rides: Row[], familyIds: string[], children: HelpedChild[]) {
  if (!rides.length) return new Map<string, RideFacts>();
  const primaries = await dbRequired().query(
    // The first rider's name goes to the people the website's Safety page names them to, while
    // the ride is active. That page stops at the 25 newest rides, so it isn't asked.
    `select r.id,rr.requester_person_id,rr.passenger_person_id,
            case when r.status not in ('completed','cancelled','no_show') and (
              r.driver_person_id=$4 or rr.requester_person_id=$4 or rr.passenger_person_id=$4
              or exists(select 1 from guardian_relationships gr where gr.guardian_person_id=$4 and gr.minor_person_id=rr.passenger_person_id)
            ) then first_rider.display_name end as primary_name,
            coalesce((select json_agg(p.display_name order by p.display_name,p.id) from ride_passengers rp join people p on p.id=rp.person_id
                       where rp.ride_id=r.id and rp.person_id=any($3::uuid[]) and rp.assignment_status in ('confirmed','completed')),'[]'::json) as family_names
       from rides r join ride_requests rr on rr.id=r.ride_request_id join people first_rider on first_rider.id=rr.passenger_person_id
      where r.organization_id=$1 and r.id=any($2::uuid[])`,
    [organizationId, rides.map((ride) => ride.id), familyIds, identity.personId],
  );
  const rideFor = new Map(rides.map((ride) => [ride.id, ride]));
  const activePassengerIds = primaries.rows
    .filter((row) => nextStatusesFor(rideFor.get(row.id)!.status, { isDriver: true, managesPrimary: true }).length)
    .map((row) => row.passenger_person_id);
  const [manage, view] = await Promise.all([
    decisionsFor(identity, organizationId, activePassengerIds, "manage_ride_request"),
    decisionsFor(identity, organizationId, activePassengerIds, "view_ride_details"),
  ]);
  return new Map<string, RideFacts>(primaries.rows.map((row) => {
    const primaryInFamily = familyIds.includes(row.passenger_person_id);
    const ride = rideFor.get(row.id)!;
    const mayName = !primaryInFamily && (ride.driver_person_id === identity.personId || view.get(row.passenger_person_id)?.allowed);
    const primaryName = mayName ? row.primary_name as string | null : null;
    const decision = manage.get(row.passenger_person_id);
    const managesPrimary = primaryInFamily
      ? row.requester_person_id === identity.personId || Boolean(decision?.allowed)
      : Boolean(decision?.allowed) && (decision?.via !== "delegate" || trustedAdultMayCancel(ride.status));
    const helped = children.filter((child) => child.rides.some((ride) => ride.id === row.id) && !(primaryName && child.id === row.passenger_person_id));
    return [row.id, {
      managesPrimary,
      primaryInFamily,
      passengerNames: [...(primaryName ? [primaryName] : []), ...row.family_names, ...helped.map((child) => child.name)],
    }];
  }));
}

/** The person's own open offers on these requests. */
async function openOffersBy(personId: string, requestIds: string[]) {
  const result = await dbRequired().query(
    `select id,ride_request_id,seats_offered from ride_offers where driver_person_id=$1 and status='offered' and ride_request_id=any($2::uuid[])`,
    [personId, requestIds],
  );
  return new Map<string, { id: string; seatsOffered: number }>(result.rows.map((row) => [row.ride_request_id, { id: row.id, seatsOffered: row.seats_offered }]));
}

/** The most seats a v1 offer takes. */
const MOST_SEATS = 8;

/**
 * Whether an offer from this person would be taken, which the database asks the same
 * function when an offer is saved, and the seats the website's offer form starts from.
 */
async function driverReadiness(personId: string, organizationId: string, profile: Row | undefined): Promise<RideOverview["driver"]> {
  const result = await dbRequired().query(`select bandwagon_driver_is_eligible($1::uuid,$2::uuid) as ready`, [organizationId, personId]);
  const seatCapacity = profile ? Math.min(MOST_SEATS, profile.default_capacity) : null;
  return result.rows[0].ready === true ? { ready: true, seatCapacity } : { ready: false, seatCapacity, setupUrl: `${platformOrigin()}/app/driver` };
}

/**
 * A family's rides in one community, and those of the children the person helps as a
 * trusted adult, with only the fields the app shows. The caller must be a member.
 */
export async function rideOverview(identity: SessionIdentity, organizationId: string): Promise<RideOverview> {
  const dashboard = await getProductDashboard(identity, organizationId);
  const familyIds: string[] = dashboard.people.map((person) => person.id);
  const children = await childrenHelped(identity, organizationId, familyIds);
  const waiting = dashboard.requests.filter((request: Row) => request.status === "pending_approval").map((request: Row) => request.passenger_person_id);
  const rideIds: string[] = [
    ...dashboard.rides.map((ride: Row) => ride.id),
    ...dashboard.carpools.map((carpool: Row) => carpool.id),
    ...children.flatMap((child) => child.rides.map((ride) => ride.id)),
  ];
  const openRequestIds: string[] = dashboard.openRequests.map((request: Row) => request.id);
  const entryIds: string[] = dashboard.waitlists.map((entry: Row) => entry.id);
  const requestIds: string[] = [...openRequestIds, ...dashboard.requests.map((request: Row) => request.id)];
  const behind = await eventsBehind(organizationId, rideIds, requestIds, entryIds);
  const allDayIds = new Set(behind.filter((row) => row.all_day).map((row) => row.id));
  const untimedIds = new Set(behind.filter((row) => !row.timed).map((row) => row.id));
  const waitlistEventIds = new Map(behind.filter((row) => entryIds.includes(row.id)).map((row) => [row.id, row.event_id]));
  const eventIds: string[] = [
    ...dashboard.events.map((event: Row) => event.id),
    ...[...dashboard.carpools, ...dashboard.openRequests, ...dashboard.requests].map((row: Row) => row.event_id).filter(Boolean),
    ...waitlistEventIds.values(),
  ];
  const [memberIds, visibleEvents, approvablePassengerIds, rides, driver, myOffers] = await Promise.all([
    membersAmong(familyIds, organizationId),
    eventsForMembers(eventIds, organizationId),
    ridersAllowed(identity, organizationId, waiting, "approve_rides"),
    factsForRides(identity, organizationId, dashboard.rides, familyIds, children),
    driverReadiness(identity.personId, organizationId, dashboard.driverProfiles.find((profile: Row) => profile.organization_id === organizationId)),
    openOffersBy(identity.personId, openRequestIds),
  ]);
  return mapRideOverview(dashboard, { personId: identity.personId, memberIds, visibleEvents, allDayIds, untimedIds, waitlistEventIds, approvablePassengerIds, rides, driver, myOffers, children });
}

/** For the ride routes that answer with the overview. */
export const overviewAgain: Repeat = { again: async ({ identity, organizationId }) => ({ dashboard: await rideOverview(identity!, organizationId!) }) };
