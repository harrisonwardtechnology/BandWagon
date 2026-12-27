// The person's newest alerts: what kind each was, how it was sent and when. The server
// says no more than that, so there's never a name, a place or a ride. Nothing here is
// saved, logged or reported.
import type { AlertSettingsResponse } from "../../api/types";
import { dateAndTime } from "../../rides/format";
import { t, type StringKey } from "../../strings";
import { Card, Heading } from "../rides/Card";
import { Body } from "../ui";

/** Every type in the server's POLICIES, and ride_no_show, which has none. A test compares. */
const TYPES: Record<string, StringKey> = {
  new_ride_available: "alertNewRide",
  driver_offer: "alertDriverOffer",
  ride_matched: "alertRideMatched",
  reminder_24h: "alertReminder",
  reminder_1h: "alertReminder",
  // The driver is on the way, or has arrived.
  driver_arriving: "alertDriverUpdate",
  rider_checked_in: "alertCheckedIn",
  last_minute_cancellation: "alertCancelled",
  ride_no_show: "alertNoShow",
  pickup_changed: "alertPickupChanged",
  safety_alert: "alertSafety",
  credential_expiring: "alertCredential",
  organization_removed: "alertCommunityRemoved",
  organization_decommission_confirmation: "alertCommunityRemoval",
  otp: "alertSignInCode",
  waitlist_offer: "alertSeatOpened",
  waitlist_update: "alertWaitlist",
  platform_test: "alertTest",
  event_proposal_submitted: "alertEventSuggested",
  event_proposal_decision: "alertEventAnswered",
  household_delegate_activity: "alertTrustedActivity",
  household_delegate_invitation: "alertTrustedInvitation",
};

const CHANNELS: Record<string, StringKey> = {
  push: "sentAsAlert",
  email: "sentAsEmail",
  sms: "sentAsText",
  rcs: "sentAsText",
};

/** What the server, Apple, the email service and Twilio write in the delivery log. */
const STATUSES: Record<string, StringKey> = {
  accepted: "deliverySent",
  sent: "deliverySent",
  reserved: "deliverySending",
  queued: "deliverySending",
  sending: "deliverySending",
  scheduled: "deliverySending",
  delivered: "deliveryDelivered",
  read: "deliveryRead",
  failed: "deliveryFailed",
  undelivered: "deliveryFailed",
  revoked: "deliveryFailed",
  canceled: "deliveryNotSent",
  sandbox_skipped: "deliveryNotSent",
  blocked_org_cap: "deliveryOverLimit",
};

/** A value this app doesn't know still gets words, since t() throws without a key. */
const words = (table: Record<string, StringKey>, value: string, other: StringKey) =>
  t(Object.hasOwn(table, value) ? table[value] : other);

export const alertTypeWords = (type: string) => words(TYPES, type, "alertOther");
export const alertChannelWords = (channel: string) => words(CHANNELS, channel, "sentAsOther");
export const alertStatusWords = (status: string) => words(STATUSES, status, "deliveryUnknown");

export function RecentAlerts({ recent }: { recent: AlertSettingsResponse["recent"] }) {
  return (
    <>
      <Heading>{t("recentAlerts")}</Heading>
      {recent.length === 0 ? <Body>{t("noRecentAlerts")}</Body> : null}
      {recent.map(({ type, channel, status, at }, index) => (
        <Card
          key={`${at}:${index}`}
          title={alertTypeWords(type)}
          lines={[
            t("recentAlertHow")
              .replace("{how}", () => alertChannelWords(channel))
              .replace("{status}", () => alertStatusWords(status)),
            dateAndTime(at),
          ]}
        />
      ))}
    </>
  );
}
