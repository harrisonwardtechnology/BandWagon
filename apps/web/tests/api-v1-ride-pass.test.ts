import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import jsQR from "jsqr";
import QRCode from "qrcode";
import { problemFromError } from "../src/lib/api-v1/policy.ts";
import { checkInAnswer, checkInFromLibrary, driverRiders, passesStatus, passQr, passesToShow } from "../src/lib/api-v1/ride-pass.ts";
import { rideCheckInResponse, ridePassesResponse, ridePassesStatusResponse, ridePassRidersResponse, rideScanRequest } from "../src/lib/api-v1/schemas.ts";
import { codeUrl, parseRideCode } from "../src/lib/ride-pass-policy.ts";

// The PNG reader the qrcode package itself uses.
const require = createRequire(import.meta.url);
const { PNG } = createRequire(require.resolve("qrcode"))("pngjs");

const ORIGIN = "https://rides.example.org";
const TOKEN = "Ab3_-".repeat(9).slice(0, 43);
const RIDE_ID = "00000000-0000-4000-8000-000000000001";
const RIDER_ID = "00000000-0000-4000-8000-000000000002";
const at = (minute: number) => new Date(Date.UTC(2027, 0, 2, 3, minute));

/** What the library reads, with columns a row could bring along later. */
const found = () => ({
  rideId: RIDE_ID, status: "arrived", title: "Practice", pickupAt: at(30) as Date | null, scheduledPickupAt: at(30) as Date | null, eventStartsAt: at(45) as Date | null, eventAllDay: false, driverName: "Dana", vehicle: null, opensAt: at(0),
  organizationId: "private", driverPersonId: "private",
  passes: [
    { personId: RIDER_ID, name: "Riley", token: TOKEN as string | null, checkedInAt: null as Date | null, nonce: "private" },
    { personId: RIDE_ID, name: "Jordan", token: null, checkedInAt: at(40), nonce: "private" },
  ],
});

const pixels = (dataUrl: string) => PNG.sync.read(Buffer.from(dataUrl.replace("data:image/png;base64,", ""), "base64")) as { width: number; height: number; data: Buffer };

test("the passes answer picks every field by name", async () => {
  const answer = await passesToShow(found(), ORIGIN);
  const code = codeUrl(ORIGIN, "pass", TOKEN);
  assert.deepEqual(answer, {
    ride: { id: RIDE_ID, status: "arrived", title: "Practice", pickupAt: at(30).toISOString(), eventStartsAt: at(45).toISOString(), eventAllDay: false, driverName: "Dana", vehicle: null, opensAt: at(0).toISOString() },
    passes: [
      { personId: RIDER_ID, name: "Riley", code, qr: await passQr(code), checkedInAt: null },
      { personId: RIDE_ID, name: "Jordan", code: null, qr: null, checkedInAt: at(40).toISOString() },
    ],
    walletReady: false,
  });
  assert.deepEqual(ridePassesResponse.parse(answer), answer);
  assert.deepEqual(parseRideCode(answer.passes[0].code), { kind: "pass", token: TOKEN });
  assert.equal(JSON.stringify(answer).includes("private"), false);
});

test("the status answer is the ride, its status and who is in, and draws nothing", async (t) => {
  const draw = t.mock.method(QRCode, "toDataURL");
  const answer = passesStatus(found());
  assert.deepEqual(answer, {
    ride: { id: RIDE_ID, status: "arrived" },
    passes: [{ personId: RIDER_ID, checkedInAt: null }, { personId: RIDE_ID, checkedInAt: at(40).toISOString() }],
  });
  assert.deepEqual(ridePassesStatusResponse.parse(answer), answer);
  assert.equal(ridePassesStatusResponse.safeParse({ ...answer, walletReady: false }).success, false);
  assert.equal(draw.mock.callCount(), 0);
  // The passes answer draws one for each code, so the count works.
  await passesToShow(found(), ORIGIN);
  assert.equal(draw.mock.callCount(), 1);
});

test("a pickup time is one somebody set or a timed event's start, and never an all-day event's", async () => {
  const start = at(45);
  const iso = start.toISOString();
  const cases = [
    // The library's own pickupAt falls back to the event's start, all day or not.
    [{ pickupAt: start, scheduledPickupAt: null, eventStartsAt: start, eventAllDay: true }, [null, iso, true]],
    [{ pickupAt: at(30), scheduledPickupAt: at(30), eventStartsAt: start, eventAllDay: true }, [at(30).toISOString(), iso, true]],
    [{ pickupAt: start, scheduledPickupAt: null, eventStartsAt: start, eventAllDay: false }, [iso, iso, false]],
    [{ pickupAt: null, scheduledPickupAt: null, eventStartsAt: null, eventAllDay: false }, [null, null, false]],
  ] as const;
  for (const [times, expected] of cases) {
    const { ride } = await passesToShow({ ...found(), ...times, passes: [] }, ORIGIN);
    assert.deepEqual([ride.pickupAt, ride.eventStartsAt, ride.eventAllDay], expected);
    const [driven] = driverRiders([{ rideId: RIDE_ID, status: "arrived", title: "Practice", ...times, riders: [] }]).rides;
    assert.deepEqual([driven.pickupAt, driven.eventStartsAt, driven.eventAllDay], expected);
  }
});

test("the picture reads back as its code, is dark on white with a quiet zone, and is small", async () => {
  // An everyday address, and a far longer one than any real site has.
  for (const origin of [ORIGIN, `https://${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.example.org`]) {
    const code = codeUrl(origin, "pass", TOKEN);
    const qr = await passQr(code);
    assert.ok(qr.startsWith("data:image/png;base64,"));
    assert.ok(qr.length < 40_000, `${qr.length} characters`);
    const { width, height, data } = pixels(qr);
    assert.deepEqual([width, height], [600, 600]);
    const read = jsQR(new Uint8ClampedArray(data), width, height, { inversionAttempts: "dontInvert" });
    assert.equal(read?.data, code);
    // 4 modules of white on every side.
    const modules = 17 + 4 * read!.version;
    const quiet = Math.floor(4 * (width / (modules + 8)));
    let darkest = 255;
    let inside = 255;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const value = data[(y * width + x) * 4];
      if (x < quiet || y < quiet || x >= width - quiet || y >= height - quiet) darkest = Math.min(darkest, value);
      else inside = Math.min(inside, value);
    }
    assert.deepEqual([darkest, inside], [255, 0]);
  }
});

test("a driver's riders are picked by name, with no code", () => {
  const rides = [{ rideId: RIDE_ID, status: "confirmed", title: "Ride", pickupAt: null, scheduledPickupAt: null, eventStartsAt: null, eventAllDay: false, driverPersonId: "private", riders: [{ personId: RIDER_ID, name: "Riley", checkedInAt: at(5), needsPass: true, token: "private" }] }];
  const answer = driverRiders(rides);
  assert.deepEqual(answer, { rides: [{ rideId: RIDE_ID, status: "confirmed", title: "Ride", pickupAt: null, eventStartsAt: null, eventAllDay: false, riders: [{ personId: RIDER_ID, name: "Riley", checkedInAt: at(5).toISOString(), needsPass: true }] }] });
  assert.deepEqual(ridePassRidersResponse.parse(answer), answer);
  assert.deepEqual(driverRiders([]), { rides: [] });
});

const everything = { message: "Words", riderName: "Riley", rideId: RIDE_ID, ridersLeft: 0, checkedInAt: at(5) as unknown as string, driverName: "private" };

test("a refusal carries its words and nothing else, whatever the library sends", () => {
  const answer = checkInAnswer({ result: "refused", ...everything });
  assert.deepEqual(answer, { result: "refused", message: "Words" });
  assert.deepEqual(Object.keys(answer), ["result", "message"]);
  assert.deepEqual(rideCheckInResponse.parse(answer), answer);
});

test("a kind of result nobody planned for carries no name either", () => {
  assert.deepEqual(checkInAnswer({ result: "held" as unknown as "refused", ...everything }), { result: "held", message: "Words" });
});

test("a check-in, new or repeated, says who and how many are left", () => {
  for (const result of ["checked_in", "already"] as const) {
    const answer = checkInAnswer({ result, ...everything });
    assert.deepEqual(answer, { result, message: "Words", riderName: "Riley", rideId: RIDE_ID, ridersLeft: 0, checkedInAt: at(5).toISOString() });
    assert.deepEqual(rideCheckInResponse.parse(answer), answer);
  }
});

test("the library's errors go through the ride table, and its own words never come out", async () => {
  const problem = (message: string) => checkInFromLibrary(Promise.reject(new Error(message))).then(() => null, problemFromError);
  const missing = await problem("Ride not found");
  assert.deepEqual(missing, { code: "not_found", message: "We Couldn't Find That. It May Have Changed.", unexpected: false });
  assert.deepEqual(await problem("Support View cannot open or use ride passes"), missing);
  assert.deepEqual(await problem("Something new about Riley"), { code: "server_problem", message: "Something went wrong. Try again.", unexpected: true });
});

test("a scan takes one code of at most 400 characters and nothing else", () => {
  const accepts = (body: unknown) => rideScanRequest.safeParse(body).success;
  for (const code of ["", "x", "a".repeat(400)]) assert.equal(accepts({ code }), true);
  for (const wrong of [null, {}, { code: "a".repeat(401) }, { code: 7 }, { code: null }, { code: "x", method: "pass" }]) assert.equal(accepts(wrong), false);
});
