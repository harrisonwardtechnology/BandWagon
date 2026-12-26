import crypto from "node:crypto";
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import pg from "pg";

// The "Your Phones" section of Settings, Security. The routes behind it are tested in api-v1.spec.ts.

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
const authSecret = process.env.AUTH_SECRET || process.env.DATA_ENCRYPTION_KEY;
const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
const runId = `e2e-phones-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

test.skip(!databaseUrl || !authSecret, "DATABASE_URL and AUTH_SECRET are required");

const pool = new Pool({ connectionString: databaseUrl, ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : false });
const createdPeople: string[] = [];
const createdHouseholds: string[] = [];

function tokenHash(token: string) {
  return crypto.createHmac("sha256", authSecret!).update(`session:${token}`).digest("hex");
}

/** An adult with a website sign-in. Returns the account and the cookie's token. */
async function seedWebPerson(displayName: string) {
  const household = await pool.query("insert into households(name,status) values($1,'active') returning id", [`${displayName} Household`]);
  createdHouseholds.push(household.rows[0].id);
  const person = await pool.query("insert into people(household_id,display_name,person_type,status) values($1,$2,'adult','active') returning id", [household.rows[0].id, displayName]);
  createdPeople.push(person.rows[0].id);
  const account = await pool.query("insert into user_accounts(person_id,status,onboarding_completed_at) values($1,'active',now()) returning id", [person.rows[0].id]);
  const token = crypto.randomBytes(32).toString("base64url");
  await pool.query("insert into auth_sessions(user_account_id,token_hash,expires_at) values($1,$2,now()+interval '1 day')", [account.rows[0].id, tokenHash(token)]);
  return { account: account.rows[0].id as string, token };
}

async function seedPhone(userAccountId: string, label: string, expiresIn: string, pushToken: string | null = null) {
  const device = await pool.query("insert into app_devices(user_account_id,platform,label,apns_token,apns_environment,alerts_enabled) values($1,'ios',$2,$3,case when $3::text is null then null else 'production' end,$3::text is not null) returning id", [userAccountId, label, pushToken]);
  await pool.query("insert into auth_sessions(user_account_id,token_hash,expires_at,client_kind,device_id) values($1,$2,now()+$3::interval,'ios',$4)", [userAccountId, crypto.randomUUID(), expiresIn, device.rows[0].id]);
}

async function openSecurityPage(page: Page, context: BrowserContext, token: string) {
  await context.addCookies([{ name: "bw_session", value: token, url: baseURL }]);
  await page.goto("/app/settings/security");
  // The privacy banner would otherwise sit over the page.
  await page.getByRole("button", { name: "Reject Optional" }).click();
}

test.afterAll(async () => {
  if (createdPeople.length) await pool.query("delete from people where id=any($1::uuid[])", [createdPeople]);
  if (createdHouseholds.length) await pool.query("delete from households where id=any($1::uuid[])", [createdHouseholds]);
  await pool.end();
});

test("the Security page lists phones and removes one after a confirm step", async ({ page, context }) => {
  const person = await seedWebPerson(`Phones ${runId}`);
  await seedPhone(person.account, "Old Test iPhone", "-1 day");
  const pushToken = crypto.randomBytes(32).toString("hex");
  await seedPhone(person.account, "Lost Test iPhone", "1 day", pushToken);
  await openSecurityPage(page, context, person.token);

  await expect(page.getByRole("heading", { name: "Your Phones" })).toBeVisible();
  const list = page.getByRole("list", { name: "Your Phones" });
  const phones = list.getByRole("listitem");
  await expect(phones).toHaveCount(2);
  const lost = phones.filter({ hasText: "Lost Test iPhone" });
  await expect(lost).toContainText("Last used");
  await expect(lost.getByText("Signed Out", { exact: true })).toBeHidden();
  await expect(phones.filter({ hasText: "Old Test iPhone" }).getByText("Signed Out", { exact: true })).toBeVisible();
  await expect(lost.getByText("Alerts On", { exact: true })).toBeVisible();
  await expect(phones.filter({ hasText: "Old Test iPhone" }).getByText("Alerts Off", { exact: true })).toBeVisible();

  const remove = list.getByRole("button", { name: "Remove Lost Test iPhone" });
  expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  page.once("dialog", (dialog) => void dialog.dismiss());
  await remove.click();
  await expect(phones).toHaveCount(2);

  page.once("dialog", (dialog) => void dialog.accept());
  await remove.click();
  await expect(phones).toHaveCount(1);
  await expect(page.getByRole("status")).toContainText("Removed");
  expect((await pool.query("select 1 from app_devices where apns_token=$1", [pushToken])).rowCount).toBe(0);
});

test("the Security page says when no phones are signed in", async ({ page, context }) => {
  const person = await seedWebPerson(`No Phones ${runId}`);
  await openSecurityPage(page, context, person.token);
  await expect(page.getByText("No Phones Are Signed In")).toBeVisible();
});

test("the Security page says so when phones can't be loaded", async ({ page, context }) => {
  const person = await seedWebPerson(`Unreachable Phones ${runId}`);
  await page.route("**/api/auth/devices", (route) => route.abort());
  await openSecurityPage(page, context, person.token);
  await expect(page.getByText("Unable to load your phones.")).toBeVisible();
});

test("a phone that couldn't be removed can be tried again", async ({ page, context }) => {
  const person = await seedWebPerson(`Retry Phones ${runId}`);
  await seedPhone(person.account, "Lost Test iPhone", "1 day");
  await openSecurityPage(page, context, person.token);
  const remove = page.getByRole("button", { name: "Remove Lost Test iPhone" });
  page.on("dialog", (dialog) => void dialog.accept());

  // Only the first try fails. Loading the list still works.
  await page.route("**/api/auth/devices/*", (route) => route.abort(), { times: 1 });
  await remove.click();
  await expect(page.getByRole("status")).toContainText("Unable to remove the phone.");
  await expect(remove).toBeEnabled();
  await remove.click();
  await expect(page.getByText("No Phones Are Signed In")).toBeVisible();
});
