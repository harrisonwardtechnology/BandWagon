import assert from "node:assert/strict";
import test from "node:test";
import { trustedAdultInviteRequest, trustedAdultInviteResponse, trustedAdultsResponse } from "../src/lib/api-v1/schemas.ts";
import { mapTrustedAdults } from "../src/lib/api-v1/trusted-adults-map.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = new Date("2027-01-05T18:00:00Z");
const AT = "2027-01-05T18:00:00.000Z";
const SECRET = "must-not-leave";
const extras = { email: SECRET, phone: SECRET, normalized_email: SECRET, phoneLookupHash: SECRET, token: SECRET, tokenHash: SECRET, inviteUrl: SECRET, personId: SECRET, revokedAt: SECRET, surprise: SECRET };
const scopes = { requestRides: true, approveRides: false, viewRideDetails: true, receiveNotifications: true };

const household = () => ({
  household: { id: SECRET, name: SECRET },
  children: [{ id: uuid(1), name: "Casey" }, { id: uuid(2), name: "Riley" }],
  pendingApprovals: [extras],
  history: [extras],
  delegates: [
    { ...extras, id: uuid(10), name: "Gail Grandparent", relationshipLabel: "Grandma", status: "active", state: "active", scopes, childScope: "all", childIds: [], endsAt: null, createdAt: at },
    { ...extras, id: uuid(11), name: "Nan Nanny", relationshipLabel: null, status: "paused", state: "paused", scopes, childScope: "selected", childIds: [uuid(2), uuid(99)], endsAt: at, createdAt: at },
    { ...extras, id: uuid(12), name: SECRET, relationshipLabel: null, status: "revoked", state: "revoked", scopes, childScope: "all", childIds: [], endsAt: null, createdAt: at },
  ],
  invitations: [
    { ...extras, id: uuid(20), contactType: "email", contactHint: "g***@example.org", relationshipLabel: null, scopes, childScope: "all", childIds: [], endsAt: null, expiresAt: at, createdAt: at, state: "active" },
    ...["revoked", "expired"].map((state, i) => ({ ...extras, id: uuid(21 + i), contactType: "email", contactHint: SECRET, relationshipLabel: null, scopes, childScope: "all", childIds: [], endsAt: null, expiresAt: at, createdAt: at, state })),
  ],
});
const families = () => [
  { ...extras, delegateId: uuid(30), householdName: "The Other Family", state: "paused", endsAt: at, permissions: [SECRET], scopes, children: [{ ...extras, id: uuid(3), name: SECRET }] },
];

test("only what the household page shows is left, and it matches the schema", () => {
  const sent = JSON.parse(JSON.stringify(mapTrustedAdults(household(), families())));
  assert.deepEqual(trustedAdultsResponse.parse(sent), sent);
  assert.doesNotMatch(JSON.stringify(sent), new RegExp(SECRET));
  const mayDo = ["request_rides", "view_ride_details", "receive_notifications"];
  assert.deepEqual(sent, {
    canManage: true,
    trustedAdults: [
      { id: uuid(10), name: "Gail Grandparent", relationshipLabel: "Grandma", status: "active", mayDo, allChildren: true, childNames: ["Casey", "Riley"], endsAt: null },
      { id: uuid(11), name: "Nan Nanny", relationshipLabel: null, status: "paused", mayDo, allChildren: false, childNames: ["Riley"], endsAt: AT },
    ],
    invitations: [{ id: uuid(20), contactHint: "g***@example.org", relationshipLabel: null, sentAt: AT, expiresAt: AT }],
    familiesHelped: [{ id: uuid(30), householdName: "The Other Family", status: "paused", mayDo, endsAt: AT }],
  });
});

test("an invitation takes an email address only", () => {
  const invite = { contact: "gail@example.org", scopes: { requestRides: true }, childScope: "all" };
  assert.equal(trustedAdultInviteRequest.safeParse({ ...invite, contactType: "email" }).success, true);
  assert.equal(trustedAdultInviteRequest.safeParse({ ...invite, contactType: "phone" }).success, false);
});

test("someone who doesn't manage a household gets the families they help and nothing to manage", () => {
  const answer = mapTrustedAdults(null, families());
  assert.deepEqual([answer.canManage, answer.trustedAdults, answer.invitations, answer.familiesHelped.length], [false, [], [], 1]);
});

test("only an invite's answer says which invitation was made, by ID or null", () => {
  const lists = JSON.parse(JSON.stringify(mapTrustedAdults(household(), families())));
  const answer = { ...lists, emailSent: true };
  for (const invitationId of [uuid(20), null]) assert.equal(trustedAdultInviteResponse.safeParse({ ...answer, invitationId }).success, true, String(invitationId));
  for (const wrong of [answer, { ...answer, invitationId: "newest" }]) assert.equal(trustedAdultInviteResponse.safeParse(wrong).success, false);
  assert.equal(trustedAdultsResponse.safeParse({ ...lists, invitationId: uuid(20) }).success, false);
});
