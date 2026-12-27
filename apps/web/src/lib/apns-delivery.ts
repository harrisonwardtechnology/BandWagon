import { sendApns, apnsMode, type ApnsAlert, type ApnsEnvironment, type ApnsOutcome, type ApnsTarget } from "@/lib/apns";
import { NOT_SENT_TO_IPHONES } from "@/lib/apns-copy";
import { forgetPushToken } from "@/lib/api-v1/push-token";
import { sessionIdleDays } from "@/lib/auth-policy";
import { getDb } from "@/lib/db";
import { recordApplicationError } from "@/lib/error-monitoring";
import type { NotificationRequest, NotificationUrgency } from "@/lib/notification-router";

// Which iPhones an alert goes to, and what's written down about each. A worker
// runs this too, so nothing here may need a request. Never log or report a
// push token or an alert's words. A phone is named by its device ID.

/** seenRecently: the app on it was used within RECENTLY_SEEN_DAYS. */
export type Iphone = ApnsTarget & { seenRecently: boolean };
/** acceptedRecentlySeen is the part of accepted that can stand in for a text or an email. */
export type IphoneCounts = { attempted: number; accepted: number; failed: number; acceptedRecentlySeen: number };
/** Only tests pass their own. */
export type SendAlert = (target: ApnsTarget, alert: ApnsAlert) => Promise<ApnsOutcome>;

/**
 * Apple goes on accepting alerts for a while after the app is deleted, and for a
 * phone where the person turned alerts off in iOS. So an accepted alert only stands in
 * for a text or an email when the app was used within this many days.
 */
const RECENTLY_SEEN_DAYS = 3;

function dbRequired() {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  return db;
}

/**
 * The person's iPhones that alerts can go to, newest first. Each is signed in by
 * the same rules as identityForSessionToken in auth.ts, because a phone that
 * couldn't open the app now mustn't get its alerts. A session ID narrows it to
 * the phone that session is on.
 */
export async function iphonesFor(personId: string, sessionId: string | null = null): Promise<Iphone[]> {
  const result = await dbRequired().query<{ device_id: string; token: string; environment: ApnsEnvironment; seen_recently: boolean }>(
    `select d.id as device_id,d.apns_token as token,d.apns_environment as environment,
            exists(select 1 from auth_sessions s
                    where s.device_id=d.id and s.user_account_id=ua.id and s.client_kind='ios'
                      and s.revoked_at is null and s.expires_at>now() and s.last_seen_at>now()-($4||' days')::interval) as seen_recently
       from app_devices d
       join user_accounts ua on ua.id=d.user_account_id and ua.status='active'
       join people p on p.id=ua.person_id and p.status='active'
      where ua.person_id=$1 and d.platform='ios' and d.revoked_at is null
        and d.alerts_enabled and d.apns_token is not null
        and exists(select 1 from auth_sessions s
                    where s.device_id=d.id and s.user_account_id=ua.id and s.client_kind='ios'
                      and s.revoked_at is null and s.expires_at>now() and s.last_seen_at>now()-($2||' days')::interval
                      and ($3::uuid is null or s.id=$3))
        and (
          p.person_type<>'minor'
          or not exists(select 1 from managed_student_account_access msa where msa.person_id=p.id)
          or exists(
            select 1 from managed_student_account_access msa
             where msa.person_id=p.id and msa.enabled=true
               and exists(select 1 from guardian_consents gc
                           where gc.minor_person_id=p.id and gc.consent_type='platform_minor_use' and gc.status='active')
          )
        )
      order by d.created_at desc,d.id limit 10`,
    [personId,String(sessionIdleDays(process.env.SESSION_IDLE_DAYS)),sessionId,String(RECENTLY_SEEN_DAYS)]
  );
  return result.rows.map((row) => ({ deviceId: row.device_id, token: row.token, environment: row.environment, seenRecently: row.seen_recently }));
}

/** The same statuses web push writes in push.ts. */
const statusOf = (outcome: ApnsOutcome) => outcome.ok ? "accepted" : outcome.reason === "gone" ? "revoked" : "failed";

async function logDelivery(deviceId: string, personId: string, alert: ApnsAlert, outcome: ApnsOutcome) {
  await dbRequired().query(
    `insert into notification_deliveries
      (person_id,organization_id,notification_type,channel,destination_ref,provider_message_id,status,estimated_cost_cents,metadata,urgency,correlation_id)
     values ($1,$2,$3,'push',$4,$5,$6,0,$7::jsonb,$8,$9)`,
    [
      personId,alert.organizationId,alert.type,deviceId,outcome.ok ? outcome.apnsId : null,statusOf(outcome),
      JSON.stringify({ provider: "apns", ...(outcome.ok ? {} : { reason: outcome.reason }) }),alert.urgency,alert.correlationId,
    ]
  );
}

/** Reports a failure of ours. The error itself could quote a token or a row, so only its code or kind is passed on. Not waited for. */
function reportFailure(error: unknown) {
  const code = error instanceof Error ? ("code" in error && typeof error.code === "string" ? error.code : error.name) : "unknown";
  void recordApplicationError(new Error(`Alerts to a person's iPhones hit a problem (${/^\w{1,40}$/.test(code) ? code : "unknown"}).`), { routePath: "apns-delivery" }).catch(() => {});
}

/**
 * Sends one alert to phones that iphonesFor picked, all at once so a slow one
 * doesn't hold up the rest. A token Apple calls dead is forgotten, and each phone
 * gets a row in the delivery log. Never throws. Whatever goes wrong here is
 * reported once, and an outcome is always Apple's answer, even if it couldn't be written down.
 */
export async function sendToIphones(phones: ApnsTarget[], personId: string, alert: ApnsAlert, send: SendAlert = sendApns): Promise<ApnsOutcome[]> {
  const failures: unknown[] = [];
  const outcomes = await Promise.all(phones.map(async (phone): Promise<ApnsOutcome> => {
    let outcome: ApnsOutcome = { ok: false, reason: "unreachable" };
    try {
      outcome = await send(phone, alert);
    } catch (error) {
      failures.push(error);
    }
    if (!outcome.ok && outcome.reason === "gone") {
      try {
        // Unless the phone registered a new token in the meantime.
        await forgetPushToken(dbRequired(), phone.deviceId, phone.token);
      } catch (error) {
        failures.push(error);
      }
    }
    await logDelivery(phone.deviceId, personId, alert, outcome).catch((error) => failures.push(error));
    return outcome;
  }));
  if (failures.length) reportFailure(failures[0]);
  return outcomes;
}

/** The router's iPhone path. With Apple push off, nobody named, a type that iPhones don't get or no phone to send to, it does nothing. Never throws. */
export async function deliverToIphones(
  request: NotificationRequest,
  policy: { urgency: NotificationUrgency },
  correlationId: string,
  { send }: { send?: SendAlert } = {}
): Promise<IphoneCounts> {
  if (!request.personId || NOT_SENT_TO_IPHONES.includes(request.notificationType) || apnsMode() === "off") {
    return { attempted: 0, accepted: 0, failed: 0, acceptedRecentlySeen: 0 };
  }
  try {
    const phones = await iphonesFor(request.personId);
    const alert = { type: request.notificationType, callerBody: request.body, organizationId: request.organizationId || null, urgency: policy.urgency, correlationId };
    const outcomes = await sendToIphones(phones, request.personId, alert, send);
    const accepted = outcomes.filter((outcome) => outcome.ok).length;
    const acceptedRecentlySeen = outcomes.filter((outcome, index) => outcome.ok && phones[index].seenRecently).length;
    return { attempted: outcomes.length, accepted, failed: outcomes.length - accepted, acceptedRecentlySeen };
  } catch (error) {
    reportFailure(error);
    return { attempted: 1, accepted: 0, failed: 1, acceptedRecentlySeen: 0 };
  }
}
