// The answers the screens use, written by hand from /api/v1/openapi.json.
// __tests__/api-types.test.ts fails when they stop matching the saved copy.

export type Community = {
  id: string;
  slug: string;
  displayName: string;
  primaryHostname: string | null;
  branding: {
    communityName: string | null;
    tagline: string;
    welcomeText: string | null;
    logoUrl: string | null;
    accentColor: string;
  };
};

/** GET /api/v1/session */
export type SessionResponse = {
  person: { id: string; displayName: string; type: "adult" | "minor" };
  householdId: string | null;
  communities: Community[];
};

/** The signed-in person. */
export type Account = SessionResponse["person"];

/** GET /api/v1/devices */
export type DevicesResponse = {
  devices: {
    id: string;
    label: string;
    platform: "ios" | "android";
    appVersion: string | null;
    createdAt: string;
    lastSeenAt: string;
    current: boolean;
    signedIn: boolean;
  }[];
};

/** GET /api/v1/dashboard. The server doesn't pin the fields inside yet. */
export type DashboardResponse = { dashboard: Record<string, unknown> };

/**
 * The parts of the dashboard Home reads. The document doesn't describe them:
 * they come from getProductDashboard() in apps/web/src/lib/product.ts.
 */
export type Dashboard = {
  events: {
    id: string;
    title: string;
    location_name: string | null;
    starts_at: string | null;
    all_day: boolean;
  }[];
  /** Rides the person drives, or that carry someone in their family. */
  rides: {
    id: string;
    status: "confirmed" | "driver_en_route" | "arrived" | "picked_up" | "completed" | "cancelled" | "no_show";
    event_title: string | null;
    event_starts_at: string | null;
    scheduled_pickup_at: string | null;
    driver_name: string;
  }[];
  /** The family's own ride requests. */
  requests: {
    id: string;
    status: "draft" | "pending_approval" | "open" | "matched" | "cancelled" | "completed";
  }[];
};

/** GET /api/v1/account */
export type AccountResponse = {
  requests: {
    id: string;
    type: "export" | "delete_account";
    status: "requested" | "processing" | "ready" | "scheduled" | "blocked" | "completed" | "cancelled" | "failed";
    scheduledFor: string | null;
    requestedAt: string;
    completedAt: string | null;
    cancelledAt: string | null;
  }[];
  deletionBlockers: { key: string; message: string; count?: number; items?: string[] }[];
};

/** POST /api/v1/auth/code/request */
export type CodeRequestResponse = { challengeId: string };

/** POST /api/v1/auth/code/verify and /api/v1/auth/passkey/verify */
export type CodeVerifyResponse = { token: string; expiresAt: string; session: SessionResponse };

/** POST /api/v1/auth/passkey/options */
export type PasskeyOptionsResponse = {
  flowId: string;
  options: { challenge: string; [key: string]: unknown };
};

/** POST /api/v1/attest/challenge */
export type AttestChallengeResponse = { challenge: string };
