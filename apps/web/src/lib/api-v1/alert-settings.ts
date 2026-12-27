// What the app reads and changes about a person's alerts. The website's library
// does the reading and writing, and this picks what of it an answer holds, field
// by field. Keep imports relative so unit tests can load this file.
import type { z } from "zod";
import { V1Problem } from "./policy.ts";
import type { alertSettingsRequest, alertSettingsResponse } from "./schemas.ts";

export type AlertSettings = z.infer<typeof alertSettingsResponse>;

/** What getNotificationPreferences reads, as far as the app is told any of it. */
export type SavedAlertSettings = {
  preferences: {
    push_enabled: boolean;
    email_enabled: boolean;
    sms_enabled: boolean;
    sms_for_critical_only: boolean;
    reminder_push_enabled: boolean;
    reminder_email_enabled: boolean;
    reminder_sms_enabled: boolean;
  };
  /** The person's own, newest first, at most 20, from every community. */
  recentDeliveries: { notification_type: string; channel: AlertSettings["recent"][number]["channel"]; status: string; created_at: Date }[];
};

export function alertSettings({ preferences, recentDeliveries }: SavedAlertSettings, { alertsOn, serverReady }: { alertsOn: boolean; serverReady: boolean }): AlertSettings {
  return {
    settings: {
      push: preferences.push_enabled,
      email: preferences.email_enabled,
      text: preferences.sms_enabled,
      textCriticalOnly: preferences.sms_for_critical_only,
      reminderPush: preferences.reminder_push_enabled,
      reminderEmail: preferences.reminder_email_enabled,
      reminderText: preferences.reminder_sms_enabled,
    },
    thisPhone: { alertsOn },
    serverReady,
    recent: recentDeliveries.map((row) => ({ type: row.notification_type, channel: row.channel, status: row.status, at: row.created_at.toISOString() })),
  };
}

/** The switches that were sent, under the names updateNotificationPreferences takes. It leaves the others as they are. */
export function preferenceChanges(input: z.infer<typeof alertSettingsRequest>) {
  return {
    pushEnabled: input.push,
    emailEnabled: input.email,
    smsEnabled: input.text,
    smsForCriticalOnly: input.textCriticalOnly,
    reminderPushEnabled: input.reminderPush,
    reminderEmailEnabled: input.reminderEmail,
    reminderSmsEnabled: input.reminderText,
  };
}

/**
 * The website's library words its refusals for the website, and the route has
 * already checked what it refuses. So a failure here is ours: it's reported, and
 * the phone is told only that something went wrong.
 */
export function fromLibrary<T>(work: Promise<T>): Promise<T> {
  return work.catch((cause) => {
    throw new V1Problem("server_problem", "Something went wrong. Try again.", { cause });
  });
}
