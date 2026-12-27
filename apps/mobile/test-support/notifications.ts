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

/** What the app told iOS to do with an alert that arrives while it's open. Set as the app loads, so reset() leaves it. */
let handler: Notifications.NotificationHandler | null = null;
let given = 0;

/**
 * An alert as the library hands it over. For one from Apple, everything the server sent
 * is in the trigger's `payload`, and `content.data` is null: on iOS it only ever has
 * what Expo's own push service puts under "body".
 */
export function alertFromApple(fields: Record<string, unknown>, identifier = `alert-${++given}`): Notifications.Notification {
  const [title, body] = ["Made-Up Title", "Made-Up Words"];
  return {
    date: 0,
    request: {
      identifier,
      content: { title, body, data: null, sound: "default" },
      trigger: { type: "push", payload: { aps: { alert: { title, body }, sound: "default" }, ...fields } },
    },
  } as unknown as Notifications.Notification;
}

/** The person's tap on it. */
export const tapOn = (notification: Notifications.Notification): Notifications.NotificationResponse => ({
  notification,
  actionIdentifier: "expo.modules.notifications.actions.DEFAULT",
});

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
  /** This app's alerts still in the iPhone's list. */
  delivered: [] as Notifications.Notification[],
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
  /** An alert arrives while the app is open. Answers with what iOS is told to do with it. */
  async receive(alert: Notifications.Notification) {
    iphone.delivered = [...iphone.delivered, alert];
    listeners.received.forEach((listener) => listener(alert));
    return handler?.handleNotification(alert);
  },
  /** The person taps an alert while the app is running. Like iOS, the library keeps the last one too. */
  tap(response: Notifications.NotificationResponse) {
    iphone.lastResponse = response;
    listeners.tapped.forEach((listener) => listener(response));
  },
  /** The person taps an alert and that starts the app, before anything in it can listen. */
  tapToStart(response: Notifications.NotificationResponse) {
    iphone.lastResponse = response;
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
  dismissAllNotificationsAsync: jest.fn(async () => {
    iphone.delivered = [];
  }),
  addPushTokenListener: jest.fn(listen(listeners.token)),
  addNotificationReceivedListener: jest.fn(listen(listeners.received)),
  addNotificationResponseReceivedListener: jest.fn(listen(listeners.tapped)),
  getLastNotificationResponse: jest.fn(() => iphone.lastResponse),
  clearLastNotificationResponse: jest.fn(() => {
    iphone.lastResponse = null;
  }),
  setNotificationHandler: jest.fn((next: Notifications.NotificationHandler | null) => {
    handler = next;
  }),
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
