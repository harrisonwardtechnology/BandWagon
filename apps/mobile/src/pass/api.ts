// The routes for showing a pass, for checking a rider in and for the two-sided pickup
// check. docs/API-V1.md, "Ride Passes" and "Pickup Check". An answer from getPasses()
// holds codes that check a rider in, and so does what scanPass() sends, so neither is
// ever kept.
import type {
  PickupCheckConfirmResponse,
  PickupCheckResponse,
  RideCheckInResponse,
  RidePassesResponse,
  RidePassesStatusResponse,
  RidePassRidersResponse,
  WalletLinkResponse,
} from "../api/types";
import { authedRequest } from "../session/store";

type Community = string | null;

const passesPath = (rideId: string) => `/api/v1/rides/${encodeURIComponent(rideId)}/passes`;

export const getPasses = (rideId: string, communityId: Community) =>
  authedRequest<RidePassesResponse>(passesPath(rideId), { organizationId: communityId ?? undefined });

/** Who is in, with no code, picture or name. This is the one to ask again and again. */
export const getPassesStatus = (rideId: string, communityId: Community) =>
  authedRequest<RidePassesStatusResponse>(`${passesPath(rideId)}/status`, { organizationId: communityId ?? undefined });

/** Each call makes a new address, which gives the pass to whoever opens it first. Open it at once and keep it nowhere. */
export const getWalletLink = (rideId: string, personId: string, communityId: Community) =>
  authedRequest<WalletLinkResponse>(`${passesPath(rideId)}/${encodeURIComponent(personId)}/wallet-link`, {
    method: "POST",
    organizationId: communityId ?? undefined,
  });

/** The riders on the rides this person drives now, in this community. */
export const getRiders = (communityId: Community) =>
  authedRequest<RidePassRidersResponse>("/api/v1/ride-passes/riders", { organizationId: communityId ?? undefined });

// Both check-ins are safe to send again, so neither takes a key.

/** Checks in whoever's code this is, on any ride this person drives. */
export const scanPass = (code: string, communityId: Community) =>
  authedRequest<RideCheckInResponse>("/api/v1/ride-passes/scan", {
    method: "POST",
    body: { code },
    organizationId: communityId ?? undefined,
  });

/** Checks in one rider from getRiders(), with no pass. Only for a ride in this community. */
export const checkOffRider = (rideId: string, personId: string, communityId: Community) =>
  authedRequest<RideCheckInResponse>(
    `/api/v1/rides/${encodeURIComponent(rideId)}/riders/${encodeURIComponent(personId)}/check-in`,
    { method: "POST", organizationId: communityId ?? undefined },
  );

const checkPath = (rideId: string) => `/api/v1/rides/${encodeURIComponent(rideId)}/pickup-check`;

/** Only reads. A person who may not do this ride's check gets not_found. */
export const getPickupCheck = (rideId: string, communityId: Community) =>
  authedRequest<PickupCheckResponse>(checkPath(rideId), { organizationId: communityId ?? undefined });

// Both are safe to send again, so neither takes a key.

/** Starts a check, or answers the one that's already open or verified. */
export const startPickupCheck = (rideId: string, communityId: Community) =>
  authedRequest<PickupCheckResponse>(checkPath(rideId), { method: "POST", organizationId: communityId ?? undefined });

/** Confirms this person's side. `checkId` is the check they compared, and the server refuses any but the newest. */
export const confirmPickupCheck = (rideId: string, checkId: string, communityId: Community) =>
  authedRequest<PickupCheckConfirmResponse>(`${checkPath(rideId)}/confirm`, {
    method: "POST",
    body: { checkId },
    organizationId: communityId ?? undefined,
  });
