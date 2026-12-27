// A made-up iPhone for the alert tests: iOS's alert permission, Apple's push token and
// alerts that arrive or get tapped. Typed from the real packages, so it can't drift from
// them. __mocks__/expo-notifications.ts puts it in every test. A test about alerts adds:
//
//   jest.mock("expo-application", () => require("../test-support/notifications").application);
//   beforeEach(() => iphone.reset());
import type * as Application from "expo-application";
import type * as Notifications from "expo-notifications";

type Permission = "granted" | "denied" | "undetermined";

/** A made-up token, the length of a real one. */
export const TOKEN = "0a1b2c3d".repeat(8);
export const OTHER_TOKEN = "f9e8d7c6".repeat(8);

const listeners = {
  token: new Set<Notifications.PushTokenListener>(),
  received: new Set<(alert: Notifications.Notification) => void>(),
  tapped: new Set<(response: Notifications.NotificationResponse) => void>(),
};

const start = {
  permission: "undetermined" as Permission,
  /** What the person taps when iOS asks. */
  answer: "granted" as Permission,
  token: TOKEN as unknown,
  /** Set to make Apple refuse to give a token. */
  tokenError: null as Error | null,
  environment: "production" as Application.PushNotificationServiceEnvironment,
  /** Application.ApplicationReleaseType: 1 is a simulator, 5 is TestFlight or the App Store. */
  releaseType: 5 as number,
  /** Whether iOS takes alerts from Apple for this app. Asking for the token turns it on. */
  registered: false,
  /** The tap that opened the app, for a cold start. */
  lastResponse: null as Notifications.NotificationResponse | null,
};

export const iphone = {
  ...start,
  reset() {
    Object.assign(iphone, start);
    Object.values(listeners).forEach((set) => set.clear());
    [...Object.values(notifications), ...Object.values(application)].forEach((one) => {
      if (jest.isMockFunction(one)) one.mockClear();
    });
  },
  /** Apple hands the app a new token. */
  newToken(data: unknown) {
    iphone.token = data;
    listeners.token.forEach((listener) => listener({ type: "ios", data: data as string }));
  },
  /** An alert arrives while the app is open. */
  receive: (alert: Notifications.Notification) => listeners.received.forEach((listener) => listener(alert)),
  /** The person taps an alert. */
  tap(response: Notifications.NotificationResponse) {
    iphone.lastResponse = response;
    listeners.tapped.forEach((listener) => listener(response));
  },
};

function listen<T>(set: Set<T>) {
  return (listener: T) => {
    set.add(listener);
    return { remove: () => void set.delete(listener) } as ReturnType<typeof Notifications.addPushTokenListener>;
  };
}

const permission = () =>
  ({
    status: iphone.permission,
    granted: iphone.permission === "granted",
    canAskAgain: iphone.permission === "undetermined",
    expires: "never",
  }) as Notifications.NotificationPermissionsStatus;

export const notifications = {
  getPermissionsAsync: jest.fn(async () => permission()),
  requestPermissionsAsync: jest.fn(async (_request?: Notifications.NotificationPermissionsRequest) => {
    // iOS only asks once. After that it gives the same answer without asking.
    if (iphone.permission === "undetermined") iphone.permission = iphone.answer;
    return permission();
  }),
  // Like the real one, every answer from Apple also goes to the listeners.
  getDevicePushTokenAsync: jest.fn(async () => {
    if (iphone.tokenError) throw iphone.tokenError;
    iphone.registered = true;
    const token = { type: "ios" as const, data: iphone.token as string };
    queueMicrotask(() => listeners.token.forEach((listener) => listener(token)));
    return token;
  }),
  unregisterForNotificationsAsync: jest.fn(async () => {
    iphone.registered = false;
  }),
  addPushTokenListener: jest.fn(listen(listeners.token)),
  addNotificationReceivedListener: jest.fn(listen(listeners.received)),
  addNotificationResponseReceivedListener: jest.fn(listen(listeners.tapped)),
  getLastNotificationResponse: jest.fn(() => iphone.lastResponse),
  clearLastNotificationResponse: jest.fn(() => {
    iphone.lastResponse = null;
  }),
  setNotificationHandler: jest.fn(),
} satisfies Partial<typeof Notifications>;

export const application = {
  nativeApplicationVersion: "1.0.0",
  nativeBuildVersion: "7",
  ApplicationReleaseType: {
    UNKNOWN: 0,
    SIMULATOR: 1,
    ENTERPRISE: 2,
    DEVELOPMENT: 3,
    AD_HOC: 4,
    APP_STORE: 5,
  } satisfies Record<keyof typeof Application.ApplicationReleaseType, number>,
  getIosPushNotificationServiceEnvironmentAsync: jest.fn(async () => iphone.environment),
  getIosApplicationReleaseTypeAsync: jest.fn(async () => iphone.releaseType as Application.ApplicationReleaseType),
};
