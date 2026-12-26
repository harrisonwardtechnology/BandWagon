import type { SessionIdentity } from "@/lib/auth";
import { parseUuid } from "@/lib/api-v1/policy";
import { sessionIdleDays } from "@/lib/auth-policy";
import { getDb } from "@/lib/db";

/** A phone signed in to the person's account. */
export type V1Device = {
  id: string;
  label: string;
  platform: "ios" | "android";
  appVersion: string | null;
  createdAt: string;
  lastSeenAt: string;
  /** True for the phone that's asking. */
  current: boolean;
  /** False when the phone has no working session left. It stays listed until it's removed. */
  signedIn: boolean;
  /** True when the phone is signed in, has alerts on and has a push token to send them to. The token itself is never in an answer. */
  alertsOn: boolean;
};

function dbRequired() {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  return db;
}

/** The account's phones that haven't been removed, newest first. */
export async function listDevices(identity: SessionIdentity): Promise<V1Device[]> {
  // Sessions record when they were last seen. A phone with none left shows its own dates.
  const result = await dbRequired().query(
    `select d.id,d.label,d.platform,d.app_version,d.created_at,
            coalesce(max(s.last_seen_at),d.last_seen_at,d.created_at) as last_seen_at,
            coalesce(bool_or(s.id::text=$2),false) as current,
            coalesce(bool_or(s.revoked_at is null and s.expires_at>now() and s.last_seen_at>now()-($3||' days')::interval),false) as signed_in,
            (d.alerts_enabled and d.apns_token is not null) as alerts_on
       from app_devices d
       left join auth_sessions s on s.device_id=d.id and s.user_account_id=d.user_account_id
      where d.user_account_id=$1 and d.revoked_at is null
      group by d.id
      order by d.created_at desc,d.id`,
    // A Support Mode session ID isn't a UUID, so IDs are compared as text.
    [identity.userAccountId,identity.sessionId,String(sessionIdleDays(process.env.SESSION_IDLE_DAYS))]
  );
  return result.rows.map((row) => ({
    id: row.id,
    label: row.label,
    platform: row.platform,
    appVersion: row.app_version,
    createdAt: row.created_at.toISOString(),
    lastSeenAt: row.last_seen_at.toISOString(),
    current: row.current,
    signedIn: row.signed_in,
    alertsOn: row.signed_in && row.alerts_on,
  }));
}

/**
 * Remove a phone: the device, its push token, every session on it and the audit
 * row, all or nothing. False when the id isn't one of this account's phones.
 */
export async function revokeDevice(identity: SessionIdentity, deviceId: string): Promise<boolean> {
  const id = parseUuid(deviceId);
  if (!id) return false;
  const client = await dbRequired().connect();
  try {
    await client.query("BEGIN");
    // Sessions first, then the device: the order app sign-out takes them in, so the two can't deadlock.
    await client.query(`select 1 from auth_sessions where device_id=$1 and user_account_id=$2 order by id for update`, [id,identity.userAccountId]);
    const removed = await client.query(
      `update app_devices set revoked_at=now(),apns_token=null,apns_environment=null,apns_token_updated_at=null,alerts_enabled=false
        where id=$1 and user_account_id=$2 and revoked_at is null`,
      [id,identity.userAccountId]
    );
    if (removed.rowCount) {
      await client.query(
        `update auth_sessions set revoked_at=now() where device_id=$1 and user_account_id=$2 and revoked_at is null`,
        [id,identity.userAccountId]
      );
      // The same row recordAccountAudit writes, inside this transaction.
      await client.query(
        `insert into audit_events (actor_person_id,action,target_type,target_id) values ($1,'app_device_removed','app_device',$2)`,
        [identity.personId,id]
      );
    }
    await client.query("COMMIT");
    return Boolean(removed.rowCount);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
