import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, expect, request, test, type APIRequestContext } from "@playwright/test";
import pg from "pg";
import QRCode from "qrcode";

const databaseUrl = process.env.DATABASE_URL;
const authSecret = process.env.AUTH_SECRET || process.env.DATA_ENCRYPTION_KEY;
const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
const runId = `pass-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
test.skip(!databaseUrl || !authSecret, "DATABASE_URL and AUTH_SECRET are required");

const pool = new pg.Pool({ connectionString: databaseUrl, ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : false });
const people: string[] = [];
const contexts: APIRequestContext[] = [];
type Person = { id: string; token: string; api: APIRequestContext };
let org = "";
let parent: Person, otherParent: Person, driver: Person, stranger: Person;
let kid = "", kid2 = "";

const one = async (sql: string, values: unknown[]) => (await pool.query(sql, values)).rows[0];

async function adult(name: string): Promise<Person> {
  const household = await one("insert into households(name,status) values($1,'active') returning id", [name]);
  const person = await one("insert into people(household_id,display_name,person_type,status) values($1,$2,'adult','active') returning id", [household.id, name]);
  people.push(person.id);
  const account = await one("insert into user_accounts(person_id,status,onboarding_completed_at) values($1,'active',now()) returning id", [person.id]);
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [org, person.id]);
  const token = crypto.randomBytes(32).toString("base64url");
  const hash = crypto.createHmac("sha256", authSecret!).update(`session:${token}`).digest("hex");
  await pool.query("insert into auth_sessions(user_account_id,token_hash,expires_at) values($1,$2,now()+interval '1 day')", [account.id, hash]);
  const api = await request.newContext({ baseURL, extraHTTPHeaders: { cookie: `bw_session=${token}` } });
  contexts.push(api);
  return { id: person.id, token, api };
}

async function child(name: string, guardian: string) {
  const person = await one("insert into people(display_name,person_type,status) values($1,'minor','active') returning id", [name]);
  people.push(person.id);
  await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id,can_manage_profile,can_approve_rides) values($1,$2,true,true)", [guardian, person.id]);
  await pool.query("insert into guardian_consents(minor_person_id,guardian_person_id,consent_type,status) values($1,$2,'platform_minor_use','active')", [person.id, guardian]);
  return person.id as string;
}

async function ride(riders: { person: string; requester: string }[], status = "arrived", pickup = "now()") {
  const requests = [];
  for (const rider of riders) requests.push(await one("insert into ride_requests(organization_id,requester_person_id,passenger_person_id,direction,status) values($1,$2,$3,'to_event','matched') returning id", [org, rider.requester, rider.person]));
  const offer = await one("insert into ride_offers(ride_request_id,driver_person_id,seats_offered,status) values($1,$2,4,'accepted') returning id", [requests[0].id, driver.id]);
  const created = await one(`insert into rides(organization_id,ride_request_id,accepted_offer_id,driver_person_id,status,scheduled_pickup_at) values($1,$2,$3,$4,$5,${pickup}) returning id`, [org, requests[0].id, offer.id, driver.id, status]);
  for (const [index, rider] of riders.entries()) {
    await pool.query("insert into ride_passengers(ride_id,person_id,ride_request_id) values($1,$2,$3)", [created.id, rider.person, requests[index].id]);
    await pool.query("insert into ride_request_assignments(ride_id,ride_request_id) values($1,$2) on conflict do nothing", [created.id, requests[index].id]);
  }
  return created.id as string;
}

const passFor = async (who: Person, rideId: string) => {
  const response = await who.api.get(`/api/ride-pass?rideId=${rideId}`);
  return { status: response.status(), body: await response.json() };
};
const post = async (who: Person, url: string, data: unknown) => (await (await who.api.post(url, { data })).json());
const scan = async (who: Person, kind: "p" | "b", token: string) => (await post(who, "/api/ride-pass", { action: "scan", code: `#${kind}=${token}` })).result;
const statusOf = async (rideId: string) => (await one("select status from rides where id=$1", [rideId])).status;

test.beforeAll(async () => {
  org = (await one("insert into organizations(name,display_name,slug,status,discoverability,pickup_verification_mode) values($1,$1,$2,'active','unlisted','recommended') returning id", [`Passes ${runId}`, runId])).id;
  [parent, otherParent, driver, stranger] = [await adult("Pat Parent"), await adult("Olive Other"), await adult("Dana Driver"), await adult("Sam Stranger")];
  await pool.query("insert into driver_profiles(person_id,default_capacity,status,vehicle_color,vehicle_make,vehicle_model) values($1,4,'active','Blue','Honda','Odyssey')", [driver.id]);
  await pool.query("insert into driver_organization_settings(organization_id,driver_person_id,status,default_capacity,willing_by_default) values($1,$2,'active',4,true)", [org, driver.id]);
  kid = await child("Riley", parent.id);
  kid2 = await child("Jordan", otherParent.id);
});
test.beforeEach(async () => {
  await pool.query("delete from rides where organization_id=$1", [org]);
  await pool.query("update guardian_relationships set require_verified_pickup=false where minor_person_id=any($1::uuid[])", [[kid, kid2]]);
});
test.afterAll(async () => {
  await Promise.all(contexts.map(api => api.dispose()));
  if (org) await pool.query("delete from rides where organization_id=$1", [org]);
  if (org) await pool.query("delete from organizations where id=$1", [org]);
  if (people.length) await pool.query("delete from people where id=any($1::uuid[])", [people]);
  await pool.end();
});

test("a carpool checks in one rider at a time and is picked up when everyone is in", async () => {
  const id = await ride([{ person: kid, requester: parent.id }, { person: kid2, requester: otherParent.id }], "driver_en_route");
  const mine = await passFor(parent, id);
  expect(mine.body.result.passes.map((p: { name: string }) => p.name)).toEqual(["Riley"]);
  const token = mine.body.result.passes[0].token;
  const stored = await one("select code_hash,nonce from ride_passes where ride_id=$1 and person_id=$2", [id, kid]);
  expect(JSON.stringify(stored)).not.toContain(token);

  expect(await scan(driver, "p", token)).toMatchObject({ result: "checked_in", riderName: "Riley", ridersLeft: 1 });
  expect(await statusOf(id)).toBe("arrived");
  expect(await scan(driver, "p", token)).toMatchObject({ result: "already" });
  expect((await passFor(parent, id)).body.result.passes[0]).toMatchObject({ token: null });

  const second = (await passFor(otherParent, id)).body.result.passes[0].token;
  expect(await scan(driver, "p", second)).toMatchObject({ result: "checked_in", ridersLeft: 0 });
  expect(await statusOf(id)).toBe("picked_up");
});

test("two scans at the same moment check the rider in once", async () => {
  const id = await ride([{ person: kid, requester: parent.id }]);
  const token = (await passFor(parent, id)).body.result.passes[0].token;
  const results = await Promise.all([scan(driver, "p", token), scan(driver, "p", token), scan(driver, "p", token)]);
  expect(results.filter(r => r.result === "checked_in")).toHaveLength(1);
  expect((await one("select count(*)::int as n from ride_status_events where ride_id=$1 and event_type='rider_checked_in'", [id])).n).toBe(1);
});

test("the wrong driver is refused, learns nothing, and the try is logged", async () => {
  const id = await ride([{ person: kid, requester: parent.id }]);
  const token = (await passFor(parent, id)).body.result.passes[0].token;
  const refused = await scan(stranger, "p", token);
  expect(refused).toEqual({ result: "refused", message: expect.stringContaining("isn't on your ride") });
  expect(JSON.stringify(refused)).not.toContain("Riley");
  expect((await one("select actor_person_id from ride_status_events where ride_id=$1 and event_type='check_in_refused'", [id])).actor_person_id).toBe(stranger.id);
});

test("the driver, strangers and other families cannot open a rider's pass", async () => {
  const id = await ride([{ person: kid, requester: parent.id }]);
  for (const who of [driver, stranger, otherParent]) expect(await passFor(who, id)).toMatchObject({ status: 400, body: { error: "Ride not found" } });
  const anonymous = await request.newContext({ baseURL });
  expect((await anonymous.get(`/api/ride-pass?rideId=${id}`)).status()).toBe(401);
  await anonymous.dispose();
});

test("passes are off before the driver leaves, on the wrong day, and after the ride", async () => {
  for (const [status, pickup, text] of [["confirmed", "now()", "On My Way"], ["arrived", "now()+interval '2 days'", "different day"]]) {
    const id = await ride([{ person: kid, requester: parent.id }], status, pickup);
    const token = (await passFor(parent, id)).body.result.passes[0].token;
    expect((await scan(driver, "p", token)).message).toContain(text);
  }
  const id = await ride([{ person: kid, requester: parent.id }]);
  const token = (await passFor(parent, id)).body.result.passes[0].token;
  await pool.query("update rides set status='cancelled' where id=$1", [id]);
  expect((await scan(driver, "p", token)).message).toContain("finished or cancelled");
});

test("verified pickup accepts a scanned pass but not a badge or a tapped name", async () => {
  await pool.query("update guardian_relationships set require_verified_pickup=true where minor_person_id=$1", [kid]);
  const id = await ride([{ person: kid, requester: parent.id }]);
  const badge = (await post(parent, "/api/rider-badge", { action: "create", personId: kid })).result.badge.token;
  expect((await scan(driver, "b", badge)).message).toContain("Verified Pickup");
  expect((await post(driver, "/api/ride-pass", { action: "check_off", rideId: id, personId: kid })).result.result).toBe("refused");
  expect((await (await driver.api.post("/api/product", { data: { action: "transition_ride", rideId: id, toStatus: "picked_up" } })).json()).error).toContain("Verified pickup is required");
  const token = (await passFor(parent, id)).body.result.passes[0].token;
  expect((await scan(driver, "p", token)).result).toBe("checked_in");
  expect(await statusOf(id)).toBe("picked_up");
});

test("a guardian's printed badge checks a child in and dies when replaced", async () => {
  for (const who of [driver, stranger, otherParent]) expect((await post(who, "/api/rider-badge", { action: "create", personId: kid })).error).toContain("Only a guardian");
  const first = (await post(parent, "/api/rider-badge", { action: "create", personId: kid })).result.badge.token;
  const second = (await post(parent, "/api/rider-badge", { action: "create", personId: kid })).result.badge.token;
  const id = await ride([{ person: kid, requester: parent.id }]);
  expect((await scan(driver, "b", first)).result).toBe("refused");
  expect((await scan(stranger, "b", second)).message).toContain("isn't on your ride");
  expect(await scan(driver, "b", second)).toMatchObject({ result: "checked_in", riderName: "Riley" });
  expect(await statusOf(id)).toBe("picked_up");
  await post(parent, "/api/rider-badge", { action: "turn_off", personId: kid });
  expect((await scan(driver, "b", second)).message).toContain("recognize");
});

// A one-second camera clip of a QR code, in the format Chromium's fake camera reads.
function cameraClip(text: string) {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: "M" });
  const width = 640, height = 480, cell = Math.floor(380 / modules.size), size = cell * modules.size;
  const left = (width - size) >> 1, top = (height - size) >> 1;
  const luma = Buffer.alloc(width * height, 225);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (modules.get(Math.floor(y / cell), Math.floor(x / cell))) luma[(top + y) * width + left + x] = 25;
  const frame = Buffer.concat([Buffer.from("FRAME\n"), luma, Buffer.alloc(width * height / 2, 128)]);
  const file = path.join(os.tmpdir(), `${runId}.y4m`);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420mpeg2\n`), ...Array(10).fill(frame)]));
  return file;
}

test("the driver scans with the camera and the rider's screen turns green", async ({ browser }) => {
  const id = await ride([{ person: kid, requester: parent.id }]);
  const token = (await passFor(parent, id)).body.result.passes[0].token;
  const phone = { viewport: { width: 390, height: 844 } };
  const riderContext = await browser.newContext(phone);
  await riderContext.addCookies([{ name: "bw_session", value: parent.token, url: baseURL }]);
  const rider = await riderContext.newPage();
  await rider.goto(`${baseURL}/app/rides`);
  await rider.getByRole("link", { name: "Show Ride Pass" }).click();
  await expect(rider.getByRole("img", { name: "Ride pass QR code for Riley" }).locator("svg")).toBeVisible();
  await expect(rider.getByText("Blue Honda Odyssey")).toBeVisible();
  expect(await rider.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const clip = cameraClip(`${baseURL}/app/rides/scan#p=${token}`);
  const camera = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${clip}`] });
  try {
    const driverContext = await camera.newContext({ ...phone, permissions: ["camera"], baseURL });
    await driverContext.addCookies([{ name: "bw_session", value: driver.token, url: baseURL }]);
    const page = await driverContext.newPage();
    await page.goto("/app/rides/scan");
    await page.getByRole("button", { name: "Start Scanning" }).click();
    await expect(page.getByText("Riley is checked in.")).toBeVisible();
    await expect(page.getByText("Everyone is in.")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await camera.close();
    fs.rmSync(clip, { force: true });
  }
  await expect(rider.getByText("You're Checked In", { exact: true })).toBeVisible();
  await riderContext.close();
});

test("scanning with the normal phone camera works and clears the code from the address bar", async ({ browser }) => {
  const id = await ride([{ person: kid, requester: parent.id }]);
  const token = (await passFor(parent, id)).body.result.passes[0].token;
  const context = await browser.newContext();
  await context.addCookies([{ name: "bw_session", value: driver.token, url: baseURL }]);
  const page = await context.newPage();
  const sent: string[] = [];
  page.on("request", r => sent.push(`${r.url()} ${r.headers().referer || ""}`));
  await page.goto(`${baseURL}/app/rides/scan#p=${token}`);
  await expect(page.getByText("Riley is checked in.")).toBeVisible();
  expect(page.url()).not.toContain(token);
  expect(sent.join("\n")).not.toContain(token);
  await context.close();
});

test("only the scan page may use the camera", async () => {
  expect((await driver.api.get("/app/rides/scan")).headers()["permissions-policy"]).toContain("camera=(self)");
  expect((await driver.api.get("/app/rides")).headers()["permissions-policy"]).toContain("camera=()");
});
