import type { PoolClient } from "pg";
import { listDevices, type V1Device } from "@/lib/api-v1/devices";
import { V1Problem } from "@/lib/api-v1/policy";
import type { SessionIdentity } from "@/lib/auth";
import { getDb } from "@/lib/db";

// A phone's Apple push token. Never put one in an answer, an error, a log, a
// report or an audit row. A phone is named by its device ID.

export type PushToken = { token: string; environment: "production" | "sandbox" };

const notAnIphone = () => new V1Problem("bad_request", "Alerts on This Kind of Phone Are Not Ready Yet");
const signedOut = () => new V1Problem("not_signed_in", "Sign in to keep going.");

/**
 * Runs a change to the phone that's asking, then answers with that phone. Its
 * session stays locked until the change is saved, so a sign-out or removal at the
 * same moment either comes first and refuses it, or comes after and clears it.
 */
async function changeCurrentDevice(identity: SessionIdentity, change: (client: PoolClient, deviceId: string) => Promise<unknown>): Promise<V1Device> {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    // The session first, then devices: the same order as sign-out and removal.
    const session = await client.query(
      `select s.device_id,d.platform from auth_sessions s join app_devices d on d.id=s.device_id
        where s.id=$1 and s.user_account_id=$2 and s.revoked_at is null for update of s`,
      [identity.sessionId,identity.userAccountId]
    );
    if (!session.rowCount) throw signedOut();
    // The token is Apple's, so only an iPhone has one.
    if (session.rows[0].platform !== "ios") throw notAnIphone();
    await change(client, session.rows[0].device_id);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  const device = (await listDevices(identity)).find((one) => one.current);
  if (!device) throw signedOut();
  return device;
}

/** Turns alerts on for the phone that's asking. Any other phone that held this token loses it and its alerts. */
export async function setPushToken(identity: SessionIdentity, { token, environment }: PushToken): Promise<V1Device> {
  return changeCurrentDevice(identity, async (client, deviceId) => {
    // One at a time for each token, so two phones sending the same one can't both keep it.
    await client.query("select pg_advisory_xact_lock(hashtext($1))", [`bandwagon:apns-token:${token}`]);
    // Both rows in one order, so two phones swapping tokens can't deadlock.
    await client.query(`select 1 from app_devices where id=$1 or apns_token=$2 order by id for update`, [deviceId,token]);
    await client.query(
      `update app_devices set apns_token=null,apns_environment=null,apns_token_updated_at=null,alerts_enabled=false
        where apns_token=$1 and id<>$2`,
      [token,deviceId]
    );
    await client.query(
      `update app_devices set apns_token=$2,apns_environment=$3,apns_token_updated_at=now(),alerts_enabled=true
        where id=$1 and revoked_at is null`,
      [deviceId,token,environment]
    );
  });
}

/** Turns a phone's alerts off and forgets its token. Given a token, it does that only while the phone still has that one. */
export async function forgetPushToken(client: Pick<PoolClient, "query">, deviceId: string, onlyToken: string | null = null) {
  await client.query(
    `update app_devices set apns_token=null,apns_environment=null,apns_token_updated_at=null,alerts_enabled=false
      where id=$1 and ($2::text is null or apns_token=$2)`,
    [deviceId,onlyToken]
  );
}

/** Turns alerts off for the phone that's asking and forgets its token. */
export async function clearPushToken(identity: SessionIdentity): Promise<V1Device> {
  return changeCurrentDevice(identity, (client, deviceId) => forgetPushToken(client, deviceId));
}

/** Forgets the token of every phone a person has. For code that has just ended all of their sessions, in the same transaction. */
export async function clearPushTokensOf(client: Pick<PoolClient, "query">, personId: string) {
  // Locked in ID order, the same as registering and the upkeep job, so none of them can deadlock.
  await client.query(
    `select 1 from app_devices where user_account_id in(select id from user_accounts where person_id=$1) and apns_token is not null order by id for update`,
    [personId]
  );
  await client.query(
    `update app_devices set apns_token=null,apns_environment=null,apns_token_updated_at=null,alerts_enabled=false
      where user_account_id in(select id from user_accounts where person_id=$1) and apns_token is not null`,
    [personId]
  );
}
