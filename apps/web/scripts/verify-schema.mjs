import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import pg from "pg";

const { Client } = pg;
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required for db:verify");

const useSsl = process.env.DATABASE_SSL === "true";
const client = new Client({
  connectionString: url,
  ssl: useSsl ? { rejectUnauthorized: false } : undefined,
});

const requiredTables = [
  "organizations",
  "organization_domains",
  "people",
  "households",
  "memberships",
  "events",
  "ride_requests",
  "ride_offers",
  "rides",
  "ride_request_assignments",
  "private_locations",
  "driver_profiles",
  "person_documents",
  "safety_alerts",
  "ride_pickup_handshakes",
  "ride_passes",
  "rider_badges",
  "organization_decommissions",
  "security_reports",
  "platform_health_heartbeats",
  "privacy_requests",
  "privacy_request_events",
  "organization_policy_acknowledgements",
  "microsoft_connections",
  "microsoft_calendars",
  "organization_calendar_settings",
  "calendar_event_conflicts",
  "managed_student_account_access",
  "application_errors",
  "ai_policy_events",
  "sms_opt_outs",
  "sms_consent_events",
  "background_jobs",
  "stripe_webhook_events",
  "organization_requests",
  "organization_invitations",
  "organization_setup_progress",
  "organization_messaging_limits",
  "organization_messaging_alerts",
  "organization_impact_settings",
  "feature_requests",
  "feature_request_votes",
  "webauthn_credentials",
  "webauthn_challenges",
  "auth_rate_limit_events",
  "organization_waitlist_settings",
  "ride_waitlist_entries",
  "organization_event_proposal_settings",
  "event_proposals",
  "household_delegates",
  "household_delegate_children",
  "household_delegate_invitations",
  "app_devices",
  "app_attest_keys",
  "app_attest_used_challenges",
];

await client.connect();
try {
  const migrationDir = path.resolve("database/migrations");
  const expectedMigrations = (await fs.readdir(migrationDir))
    .filter((filename) => filename.endsWith(".sql"))
    .sort();
  const applied = await client.query(
    "select filename from schema_migrations order by filename"
  );
  assert.deepEqual(
    applied.rows.map((row) => row.filename),
    expectedMigrations,
    "Applied migration list does not match the repository"
  );

  const postgis = await client.query(
    "select extversion from pg_extension where extname='postgis'"
  );
  assert.equal(postgis.rowCount, 1, "PostGIS extension is not installed");

  for (const table of requiredTables) {
    const result = await client.query("select to_regclass($1) as relation", [
      `public.${table}`,
    ]);
    assert.equal(
      result.rows[0]?.relation,
      table,
      `Required table public.${table} is missing`
    );
  }

  const privacyColumns = [
    ["organizations", "exact_location_retention_days"],
    ["person_documents", "deletion_requested_at"],
    ["person_documents", "delete_after"],
    ["person_documents", "storage_deleted_at"],
    ["person_documents", "storage_delete_error"],
    ["private_locations", "exact_data_delete_after"],
    ["private_locations", "exact_data_deleted_at"],
  ];
  for (const [table, column] of privacyColumns) {
    const result = await client.query(
      `select 1 from information_schema.columns
        where table_schema='public' and table_name=$1 and column_name=$2`,
      [table, column]
    );
    assert.equal(result.rowCount, 1, `Required privacy column ${table}.${column} is missing`);
  }

  const privacyTrigger = await client.query(
    `select 1 from pg_trigger
      where tgname='bandwagon_schedule_exact_location_deletion_trigger' and not tgisinternal`
  );
  assert.equal(privacyTrigger.rowCount, 1, "Exact-location retention trigger is missing");

  const supportAuditForeignKeys = await client.query(
    `select conname,confdeltype
       from pg_constraint
      where conname in (
        'platform_support_sessions_operator_user_account_id_fkey',
        'platform_support_sessions_target_user_account_id_fkey',
        'platform_support_session_events_operator_user_account_id_fkey'
      )`
  );
  assert.equal(supportAuditForeignKeys.rowCount, 3, "Support audit account foreign keys are missing");
  assert.ok(
    supportAuditForeignKeys.rows.every((row) => row.confdeltype === "n"),
    "Support audit account foreign keys must preserve history with ON DELETE SET NULL"
  );

  const boundaryIndexes = await client.query(
    `select indexname
       from pg_indexes
      where schemaname='public'
        and indexname in (
          'memberships_primary_org_person_unique_idx',
          'organization_domains_hostname_key'
        )`
  );
  assert.equal(
    boundaryIndexes.rowCount,
    2,
    "Required organization-boundary indexes are missing"
  );

  const authIndexes = await client.query(
    `select indexname from pg_indexes
      where schemaname='public'
        and indexname in ('auth_otp_request_ip_time_idx','auth_sessions_active_seen_idx')`
  );
  assert.equal(authIndexes.rowCount, 2, "Required authentication hardening indexes are missing");

  // Managed-student passkeys are tied to the guardian-authorized login email.
  const passkeyLoginEmail = await client.query(
    `select 1 from information_schema.columns
      where table_schema='public' and table_name='webauthn_credentials' and column_name='login_email_id'`
  );
  assert.equal(passkeyLoginEmail.rowCount, 1, "webauthn_credentials.login_email_id is missing");

  // Website and app sessions share auth_sessions and must stay apart.
  const sessionClientKind = await client.query(
    `select is_nullable,column_default from information_schema.columns
      where table_schema='public' and table_name='auth_sessions' and column_name='client_kind'`
  );
  assert.equal(sessionClientKind.rowCount, 1, "auth_sessions.client_kind is missing");
  assert.equal(sessionClientKind.rows[0].is_nullable, "NO", "auth_sessions.client_kind must not allow NULL");
  assert.equal(sessionClientKind.rows[0].column_default, "'web'::text", "auth_sessions.client_kind must default to web");
  const sessionDeviceCheck = await client.query(
    `select 1 from pg_constraint
      where conrelid='public.auth_sessions'::regclass and conname='auth_sessions_client_device_check' and convalidated`
  );
  assert.equal(sessionDeviceCheck.rowCount, 1, "auth_sessions_client_device_check is missing");

  // Codes from the website and the app are counted apart, and so are wrong ones.
  const otpColumns = await client.query(
    `select column_name,is_nullable,column_default from information_schema.columns
      where table_schema='public' and table_name='auth_otp_challenges' and column_name in ('channel','failed_attempts')
      order by column_name`
  );
  assert.deepEqual(
    otpColumns.rows,
    [
      { column_name: "channel", is_nullable: "NO", column_default: "'web'::text" },
      { column_name: "failed_attempts", is_nullable: "NO", column_default: "0" },
    ],
    "auth_otp_challenges.channel and failed_attempts must exist, default to web and 0, and not allow NULL"
  );
  const otpChannelCheck = await client.query(
    `select 1 from pg_constraint
      where conrelid='public.auth_otp_challenges'::regclass and conname='auth_otp_challenges_channel_check' and convalidated`
  );
  assert.equal(otpChannelCheck.rowCount, 1, "auth_otp_challenges_channel_check is missing");

  // A phone's push token is optional, held by one phone at a time, and off until it's registered.
  const pushColumns = await client.query(
    `select column_name,data_type,is_nullable,column_default from information_schema.columns
      where table_schema='public' and table_name='app_devices'
        and column_name in ('apns_token','apns_environment','apns_token_updated_at','alerts_enabled')
      order by column_name`
  );
  assert.deepEqual(
    pushColumns.rows,
    [
      { column_name: "alerts_enabled", data_type: "boolean", is_nullable: "NO", column_default: "false" },
      { column_name: "apns_environment", data_type: "text", is_nullable: "YES", column_default: null },
      { column_name: "apns_token", data_type: "text", is_nullable: "YES", column_default: null },
      { column_name: "apns_token_updated_at", data_type: "timestamp with time zone", is_nullable: "YES", column_default: null },
    ],
    "app_devices must have its push token columns, with alerts off by default"
  );
  const pushEnvironmentCheck = await client.query(
    `select 1 from pg_constraint
      where conrelid='public.app_devices'::regclass and conname='app_devices_apns_environment_check' and convalidated`
  );
  assert.equal(pushEnvironmentCheck.rowCount, 1, "app_devices_apns_environment_check is missing");
  const pushTokenIndex = await client.query(
    `select i.indisunique from pg_index i join pg_class c on c.oid=i.indexrelid
      where i.indrelid='public.app_devices'::regclass and c.relname='app_devices_apns_token_idx'`
  );
  assert.equal(pushTokenIndex.rows[0]?.indisunique, true, "The unique app_devices_apns_token_idx index is missing");

  // App Attest keys from anywhere but Apple's two environments are refused.
  const attestKeyChecks = await client.query(
    `select 1 from pg_constraint
      where conrelid='public.app_attest_keys'::regclass and conname='app_attest_keys_environment_check' and convalidated`
  );
  assert.equal(attestKeyChecks.rowCount, 1, "app_attest_keys_environment_check is missing");

  const organizationPolicyIndex = await client.query(
    `select 1 from pg_indexes
      where schemaname='public'
        and indexname='organization_policy_acknowledgements_org_time_idx'`
  );
  assert.equal(organizationPolicyIndex.rowCount, 1, "Organization policy acknowledgement index is missing");

  console.log(
    `Verified ${expectedMigrations.length} migrations, PostGIS, ${requiredTables.length} required tables, privacy retention controls, and tenant-boundary indexes.`
  );
} finally {
  await client.end();
}
