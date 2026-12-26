/**
 * The only words BandWagon sends to Apple. An alert is picked by its type and
 * never written by the caller, because callers put names, events and times in
 * theirs. Keep names, places, times and links out of every line here.
 */

export type AlertWords = { title: string; body: string };

export const DEFAULT_ALERT_WORDS: AlertWords = { title: "BandWagon", body: "You Have a New Alert. Open BandWagon to See It." };

/** One row for every type the router pushes, and one for ride_no_show, which callers send without a policy of its own. */
export const ALERT_WORDS: Record<string, AlertWords> = {
  new_ride_available: { title: "Ride Help Needed", body: "A Ride Needs a Driver. Open BandWagon to See It." },
  driver_offer: { title: "Ride Offer", body: "A Driver Offered a Ride. Open BandWagon to See It." },
  ride_matched: { title: "Ride Matched", body: "A Ride Has a Driver. Open BandWagon to See It." },
  reminder_24h: { title: "Ride Reminder", body: "You Have a Ride Coming Up. Open BandWagon to See When." },
  reminder_1h: { title: "Ride Reminder", body: "You Have a Ride Soon. Open BandWagon to See When." },
  driver_arriving: { title: "Driver Update", body: "Your Driver Has an Update. Open BandWagon to See It." },
  rider_checked_in: { title: "Rider Checked In", body: "A Rider Was Checked In. Open BandWagon to See Who." },
  last_minute_cancellation: { title: "Ride Cancelled", body: "A Ride Was Cancelled. Open BandWagon to See What Changed." },
  ride_no_show: { title: "Ride Marked No-Show", body: "A Ride Was Marked as a No-Show. Open BandWagon to See It." },
  pickup_changed: { title: "Pickup Changed", body: "A Pickup Has Changed. Open BandWagon to See What Changed." },
  safety_alert: { title: "Safety Alert", body: "A Safety Alert Was Sent. Open BandWagon to See It. In an Emergency, Call 911." },
  credential_expiring: { title: "Driver Credential", body: "A Driver Credential Needs Attention. Open BandWagon to See Which." },
  organization_removed: { title: "Community Removed", body: "A Community Was Removed From BandWagon. Open BandWagon to See What Changed." },
  organization_decommission_confirmation: { title: "Confirm Community Removal", body: "Someone Asked to Remove a Community. Open BandWagon to Review It." },
  waitlist_offer: { title: "A Seat Opened Up", body: "A Seat Is Being Held for a Short Time. Open BandWagon to Accept or Pass." },
  waitlist_update: { title: "Waitlist Update", body: "A Place in Line Has Changed. Open BandWagon to See It." },
  platform_test: { title: "BandWagon", body: "This Is a Test Alert. Alerts Are Working on This iPhone." },
  event_proposal_submitted: { title: "Event Proposal", body: "An Event Proposal Is Ready to Review. Open BandWagon to See It." },
  event_proposal_decision: { title: "Event Proposal Update", body: "An Event Proposal Has an Answer. Open BandWagon to See It." },
  household_delegate_activity: { title: "Trusted Adult Update", body: "There Is Trusted Adult News. Open BandWagon to See It." },
};

/** Sentences ride-lifecycle.ts sends that say nothing about anyone. Matched exactly. */
export const SAFE_SENTENCES: readonly string[] = ["Your driver is on the way.", "Your driver has arrived."];

/** What an alert says. The caller's body is used only when it is, character for character, a safe sentence. */
export function alertWords(type: string, callerBody: string): AlertWords {
  const { title, body } = Object.hasOwn(ALERT_WORDS, type) ? ALERT_WORDS[type] : DEFAULT_ALERT_WORDS;
  return { title, body: SAFE_SENTENCES.includes(callerBody) ? callerBody : body };
}
