import { getDb } from "@/lib/db";
import type { SessionIdentity } from "@/lib/auth";

function dbRequired(){const db=getDb();if(!db)throw new Error("Database is not configured");return db;}

const DEFAULTS={push_enabled:true,email_enabled:true,sms_enabled:true,sms_for_critical_only:true,reminder_push_enabled:true,reminder_email_enabled:false,reminder_sms_enabled:false};

export async function getNotificationPreferences(identity:SessionIdentity,organizationId?:string|null){
  const db=dbRequired();
  if(organizationId&&!identity.organizationIds.includes(organizationId))throw new Error("You are not a member of that organization");
  const pref=await db.query(`select push_enabled,email_enabled,sms_enabled,sms_for_critical_only,reminder_push_enabled,reminder_email_enabled,reminder_sms_enabled,updated_at from notification_preferences where person_id=$1 and organization_id is not distinct from $2 limit 1`,[identity.personId,organizationId||null]);
  const deliveries=await db.query(`select channel,status,count(*)::int as count,coalesce(sum(estimated_cost_cents),0)::numeric as estimated_cost_cents from notification_deliveries where person_id=$1 and created_at>=now()-interval '30 days' group by channel,status order by channel,status`,[identity.personId]);
  const recent=await db.query(`select notification_type,channel,status,estimated_cost_cents,created_at,delivered_at,failed_at from notification_deliveries where person_id=$1 order by created_at desc limit 20`,[identity.personId]);
  return {preferences:{...DEFAULTS,...(pref.rows[0]||{})},deliverySummary:deliveries.rows,recentDeliveries:recent.rows};
}

export async function updateNotificationPreferences(identity:SessionIdentity,input:{organizationId?:string|null;pushEnabled?:boolean;emailEnabled?:boolean;smsEnabled?:boolean;smsForCriticalOnly?:boolean;reminderPushEnabled?:boolean;reminderEmailEnabled?:boolean;reminderSmsEnabled?:boolean}){
  const db=dbRequired();const org=input.organizationId||null;if(org&&!identity.organizationIds.includes(org))throw new Error("You are not a member of that organization");
  // One statement, so two changes at the same moment are both kept: a switch that wasn't named is never written
  // over a stored one. A first write takes the defaults above for the rest.
  const changes=[input.pushEnabled??null,input.emailEnabled??null,input.smsEnabled??null,input.smsForCriticalOnly??null,input.reminderPushEnabled??null,input.reminderEmailEnabled??null,input.reminderSmsEnabled??null];
  if(org)await db.query(`insert into notification_preferences(person_id,organization_id,push_enabled,email_enabled,sms_enabled,sms_for_critical_only,reminder_push_enabled,reminder_email_enabled,reminder_sms_enabled) values($1,$2,coalesce($3::boolean,true),coalesce($4::boolean,true),coalesce($5::boolean,true),coalesce($6::boolean,true),coalesce($7::boolean,true),coalesce($8::boolean,false),coalesce($9::boolean,false)) on conflict(person_id,organization_id) do update set push_enabled=coalesce($3::boolean,notification_preferences.push_enabled),email_enabled=coalesce($4::boolean,notification_preferences.email_enabled),sms_enabled=coalesce($5::boolean,notification_preferences.sms_enabled),sms_for_critical_only=coalesce($6::boolean,notification_preferences.sms_for_critical_only),reminder_push_enabled=coalesce($7::boolean,notification_preferences.reminder_push_enabled),reminder_email_enabled=coalesce($8::boolean,notification_preferences.reminder_email_enabled),reminder_sms_enabled=coalesce($9::boolean,notification_preferences.reminder_sms_enabled),updated_at=now()`,[identity.personId,org,...changes]);
  else await db.query(`insert into notification_preferences(person_id,organization_id,push_enabled,email_enabled,sms_enabled,sms_for_critical_only,reminder_push_enabled,reminder_email_enabled,reminder_sms_enabled) values($1,null,coalesce($2::boolean,true),coalesce($3::boolean,true),coalesce($4::boolean,true),coalesce($5::boolean,true),coalesce($6::boolean,true),coalesce($7::boolean,false),coalesce($8::boolean,false)) on conflict(person_id) where organization_id is null do update set push_enabled=coalesce($2::boolean,notification_preferences.push_enabled),email_enabled=coalesce($3::boolean,notification_preferences.email_enabled),sms_enabled=coalesce($4::boolean,notification_preferences.sms_enabled),sms_for_critical_only=coalesce($5::boolean,notification_preferences.sms_for_critical_only),reminder_push_enabled=coalesce($6::boolean,notification_preferences.reminder_push_enabled),reminder_email_enabled=coalesce($7::boolean,notification_preferences.reminder_email_enabled),reminder_sms_enabled=coalesce($8::boolean,notification_preferences.reminder_sms_enabled),updated_at=now()`,[identity.personId,...changes]);
  return getNotificationPreferences(identity,org);
}
