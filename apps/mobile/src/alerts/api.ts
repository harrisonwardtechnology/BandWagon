// The routes for alerts: where to send this iPhone's, which ones the person wants and a
// test. docs/API-V1.md, "Alerts".
import type { AlertSettingsBody, AlertSettingsResponse, DeviceResponse, PushTokenBody, TestAlertResponse } from "../api/types";
import { authedRequest } from "../session/store";

export const PUSH_TOKEN_PATH = "/api/v1/devices/current/push-token";

/** Turns alerts on for this phone. */
export const setServerToken = (token: PushTokenBody) =>
  authedRequest<DeviceResponse>(PUSH_TOKEN_PATH, { method: "PUT", body: token });

/** Turns alerts off for this phone, and the server forgets the token. */
export const clearServerToken = () => authedRequest<DeviceResponse>(PUSH_TOKEN_PATH, { method: "DELETE" });

const SETTINGS_PATH = "/api/v1/alert-settings";

/** The person's switches for one community, this phone's alerts and recent alerts. */
export const getAlertSettings = (communityId: string) =>
  authedRequest<AlertSettingsResponse>(SETTINGS_PATH, { organizationId: communityId });

/** Changes the switches named and no others. It's safe to send again. */
export const setAlertSettings = (change: AlertSettingsBody, communityId: string) =>
  authedRequest<AlertSettingsResponse>(SETTINGS_PATH, { method: "PUT", body: change, organizationId: communityId });

/** Sends a test alert to this phone only. */
export const sendTestAlert = () => authedRequest<TestAlertResponse>(`${SETTINGS_PATH}/test`, { method: "POST" });
