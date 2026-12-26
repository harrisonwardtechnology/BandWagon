import type { SessionIdentity } from "@/lib/auth";
import { mapRideOverview, nextStatusesFor, type RideFacts, type RideOverview } from "@/lib/api-v1/ride-overview-map";
import { canActForChild } from "@/lib/child-access";
import { getDb } from "@/lib/db";
import type { ChildAction } from "@/lib/household-delegate-policy";
import { platformOrigin } from "@/lib/platform-hosts";
import { getProductDashboard } from "@/lib/product";
import { listMySafetyContext } from "@/lib/safety";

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

/** Which of these riders the person may do something for. canActForChild decides, as for every ride action. */
async function ridersAllowed(identity: SessionIdentity, organizationId: string, passengerIds: string[], action: ChildAction) {
  const unique = [...new Set(passengerIds)];
  const decisions = await Promise.all(unique.map((id) => canActForChild(identity, id, action, { organizationId })));
  return new Set(unique.filter((_, index) => decisions[index].allowed));
}

/** What the person may do on each ride, and which riders they may be told about. */
async function factsForRides(identity: SessionIdentity, organizationId: string, rides: Row[], familyIds: string[]) {
  if (!rides.length) return new Map<string, RideFacts>();
  const [primaries, safety] = await Promise.all([
    dbRequired().query(
      `select r.id,rr.requester_person_id,rr.passenger_person_id,
              coalesce((select json_agg(p.display_name order by p.display_name,p.id) from ride_passengers rp join people p on p.id=rp.person_id
                         where rp.ride_id=r.id and rp.person_id=any($3::uuid[]) and rp.assignment_status in ('confirmed','completed')),'[]'::json) as family_names
         from rides r join ride_requests rr on rr.id=r.ride_request_id
        where r.organization_id=$1 and r.id=any($2::uuid[])`,
      [organizationId, rides.map((ride) => ride.id), familyIds],
    ),
    // The one page of the website that names a ride's rider to its driver.
    listMySafetyContext(identity),
  ]);
  const active = new Set(rides.filter((ride) => nextStatusesFor(ride.status, { isDriver: true, managesPrimary: true }).length).map((ride) => ride.id));
  const manageable = await ridersAllowed(
    identity, organizationId,
    primaries.rows.filter((row) => active.has(row.id) && row.requester_person_id !== identity.personId).map((row) => row.passenger_person_id),
    "manage_ride_request",
  );
  const named = new Map<string, string>(safety.rides.map((ride) => [ride.id, ride.passenger_name]));
  return new Map<string, RideFacts>(primaries.rows.map((row) => {
    const primaryInFamily = familyIds.includes(row.passenger_person_id);
    const primaryName = primaryInFamily ? undefined : named.get(row.id);
    return [row.id, {
      managesPrimary: row.requester_person_id === identity.personId || manageable.has(row.passenger_person_id),
      primaryInFamily,
      passengerNames: [...(primaryName ? [primaryName] : []), ...row.family_names],
    }];
  }));
}

/** Whether an offer from this person would be taken. The database asks the same function when an offer is saved. */
async function driverReadiness(personId: string, organizationId: string): Promise<RideOverview["driver"]> {
  const result = await dbRequired().query(`select bandwagon_driver_is_eligible($1::uuid,$2::uuid) as ready`, [organizationId, personId]);
  return result.rows[0].ready === true ? { ready: true } : { ready: false, setupUrl: `${platformOrigin()}/app/driver` };
}

/** A family's rides in one community, with only the fields the app shows. The caller must be a member. */
export async function rideOverview(identity: SessionIdentity, organizationId: string): Promise<RideOverview> {
  const dashboard = await getProductDashboard(identity, organizationId);
  const familyIds: string[] = dashboard.people.map((person) => person.id);
  const eventIds: string[] = [
    ...dashboard.events.map((event: Row) => event.id),
    ...[...dashboard.carpools, ...dashboard.openRequests].map((row: Row) => row.event_id).filter(Boolean),
  ];
  const waiting = dashboard.requests.filter((request: Row) => request.status === "pending_approval").map((request: Row) => request.passenger_person_id);
  const [memberIds, visibleEvents, approvablePassengerIds, rides, driver] = await Promise.all([
    membersAmong(familyIds, organizationId),
    eventsForMembers(eventIds, organizationId),
    ridersAllowed(identity, organizationId, waiting, "approve_rides"),
    factsForRides(identity, organizationId, dashboard.rides, familyIds),
    driverReadiness(identity.personId, organizationId),
  ]);
  return mapRideOverview(dashboard, { personId: identity.personId, memberIds, visibleEvents, approvablePassengerIds, rides, driver });
}
