// What the ride library's refusals become in /api/v1. The library throws plain
// errors, and some of them say that an ID exists but belongs to someone else, so
// none of its text is passed on: a known message has a row here with its own
// words, and anything else is a server problem that gets reported. A unit test
// reads the library and fails when a message has no row. Keep imports relative
// so tests can load this file.
import { namesItsCode, V1Problem, type V1Code } from "./policy.ts";

type Answer = readonly [code: V1Code, words: string];

/**
 * The one answer for an ID that doesn't exist, belongs to another family or
 * belongs to another community. Nothing in it says which.
 */
const NOT_FOUND: Answer = ["not_found", "We Couldn't Find That. It May Have Changed."];
/** For a route that refuses an ID before the library sees it. */
export const rideNotFound = () => new V1Problem(...NOT_FOUND);
const DRIVER_SETUP: Answer = ["not_allowed", "Finish Your Driver Setup on the Website First"];
/** For a route that turns away a driver who isn't cleared before the library sees them. */
export const driverSetupNeeded = () => new V1Problem(...DRIVER_SETUP);
const PICKUP_CHECK: Answer = ["not_allowed", "This Pickup Needs to Be Checked First"];
const NO_PICKUP_CHECK: Answer = ["not_allowed", "There Is No Pickup Check to Confirm. Start One First."];
/** For a confirm when the ride has no open check. */
export const noPickupCheck = () => new V1Problem(...NO_PICKUP_CHECK);
const PICKUP_CHECK_CHANGED: Answer = ["bad_request", "This Pickup Check Has Changed. Look at the new color, word and icon, then confirm again."];
/** For a confirm that names any check but the ride's newest. It never says whether there is a check with that ID. */
export const pickupCheckChanged = () => new V1Problem(...PICKUP_CHECK_CHANGED);
const DRIVER_ONLY: Answer = ["not_allowed", "Only the Driver Can Do That"];
/** For a rider who presses a driver's button on a ride of their own. */
export const driverOnly = () => new V1Problem(...DRIVER_ONLY);
const WRONG_STEP: Answer = ["bad_request", "This Ride Can't Change That Way Right Now"];
/** For a status the ride can't go to from the one it has. */
export const wrongStep = () => new V1Problem(...WRONG_STEP);
const WRONG_STEP_PATTERN = /^Invalid ride transition: \w+ -> \w+$/;
/** Whether the library refused a status because of the one the ride already has. */
export const isWrongStep = (error: unknown) => error instanceof Error && WRONG_STEP_PATTERN.test(error.message);
/** For someone on the ride whom the library doesn't show the exact address to. */
export const addressNotShared = () => new V1Problem("not_allowed", "The Exact Address Isn't Available to You Yet");
// The library's waitlist words that a route also acts on.
const ALREADY_WAITING = "This rider is already on the waitlist for this carpool.";
const NO_LONGER_WAITING = "This rider is no longer on the waitlist.";
const OFFER_UNAVAILABLE = "This standby offer is no longer available.";
const ENTRY_JUST_CHANGED = "This waitlist entry just changed. Please try again.";
/** Whether a waitlist join found the rider already in line. */
export const isAlreadyWaiting = (error: unknown) => error instanceof Error && error.message === ALREADY_WAITING;
/** Whether the library found that the place in line had already ended. */
export const isNoLongerWaiting = (error: unknown) => error instanceof Error && error.message === NO_LONGER_WAITING;
const ENTRY_CHANGED = new Set([NO_LONGER_WAITING, OFFER_UNAVAILABLE, ENTRY_JUST_CHANGED]);
/** Whether the library refused because the place in line has moved on, as a second tap finds it. */
export const isEntryChanged = (error: unknown) => error instanceof Error && ENTRY_CHANGED.has(error.message);
const NEEDS_GUARDIAN: Answer = ["not_allowed", "A Parent or Guardian Needs to Approve This Ride First"];
// The library's words for accepting an offer that a route also acts on.
const REQUEST_NOT_OPEN = "Ride request is no longer open";
/** Whether the library found the request already matched or closed, as a second tap finds it. */
export const isRequestClosed = (error: unknown) => error instanceof Error && error.message === REQUEST_NOT_OPEN;
const DRIVER_NOT_CLEARED = "Driver is not eligible for this organization";
/** Whether the database refused an offer or a ride because its driver isn't cleared. */
export const isDriverNotCleared = (error: unknown) => error instanceof Error && error.message === DRIVER_NOT_CLEARED;
const REQUEST_CLOSED: Answer = ["bad_request", "That Ride Request Isn't Open Anymore"];
const DRIVER_CANNOT_DRIVE: Answer = ["bad_request", "That Driver Can't Drive Right Now. Choose Another Offer."];
/** For the family accepting an offer. The library's "not eligible" words are for the driver. */
export const offeringDriverCannotDrive = () => new V1Problem(...DRIVER_CANNOT_DRIVE);
const OFFER_GONE: Answer = ["bad_request", "That Seat Isn't Available Anymore"];
// The library's words for someone with no household to manage, which a route also acts on.
const NOT_A_GUARDIAN = "Only a parent or guardian can manage trusted adults";
const NO_HOUSEHOLD = "You do not manage an active household";
/** Whether the library refused because this person doesn't manage a household. */
export const isNotHouseholdManager = (error: unknown) => error instanceof Error && (error.message === NOT_A_GUARDIAN || error.message === NO_HOUSEHOLD);
const TOO_MANY_INVITATIONS = "Too many invitations sent recently. Try again later.";
export const INVITE_LIMIT_WORDS = "You've Sent a Lot of Invitations. Try Again Later.";
/** Whether the library's own count of invitations refused one. */
export const isInviteLimit = (error: unknown) => error instanceof Error && error.message === TOO_MANY_INVITATIONS;
/** For an invitation by phone number. BandWagon never texts one, and its link to share is only on the website. */
export const phoneInviteOnWebsite = () => new V1Problem("bad_request", "Invite by Email Here, or Use the Website to Invite by Phone Number");
const WEBSITE_INVITE: Answer = ["not_allowed", "Open This Invitation on the Website"];
const NEW_INVITE: Answer = ["bad_request", "Ask for a New Invitation"];

/** A seat change takes what the website takes, 1 to 12. */
const SEATS_OUT_OF_RANGE: Answer = ["bad_request", "Choose Between 1 and 12 Seats"];
export const seatsOutOfRange = () => new V1Problem(...SEATS_OUT_OF_RANGE);

const ANSWERS = new Map<string, Answer>(Object.entries({
  // ---- Not there, or not theirs ----
  "Ride not found": NOT_FOUND,
  "Ride request not found": NOT_FOUND,
  "Location not found": NOT_FOUND,
  "Carpool not found": NOT_FOUND,
  "Waitlist entry not found": NOT_FOUND,
  "Passenger not found": NOT_FOUND,
  "Active suggestion not found": NOT_FOUND,
  "Trusted adult not found": NOT_FOUND,
  "Trusted adult access not found": NOT_FOUND,
  "This resource belongs to another BandWagon organization": NOT_FOUND,
  "You are not a member of that organization": NOT_FOUND,
  "Person is not an active member of this organization": NOT_FOUND,
  "Only active members of this organization can join the waitlist.": NOT_FOUND,
  "This rider is no longer an active member of the organization.": NOT_FOUND,
  "You cannot manage rides for that person": NOT_FOUND,
  "Person is not authorized to update this ride": NOT_FOUND,
  "Person is not authorized to accept an offer for this request": NOT_FOUND,
  "Guardian is not authorized to approve this passenger's rides": NOT_FOUND,
  "You cannot change this waitlist entry": NOT_FOUND,
  "You cannot respond to this standby offer": NOT_FOUND,
  "Not authorized to set ride locations": NOT_FOUND,
  "One or more ride locations are unavailable": NOT_FOUND,
  "Ride location belongs to a different organization": NOT_FOUND,
  "Ride location is owned by another account": NOT_FOUND,
  // An app session can't carry Support View. If one ever does, it isn't told whether a pass exists.
  "Support View cannot open or use ride passes": NOT_FOUND,
  // The pickup check acts for fewer people than see a ride, such as not for a second family in a carpool.
  "You are not authorized for this ride": NOT_FOUND,
  "You are not authorized for this pickup verification": NOT_FOUND,
  "Pickup verification not found": NOT_FOUND,
  // Only the website looks a check up by its token, so no v1 route meets this or the two "code" messages below.
  "This pickup verification is for another ride": NOT_FOUND,
  // Another community's event, or another request's offer.
  "Event is not available for ride coordination": NOT_FOUND,
  "Offer is not available": NOT_FOUND,
  // Another household's invitation gets this too.
  "This invitation is no longer open": NOT_FOUND,
  "This invitation link is not valid": NOT_FOUND,
  // The library says these to any member who names a real ride or request, before
  // it looks at whether they have anything to do with it.
  "Only the assigned driver can update the driving status": NOT_FOUND,
  "Only the driver can change the seats in this carpool": NOT_FOUND,
  "Ride request is not open for offers": NOT_FOUND,
  "This carpool is not taking a waitlist.": NOT_FOUND,

  // ---- Driving ----
  "Enable your driver profile for this organization before offering a ride": DRIVER_SETUP,
  "Driver is not enabled for this organization": DRIVER_SETUP,
  [DRIVER_NOT_CLEARED]: DRIVER_SETUP, // raised by the database when an offer is saved
  "Driver does not have enough seats for this request": ["bad_request", "That's Not Enough Seats for This Request"],
  "Driver is no longer enabled for this organization": DRIVER_CANNOT_DRIVE,
  "Passenger cannot be the driver for this request": ["not_allowed", "You Can't Drive for Your Own Ride Request"],
  "Seats must be between 1 and 12": SEATS_OUT_OF_RANGE,
  "Seats can only change before the driver leaves": ["bad_request", "Seats Can Only Change Before the Driver Leaves"],

  // ---- Ride day ----
  "Verified pickup is required before marking this rider picked up": PICKUP_CHECK,
  "Verified pickup handshake is required before this rider can be marked picked up": PICKUP_CHECK, // raised by the database
  "Only the assigned driver can perform this ride update": DRIVER_ONLY,
  "This is a pooled ride. Record no-show for the individual passenger instead of ending the entire carpool.": ["bad_request", "This Carpool Has More Than One Rider, So It Can't End as a No Show"],
  "Ride has no active passenger assignment": ["bad_request", "This Ride Has No Riders"],

  // ---- The two-sided pickup check ----
  "Pickup verification becomes available when the driver is en route or has arrived": ["not_allowed", "A Pickup Check Only Works While the Driver Is On My Way or Has Arrived"],
  "Pickup verification is disabled for this organization": ["not_allowed", "This Community Doesn't Use Pickup Checks"],
  "Pickup verification has expired": ["not_allowed", "That Pickup Check Ran Out. Start a New One."],
  "No active pickup verification": NO_PICKUP_CHECK,
  "Pickup verification code is invalid": NOT_FOUND,
  "Pickup verification code does not match": ["bad_request", "That Code Doesn't Match"],

  // ---- Asking and approving ----
  "Active guardian consent is required before coordinating rides for this student": ["not_allowed", "A Parent or Guardian Needs to Give Consent on the Website First"],
  "Ride request can no longer be approved": REQUEST_CLOSED,
  [REQUEST_NOT_OPEN]: REQUEST_CLOSED,
  "This ride request is no longer open.": REQUEST_CLOSED,
  "Ride request is not open for matching": REQUEST_CLOSED,
  "Ride request requires guardian approval before matching": NEEDS_GUARDIAN,
  "Address is required": ["bad_request", "Enter an Address"],
  "Google Geocoding returned ZERO_RESULTS": ["bad_request", "We Couldn't Find That Address"],

  // ---- Waitlists ----
  "This organization has turned off waitlists.": ["not_allowed", "This Community Doesn't Use Waitlists"],
  "This carpool leaves too soon to join the waitlist.": ["bad_request", "This Carpool Leaves Too Soon to Join the Waitlist"],
  "This rider already has a seat in this carpool.": ["bad_request", "This Rider Already Has a Seat in This Carpool"],
  [ALREADY_WAITING]: ["bad_request", "This Rider Is Already on the Waitlist"],
  "This rider already has a seat in another carpool for this event.": ["bad_request", "This Rider Already Has a Seat in Another Carpool"],
  "This carpool still has open seats. Ask to join it instead.": ["bad_request", "This Carpool Still Has Open Seats"],
  "The driver cannot join their own waitlist.": ["bad_request", "The Driver Can't Join Their Own Waitlist"],
  "A guardian declined this ride request.": ["not_allowed", "A Parent or Guardian Declined This Ride"],
  "A guardian needs to approve this ride first.": NEEDS_GUARDIAN,
  [NO_LONGER_WAITING]: ["bad_request", "This Rider Isn't on the Waitlist Anymore"],
  [ENTRY_JUST_CHANGED]: ["bad_request", "The Waitlist Just Changed. Try Again."],
  [OFFER_UNAVAILABLE]: OFFER_GONE,
  "This standby offer has expired.": OFFER_GONE,
  "This carpool is no longer taking riders.": OFFER_GONE,
  "The seat is no longer available.": OFFER_GONE,
  "Ride request is already assigned to another active ride": ["bad_request", "This Rider Already Has a Ride"],
  "This standby offer is for a different event.": ["bad_request", "That Seat Is for a Different Event"],

  // ---- Trusted adults ----
  "Support View cannot change trusted adults": ["not_allowed", "Support View Can't Change Trusted Adults"],
  [NOT_A_GUARDIAN]: ["not_allowed", "Only a Parent or Guardian Can Manage Trusted Adults"],
  [NO_HOUSEHOLD]: ["not_allowed", "Only a Household Manager Can Do That"],
  "Enter a valid email address": ["bad_request", "Enter a Valid Email Address"],
  "Enter a valid mobile number": ["bad_request", "Enter a Valid Mobile Number"],
  "Choose email or phone": ["bad_request", "Choose Email or Phone"],
  "You cannot invite yourself": ["bad_request", "You Can't Invite Yourself"],
  "Choose at least one thing this person can do": ["bad_request", "Choose at Least One Thing This Person Can Do"],
  "Add a child to your household first": ["bad_request", "Add a Child to Your Household First"],
  "Choose which children this covers": ["bad_request", "Choose Which Children This Covers"],
  "Choose at least one child": ["bad_request", "Choose at Least One Child"],
  // Someone else's child.
  "You can only choose children in your household": NOT_FOUND,
  "Enter a valid end date": ["bad_request", "Enter a Valid End Date"],
  "The end date must be in the future": ["bad_request", "Choose an End Date in the Future"],
  [TOO_MANY_INVITATIONS]: ["too_many_requests", INVITE_LIMIT_WORDS],
  "Unknown status": ["bad_request", "Check What You Entered and Try Again"],
  "This trusted adult was removed. Send a new invitation instead.": ["bad_request", "This Trusted Adult Was Removed. Send a New Invitation."],
  "This trusted adult was already removed": ["bad_request", "This Trusted Adult Was Already Removed"],
  // Accepting an invitation happens on the website only.
  "Support View cannot accept invitations": WEBSITE_INVITE,
  "You cannot accept this invitation": WEBSITE_INVITE,
  "You are already part of this household": ["bad_request", "You're Already Part of This Household"],
  "The children on this invitation are no longer in the household. Ask for a new invitation.": NEW_INVITE,
  "The person who invited you can no longer give these permissions. Ask for a new invitation.": NEW_INVITE,

  // ---- Rider badges ----
  // No v1 route meets these: badges are made and replaced on the website only.
  "Only a guardian can manage a rider badge": ["not_allowed", "Only a Parent or Guardian Can Manage a Rider Badge"],
  "Turn on Guardian Consent for this child first": ["not_allowed", "Turn On Guardian Consent for This Child on the Website First"],
} satisfies Record<string, Answer>));

/** The messages with something filled in. Each is matched from start to end. */
const FILLED_IN: readonly (readonly [RegExp, Answer])[] = [
  [/^Driver is not eligible for this organization: .+$/, DRIVER_SETUP],
  [WRONG_STEP_PATTERN, WRONG_STEP],
  [/^This carpool already has \d+ seats taken or offered$/, ["bad_request", "Those Seats Are Already Taken or Offered"]],
  // Names children, one after another.
  [/^You can only give permissions you have yourself: .+\. Choose only those children or turn off that permission\.$/s, ["not_allowed", "You Can Only Give Permissions You Have Yourself"]],
  [/^This invitation was sent to .+\. Sign in with that (email|verified phone number) to accept it\.$/, WEBSITE_INVITE],
];

/** What to answer for an error from the ride library, or null when its message isn't a known one. */
export function rideProblem(error: unknown): V1Problem | null {
  if (!(error instanceof Error)) return null;
  const answer = ANSWERS.get(error.message) ?? FILLED_IN.find(([pattern]) => pattern.test(error.message))?.[1];
  return answer ? new V1Problem(...answer) : null;
}

/**
 * What a ride route throws in place of an error it met. Without this the v1
 * wrapper would pass a plain error's own message on, as it does for the routes
 * whose library errors are written for people.
 */
export function rideFailure(error: unknown): Error {
  if (namesItsCode(error)) return error;
  return rideProblem(error) ?? new V1Problem("server_problem", "Something went wrong. Try again.", { cause: error });
}
