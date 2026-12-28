import assert from "node:assert/strict";
import test from "node:test";
import { hasConfirmed, isSecondStart, openCheckId, pickupCheckAnswer } from "../src/lib/api-v1/pickup-check.ts";

const NOW = Date.parse("2026-01-05T15:00:00.000Z");
const later = new Date(NOW + 60_000);
const handshake = (over: Record<string, unknown> = {}) => ({
  id: "check-1", rideId: "ride-1", phraseColor: "Blue", phraseWord: "Rocket", phraseIcon: "R", status: "pending", expiresAt: later,
  viewerRole: "passenger", driverConfirmedAt: null, passengerConfirmedAt: null, verifiedAt: null, ...over,
});
const found = (over: Record<string, unknown> | null = {}) => ({ required: true, mode: "required", handshake: over && handshake(over) }) as any;

async function answer(value: any) {
  const reported: string[] = [];
  const body = await pickupCheckAnswer(value, "rider-1", async (error) => { reported.push((error as Error).message); }, NOW);
  return { body, reported };
}

test("a pickup check is only the listed fields, with the caller's side as the rider", async () => {
  const { body, reported } = await answer(found({ driverConfirmedAt: new Date(NOW), status: "driver_confirmed", tokenHash: "secret", token: "secret", fallbackCode: "1234", driver_person_id: "someone", passengerPersonId: "someone" }));
  assert.deepEqual(body, {
    required: true, mode: "required", riderPersonId: "rider-1",
    check: { id: "check-1", color: "Blue", word: "Rocket", icon: "R", status: "driver_confirmed", expiresAt: later.toISOString(), myRole: "rider", iConfirmed: false, theyConfirmed: true },
  });
  assert.deepEqual(reported, []);
});

test("the driver's own confirmation is theirs", async () => {
  const { body } = await answer(found({ viewerRole: "driver", driverConfirmedAt: new Date(NOW), status: "driver_confirmed" }));
  assert.deepEqual([body.check!.myRole, body.check!.iConfirmed, body.check!.theyConfirmed], ["driver", true, false]);
});

test("no check is null, and the rider is still named by ID", async () => {
  assert.deepEqual((await answer(found(null))).body, { required: true, mode: "required", riderPersonId: "rider-1", check: null });
});

test("an open check whose time has passed is expired, and a verified one stays verified", async () => {
  for (const status of ["pending", "driver_confirmed", "passenger_confirmed"]) {
    assert.equal((await answer(found({ status, expiresAt: new Date(NOW) }))).body.check!.status, "expired", status);
  }
  assert.equal((await answer(found({ status: "verified", expiresAt: new Date(NOW - 1) }))).body.check!.status, "verified");
});

test("a status that isn't in the list is reported and answered as expired", async () => {
  for (const status of ["cancelled", "mismatch", "constructor"]) {
    const { body, reported } = await answer(found({ status }));
    assert.equal(body.check!.status, "expired", status);
    assert.deepEqual(reported, [`Unknown pickup check status: ${status}`]);
  }
});

test("only a check that's still open can be confirmed", () => {
  for (const status of ["pending", "driver_confirmed", "passenger_confirmed"]) assert.equal(openCheckId(found({ status }), NOW), "check-1", status);
  for (const status of ["verified", "expired", "cancelled"]) assert.equal(openCheckId(found({ status }), NOW), null, status);
  assert.equal(openCheckId(found({ expiresAt: new Date(NOW) }), NOW), null);
  assert.equal(openCheckId(found(null), NOW), null);
});

test("whether the caller's side has confirmed already", () => {
  assert.equal(hasConfirmed(found({ passengerConfirmedAt: new Date(NOW) })), true);
  assert.equal(hasConfirmed(found({ driverConfirmedAt: new Date(NOW) })), false);
  assert.equal(hasConfirmed(found({ viewerRole: "driver", driverConfirmedAt: new Date(NOW) })), true);
  assert.equal(hasConfirmed(found(null)), false);
});

test("a second start at the same moment is told apart from other database errors", () => {
  assert.equal(isSecondStart({ code: "23505", constraint: "ride_pickup_handshake_one_active_idx" }), true);
  for (const error of [{ code: "23505", constraint: "ride_pickup_handshakes_token_hash_key" }, { code: "23503" }, new Error("x"), null, undefined]) assert.equal(isSecondStart(error), false);
});
