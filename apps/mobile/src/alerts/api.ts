// The two routes that tell the server where to send this iPhone's alerts.
// docs/API-V1.md, "Alerts on a Phone".
import type { DeviceResponse, PushTokenBody } from "../api/types";
import { authedRequest } from "../session/store";

export const PUSH_TOKEN_PATH = "/api/v1/devices/current/push-token";

/** Turns alerts on for this phone. */
export const setServerToken = (token: PushTokenBody) =>
  authedRequest<DeviceResponse>(PUSH_TOKEN_PATH, { method: "PUT", body: token });

/** Turns alerts off for this phone, and the server forgets the token. */
export const clearServerToken = () => authedRequest<DeviceResponse>(PUSH_TOKEN_PATH, { method: "DELETE" });
