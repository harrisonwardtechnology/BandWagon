// The routes for showing a pass. docs/API-V1.md, "Ride Passes". An answer from
// getPasses() holds codes that check a rider in, so it's shown and never kept.
import type { RidePassesResponse, RidePassesStatusResponse } from "../api/types";
import { authedRequest } from "../session/store";

type Community = string | null;

const passesPath = (rideId: string) => `/api/v1/rides/${encodeURIComponent(rideId)}/passes`;

export const getPasses = (rideId: string, communityId: Community) =>
  authedRequest<RidePassesResponse>(passesPath(rideId), { organizationId: communityId ?? undefined });

/** Who is in, with no code, picture or name. This is the one to ask again and again. */
export const getPassesStatus = (rideId: string, communityId: Community) =>
  authedRequest<RidePassesStatusResponse>(`${passesPath(rideId)}/status`, { organizationId: communityId ?? undefined });
