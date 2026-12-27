import crypto from "node:crypto";
import { getDb } from "@/lib/db";
import { getVerifiedPhone } from "@/lib/accounts";
import { sendPushToSubscription,type PushPayload } from "@/lib/push";
import { deliverToIphones } from "@/lib/apns-delivery";
import { sendTwilioNotification } from "@/lib/twilio-send";
import { sendEmailNotification } from "@/lib/email-send";
import { ORG_TEXTING_LIMIT_ERROR } from "@/lib/org-messaging-cap-policy";

export type NotificationUrgency="routine"|"important"|"critical";
export type NotificationType=
  |"new_ride_available"|"driver_offer"|"ride_matched"|"reminder_24h"|"reminder_1h"|"driver_arriving"
  |"last_minute_cancellation"|"pickup_changed"|"safety_alert"|"credential_expiring"|"organization_removed"|"organization_decommission_confirmation"|"otp"|"platform_test"|"waitlist_offer"|"waitlist_update"|"event_proposal_submitted"|"event_proposal_decision"|"household_delegate_activity"|"household_delegate_invitation"|string;

export type NotificationRequest={notificationType:NotificationType;title:string;body:string;url?:string;personId?:string|null;organizationId?:string|null;phone?:string|null;email?:string|null;correlationId?:string|null;forceUrgency?:NotificationUrgency;};
type Policy={urgency:NotificationUrgency;push:boolean;emailFallback:boolean;emailAlways?:boolean;smsFallback:boolean;smsImmediate:boolean;smsOnly?:boolean;};

const POLICIES:Record<string,Policy>={
  new_ride_available:{urgency:"routine",push:true,emailFallback:true,smsFallback:false,smsImmediate:false},
  driver_offer:{urgency:"routine",push:true,emailFallback:true,smsFallback:false,smsImmediate:false},
  ride_matched:{urgency:"important",push:true,emailFallback:true,smsFallback:true,smsImmediate:false},
  reminder_24h:{urgency:"routine",push:true,emailFallback:true,smsFallback:false,smsImmediate:false},
  reminder_1h:{urgency:"important",push:true,emailFallback:false,smsFallback:true,smsImmediate:false},
  driver_arriving:{urgency:"critical",push:true,emailFallback:false,smsFallback:false,smsImmediate:true},
  // The driver scanned a rider's pass or badge. Push, then email. A text only as a fallback.
  rider_checked_in:{urgency:"important",push:true,emailFallback:true,smsFallback:true,smsImmediate:false},
  last_minute_cancellation:{urgency:"critical",push:true,emailFallback:true,smsFallback:false,smsImmediate:true},
  pickup_changed:{urgency:"critical",push:true,emailFallback:false,smsFallback:false,smsImmediate:true},
  safety_alert:{urgency:"critical",push:true,emailFallback:true,smsFallback:false,smsImmediate:true},
  credential_expiring:{urgency:"important",push:true,emailFallback:true,smsFallback:false,smsImmediate:false},
  organization_removed:{urgency:"important",push:true,emailFallback:true,emailAlways:true,smsFallback:false,smsImmediate:false},
  organization_decommission_confirmation:{urgency:"critical",push:true,emailFallback:true,emailAlways:true,smsFallback:false,smsImmediate:true},
  otp:{urgency:"critical",push:false,emailFallback:false,smsFallback:false,smsImmediate:true,smsOnly:true},
  waitlist_offer:{urgency:"important",push:true,emailFallback:true,smsFallback:true,smsImmediate:false},
  waitlist_update:{urgency:"routine",push:true,emailFallback:true,smsFallback:false,smsImmediate:false},
  platform_test:{urgency:"important",push:true,emailFallback:false,smsFallback:true,smsImmediate:false},
  event_proposal_submitted:{urgency:"routine",push:true,emailFallback:true,smsFallback:false,smsImmediate:false},
  event_proposal_decision:{urgency:"routine",push:true,emailFallback:true,smsFallback:false,smsImmediate:false},
  // Trusted adult (household delegate) notices. A guardian hears when a trusted adult acts for
  // their child, and a trusted adult hears when their access changes. Push, then email. Never texted.
  household_delegate_activity:{urgency:"important",push:true,emailFallback:true,smsFallback:false,smsImmediate:false},
  // Invitations go to an email address that may not have an account yet. Email only. Never texted,
  // because BandWagon does not text a number that has not agreed to texts.
  household_delegate_invitation:{urgency:"important",push:false,emailFallback:true,emailAlways:true,smsFallback:false,smsImmediate:false},
};
const DEFAULT_POLICY:Policy={urgency:"routine",push:true,emailFallback:true,smsFallback:false,smsImmediate:false};
function policyFor(type:string,forced?:NotificationUrgency):Policy{const base=POLICIES[type]||DEFAULT_POLICY;return forced?{...base,urgency:forced}:base;}

async function recipientContext(request:NotificationRequest){
  const db=getDb();if(!db)throw new Error("Database is not configured");
  const preferences={push_enabled:true,email_enabled:true,sms_enabled:true,sms_for_critical_only:true,reminder_push_enabled:true,reminder_email_enabled:false,reminder_sms_enabled:false};
  if(request.personId){const pref=await db.query(`select push_enabled,email_enabled,sms_enabled,sms_for_critical_only,reminder_push_enabled,reminder_email_enabled,reminder_sms_enabled from notification_preferences where person_id=$1 and organization_id is not distinct from $2 limit 1`,[request.personId,request.organizationId||null]);if(pref.rows[0])Object.assign(preferences,pref.rows[0]);}
  let email=request.email||null;if(!email&&request.personId){const result=await db.query(`select normalized_email from emails where person_id=$1 and verified_at is not null order by verified_at desc limit 1`,[request.personId]);email=result.rows[0]?.normalized_email||null;}
  let phone=request.phone||null;if(!phone&&request.personId)phone=await getVerifiedPhone(request.personId);
  const params:unknown[]=[];let where="where status='active'";
  if(request.personId){params.push(request.personId);where+=` and person_id=$${params.length}`;}else if(request.organizationId){params.push(request.organizationId);where+=` and organization_id=$${params.length}`;}
  else where+=" and false";
  const subscriptions=await db.query(`select endpoint,p256dh,auth,person_id,organization_id from push_subscriptions ${where} order by last_seen_at desc limit 20`,params);
  return {preferences,email,phone,subscriptions:subscriptions.rows};
}
function shouldUseReminderPreference(type:string){return type==="reminder_24h"||type==="reminder_1h";}

/**
 * Whether the push in a router result can be taken to have reached the person. push.accepted alone
 * can't say, because it includes iPhones whose app hasn't been used for days (apns-delivery.ts).
 */
export function pushArrived(push:{accepted:number;iphones:{accepted:number;acceptedRecentlySeen:number}}|undefined){return Boolean(push)&&push!.accepted-push!.iphones.accepted+push!.iphones.acceptedRecentlySeen>0;}

export async function routeNotification(request:NotificationRequest){
  const policy=policyFor(request.notificationType,request.forceUrgency);const correlationId=request.correlationId||crypto.randomUUID();const context=await recipientContext(request);const prefs=context.preferences;const reminder=shouldUseReminderPreference(request.notificationType);
  const pushAllowed=policy.push&&prefs.push_enabled&&(!reminder||prefs.reminder_push_enabled);const emailAllowed=prefs.email_enabled&&(!reminder||prefs.reminder_email_enabled);
  const smsAllowed=prefs.sms_enabled&&(!prefs.sms_for_critical_only||policy.urgency==="critical")&&(!reminder||prefs.reminder_sms_enabled||policy.urgency==="critical");
  const result:any={correlationId,notificationType:request.notificationType,urgency:policy.urgency,plan:{pushAllowed,emailAllowed,smsAllowed,smsImmediate:policy.smsImmediate,smsFallback:policy.smsFallback,emailAlways:Boolean(policy.emailAlways)},push:{attempted:0,accepted:0,failed:0,iphones:{attempted:0,accepted:0,failed:0,acceptedRecentlySeen:0}},email:{attempted:false,accepted:false,skipped:false},messaging:{attempted:false,accepted:false}};
  const pushPayload:PushPayload={title:request.title,body:request.body,url:request.url||"/",tag:`bandwagon-${request.notificationType}`,icon:"/icons/icon-192.png",badge:"/icons/icon-192.png",data:{correlationId,notificationType:request.notificationType}};
  if(pushAllowed&&!policy.smsOnly){for(const subscription of context.subscriptions){result.push.attempted++;const outcome=await sendPushToSubscription(subscription,pushPayload,{notificationType:request.notificationType,urgency:policy.urgency,correlationId});if(outcome.ok)result.push.accepted++;else result.push.failed++;}}
  // The person's iPhones, straight through Apple. Either kind of push arriving counts as push available,
  // but an iPhone only counts when its app was used in the last few days (apns-delivery.ts).
  // An immediate text doesn't wait for Apple. Everything that depends on whether a push arrived does.
  const sendingToIphones=pushAllowed&&!policy.smsOnly?deliverToIphones(request,policy,correlationId):null;
  const countIphones=async()=>{if(!sendingToIphones)return;const iphones=await sendingToIphones;result.push.iphones=iphones;result.push.attempted+=iphones.attempted;result.push.accepted+=iphones.accepted;result.push.failed+=iphones.failed;};
  if(!policy.smsImmediate)await countIphones();
  const sendSmsNow=policy.smsImmediate||(policy.smsFallback&&!pushArrived(result.push));
  // Text bodies get the "BandWagon: " brand prefix inside sendTwilioNotification (enforceMobileMessageIntent). Push and email use request.body as written.
  if(sendSmsNow&&smsAllowed&&context.phone){result.messaging.attempted=true;try{const outcome=await sendTwilioNotification({to:context.phone,body:request.body,mode:"auto",personId:request.personId,organizationId:request.organizationId,notificationType:request.notificationType,urgency:policy.urgency,correlationId});result.messaging.accepted=outcome.ok;result.messaging.sid=outcome.sid;if(outcome.skipped)result.messaging.skipped=outcome.reason;result.messaging.estimatedCostCents=outcome.estimatedCostCents;}catch(error){result.messaging.error=error instanceof Error?error.message:"Messaging failed";}}
  else if(sendSmsNow&&!context.phone)result.messaging.skipped="No verified phone available";else if(sendSmsNow&&!smsAllowed)result.messaging.skipped="SMS/RCS disabled by notification preferences";
  if(policy.smsImmediate)await countIphones();
  const pushAvailable=pushArrived(result.push);
  // When the organization's monthly texting limit paused this text, email is
  // used as a fallback (if the person allows email) so nobody is silently missed.
  const smsPausedByOrgLimit=result.messaging.error===ORG_TEXTING_LIMIT_ERROR;if(smsPausedByOrgLimit)result.messaging.pausedByOrganizationLimit=true;
  const shouldEmail=emailAllowed&&Boolean(context.email)&&((policy.emailFallback&&(policy.emailAlways||!pushAvailable||policy.urgency==="critical"))||(smsPausedByOrgLimit&&!pushAvailable));
  if(shouldEmail&&context.email){result.email.attempted=true;const emailOutcome=await sendEmailNotification({to:context.email,subject:request.title,body:request.body,personId:request.personId,organizationId:request.organizationId,notificationType:request.notificationType,urgency:policy.urgency,correlationId});result.email.accepted=Boolean(emailOutcome.ok);result.email.skipped=Boolean(emailOutcome.skipped);if(!emailOutcome.ok)result.email.reason=emailOutcome.reason;}
  return result;
}
export function notificationPolicySummary(){return Object.entries(POLICIES).map(([type,policy])=>({type,...policy}));}
