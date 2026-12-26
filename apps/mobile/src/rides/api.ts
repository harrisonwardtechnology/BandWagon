// One function per ride route. docs/API-V1.md says what each does. A write takes
// the key and the community that useRideAction() or useKeyedAction() gave its
// caller, and a field left out here isn't sent.
import type {
  DashboardResponse,
  LocationViewResponse,
  RideOverview,
  TrustedAdultInviteResponse,
  TrustedAdultsResponse,
} from "../api/types";
import { authedRequest } from "../session/store";
import { safeWrite } from "./useKeyedAction";

type Direction = NonNullable<RideOverview["requests"][number]["direction"]>;
type RideStatus = RideOverview["rides"][number]["status"];

export type AskForRideInput = {
  passengerPersonId: string;
  /** Left out for a ride that isn't for an event. */
  eventId?: string;
  direction: Direction;
  seatsNeeded?: number;
  requestedPickupAt?: string;
  pickupAddress?: string;
  pickupNote?: string;
  dropoffAddress?: string;
  dropoffNote?: string;
};

export type OfferSeatsInput = { seatsOffered?: number; note?: string; proposedPickupAt?: string };

/** Invitations from the app go by email only. */
export type InviteTrustedAdultInput = {
  contact: string;
  relationshipLabel?: string;
  scopes: { requestRides?: boolean; approveRides?: boolean; viewRideDetails?: boolean; receiveNotifications?: boolean };
  childScope: "all" | "selected";
  childIds?: string[];
  endsAt?: string;
};

type Community = string | null;

/** An ID as one part of a path, so it can't name another route. */
const part = encodeURIComponent;

export const askForRide = (input: AskForRideInput, key: string, communityId: Community) =>
  safeWrite<DashboardResponse>("POST", "/api/v1/ride-requests", key, communityId, input);

export const decideRequest = (id: string, approve: boolean, key: string, communityId: Community) =>
  safeWrite<DashboardResponse>("POST", `/api/v1/ride-requests/${part(id)}/approval`, key, communityId, { approve });

export const offerSeats = (id: string, input: OfferSeatsInput, key: string, communityId: Community) =>
  safeWrite<DashboardResponse>("POST", `/api/v1/ride-requests/${part(id)}/offers`, key, communityId, input);

export const acceptOffer = (requestId: string, offerId: string, key: string, communityId: Community) =>
  safeWrite<DashboardResponse>(
    "POST",
    `/api/v1/ride-requests/${part(requestId)}/offers/${part(offerId)}/accept`,
    key,
    communityId,
  );

export const setRideStatus = (
  id: string,
  toStatus: Exclude<RideStatus, "confirmed">,
  reason: string | undefined,
  key: string,
  communityId: Community,
) => safeWrite<DashboardResponse>("POST", `/api/v1/rides/${part(id)}/status`, key, communityId, { toStatus, reason });

export const setRideSeats = (id: string, seats: number, key: string, communityId: Community) =>
  safeWrite<DashboardResponse>("PUT", `/api/v1/rides/${part(id)}/seats`, key, communityId, { seats });

/** `id` is a ride's pickup or drop-off location ID. A driver has to say which ride it's for. */
export const viewLocation = (id: string, rideId: string | undefined, key: string, communityId: Community) =>
  safeWrite<LocationViewResponse>("POST", `/api/v1/locations/${part(id)}/view`, key, communityId, { rideId });

export const joinWaitlist = (rideId: string, passengerPersonId: string, key: string, communityId: Community) =>
  safeWrite<DashboardResponse>("POST", `/api/v1/rides/${part(rideId)}/waitlist`, key, communityId, { passengerPersonId });

export const leaveWaitlist = (entryId: string, key: string, communityId: Community) =>
  safeWrite<DashboardResponse>("DELETE", `/api/v1/waitlist-entries/${part(entryId)}`, key, communityId);

export const answerStandby = (entryId: string, accept: boolean, key: string, communityId: Community) =>
  safeWrite<DashboardResponse>("POST", `/api/v1/waitlist-entries/${part(entryId)}/standby`, key, communityId, { accept });

export const listTrustedAdults = () => authedRequest<TrustedAdultsResponse>("/api/v1/trusted-adults");

export const inviteTrustedAdult = (input: InviteTrustedAdultInput, key: string, communityId: Community) =>
  safeWrite<TrustedAdultInviteResponse>("POST", "/api/v1/trusted-adults", key, communityId, {
    contactType: "email",
    ...input,
  });

export const setTrustedAdultStatus = (
  id: string,
  status: "active" | "paused" | "revoked",
  key: string,
  communityId: Community,
) => safeWrite<TrustedAdultsResponse>("POST", `/api/v1/trusted-adults/${part(id)}/status`, key, communityId, { status });

/** For the trusted adult, to stop helping a family. */
export const leaveFamily = (id: string, key: string, communityId: Community) =>
  safeWrite<TrustedAdultsResponse>("POST", `/api/v1/trusted-adults/${part(id)}/leave`, key, communityId);

export const cancelInvitation = (id: string, key: string, communityId: Community) =>
  safeWrite<TrustedAdultsResponse>("DELETE", `/api/v1/trusted-adults/invitations/${part(id)}`, key, communityId);
