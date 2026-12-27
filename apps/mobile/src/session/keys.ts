// Every key the app keeps in the iPhone's Keychain. A new one goes here, so a
// fresh install can wipe it. __tests__/fresh-install.test.tsx fails otherwise.
export const KEYS = {
  sessionToken: "bandwagon.sessionToken",
  lastCommunity: "bandwagon.lastCommunityId",
  faceIdLock: "bandwagon.faceIdLock",
  alertsOff: "bandwagon.alertsOff",
  pendingCode: "bandwagon.pendingCode",
  attestKey: "bandwagon.attestKeyId",
  attestPendingKey: "bandwagon.attestPendingKeyId",
} as const;

export type KeychainKey = (typeof KEYS)[keyof typeof KEYS];
