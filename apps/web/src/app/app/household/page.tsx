"use client";

import { useEffect,useState } from "react";
import { AppNav,appCardStyle,appPageStyle } from "@/components/app-nav";
import TrustedAdults from "./trusted-adults";

type Row=Record<string,any>;

export default function HouseholdPage(){
  const [data,setData]=useState<Row|null>(null);
  const [message,setMessage]=useState("");
  const [working,setWorking]=useState(false);
  const [studentName,setStudentName]=useState("");
  const [birthYear,setBirthYear]=useState("");
  const [joinCode,setJoinCode]=useState("");
  const [studentEmails,setStudentEmails]=useState<Record<string,string>>({});
  function rememberStudentEmails(context:Row){setStudentEmails(Object.fromEntries((context?.members||[]).filter((m:Row)=>m.person_type==='minor').map((m:Row)=>[m.id,m.student_login_email||""])));}
  async function load(){
    const r=await fetch("/api/onboarding"); const d=await r.json().catch(()=>({}));
    if(r.status===401){location.href="/login";return;}
    if(!r.ok){setMessage(d.error||"Unable to load household");return;}
    setData(d);rememberStudentEmails(d.context);
  }
  async function act(body:Row){
    setWorking(true);setMessage("");
    const r=await fetch("/api/onboarding",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
    const d=await r.json().catch(()=>({}));setWorking(false);
    if(!r.ok){setMessage(d.error||"Unable to save");return;}
    setData({ok:true,identity:data?.identity,context:d.context});rememberStudentEmails(d.context);setMessage("Saved.");
  }
  async function updateStudent(member:Row,patch:Row){
    const next={
      studentApprovalRequired:Boolean(member.student_approval_required),
      requireVerifiedPickup:Boolean(member.require_verified_pickup),
      guardianConsentGranted:member.guardian_consent_status==="active",
      ...patch,
    };
    if(next.guardianConsentGranted===false&&member.guardian_consent_status==="active"&&!window.confirm(`Revoke your guardian consent for ${member.preferred_name||member.display_name}? Ride coordination will be unavailable unless another guardian has active consent.`))return;
    await act({action:"update_student_settings",studentPersonId:member.id,...next});
  }
  useEffect(()=>{void load();},[]);
  const input={width:"100%",padding:10,border:"1px solid var(--line-strong)",borderRadius:9,margin:"6px 0 12px",boxSizing:"border-box" as const};
  const button={padding:"10px 14px",border:0,borderRadius:9,background:"var(--btn-solid)",color:"var(--on-btn-solid)",fontWeight:800,cursor:"pointer"} as const;
  const context=data?.context;
  return <main style={appPageStyle}><AppNav active="Household"/>{!context?<div style={appCardStyle}>Loading household…</div>:<>
    <section style={{...appCardStyle,marginBottom:18}}><h1 style={{marginTop:0}}>{context.household?.name||"Your Household"}</h1><p style={{color:"var(--text-muted)"}}>Manage the riders and guardians connected to your account.</p>{context.members.map((m:Row)=><div key={m.id} style={{padding:"13px 0",borderBottom:"1px solid var(--line-soft)"}}><div><b>{m.preferred_name||m.display_name}</b> <span style={{color:"var(--text-muted)"}}>· {m.household_role}</span>{m.person_type==='minor'&&<span style={{marginLeft:8,fontSize:12,background:m.guardian_consent_status==="active"?"var(--bg-success-2)":"var(--bg-danger)",color:m.guardian_consent_status==="active"?"var(--text-success)":"var(--text-danger-strong)",padding:"3px 7px",borderRadius:999}}>Guardian Consent {m.guardian_consent_status==="active"?"Active":"Needed"}</span>}</div>{m.person_type==='minor'&&context.household?.can_manage_household&&<div style={{display:"grid",gap:8,marginTop:10,padding:12,borderRadius:10,background:"var(--surface-2)"}}><label style={{display:"flex",gap:9,alignItems:"start"}}><input type="checkbox" checked={m.guardian_consent_status==="active"} disabled={working} onChange={e=>void updateStudent(m,{guardianConsentGranted:e.target.checked})}/><span><b>Guardian Consent</b><br/><small style={{color:"var(--text-muted)"}}>I consent to this minor using BandWagon under my management.</small></span></label><label style={{display:"flex",gap:9,alignItems:"start"}}><input type="checkbox" checked={Boolean(m.student_approval_required)} disabled={working} onChange={e=>void updateStudent(m,{studentApprovalRequired:e.target.checked})}/><span><b>Approve Every Ride Request</b><br/><small style={{color:"var(--text-muted)"}}>Require an authorized guardian before this student&apos;s request opens for offers.</small></span></label><label style={{display:"flex",gap:9,alignItems:"start"}}><input type="checkbox" checked={Boolean(m.require_verified_pickup)} disabled={working} onChange={e=>void updateStudent(m,{requireVerifiedPickup:e.target.checked})}/><span><b>Require Verified Pickup</b><br/><small style={{color:"var(--text-muted)"}}>Driver and rider must complete the one-time pickup handshake.</small></span></label><div style={{marginTop:6,paddingTop:12,borderTop:"1px solid var(--line)"}}><b>Rider Badge</b><p style={{fontSize:12,color:"var(--text-muted)",margin:"4px 0 8px"}}>No phone? Print a badge for a backpack. The driver scans it at pickup.</p><a href={`/app/household/badge?personId=${m.id}`} style={{display:"inline-flex",alignItems:"center",minHeight:44,padding:"0 14px",border:"1px solid var(--line-strong)",borderRadius:9,background:"var(--surface)",color:"var(--text)",fontWeight:800,textDecoration:"none"}}>Open Badge</a></div><div style={{marginTop:6,paddingTop:12,borderTop:"1px solid var(--line)"}}><b>Student Sign-In</b><p style={{fontSize:12,color:"var(--text-muted)",margin:"4px 0 8px"}}>Authorize one email. The student claims this existing profile with an emailed code - no duplicate account.</p><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><input type="email" aria-label={`Sign-in email for ${m.preferred_name||m.display_name}`} value={studentEmails[m.id]||""} onChange={e=>setStudentEmails(v=>({...v,[m.id]:e.target.value}))} placeholder="student@example.com" style={{...input,flex:"1 1 240px",margin:0}}/><button disabled={working||!(studentEmails[m.id]||"").trim()||m.guardian_consent_status!=="active"} style={{...button,opacity:working||m.guardian_consent_status!=="active"?.6:1}} onClick={()=>act({action:"set_student_account_access",studentPersonId:m.id,email:studentEmails[m.id],enabled:!m.student_account_enabled})}>{m.student_account_enabled?"Disable Sign-In":"Enable Sign-In"}</button></div><small style={{display:"block",marginTop:7,color:m.student_account_enabled?"var(--text-success)":"var(--text-muted)"}}>{m.student_account_enabled?(m.student_account_claimed?`Active account${m.student_login_verified?" · email verified":" · verification pending"}`:"Invitation ready - use Sign in with this email"):"Sign-in is disabled"}</small></div></div>}</div>)}</section>
    {context.household?.can_manage_household&&<section style={{...appCardStyle,marginBottom:18}}><h2 style={{marginTop:0}}>Add A Student</h2><label>Student Name</label><input value={studentName} onChange={e=>setStudentName(e.target.value)} style={input}/><label>Birth Year <span style={{color:"var(--text-muted)"}}>(Optional)</span></label><input inputMode="numeric" value={birthYear} onChange={e=>setBirthYear(e.target.value.replace(/\D/g,""))} style={input}/><button disabled={working||!studentName.trim()} style={{...button,opacity:working ? .6 : 1}} onClick={async()=>{await act({action:"add_student",displayName:studentName,birthYear:birthYear||null,studentApprovalRequired:true});setStudentName("");setBirthYear("");}}>Add Student</button></section>}
    <section style={{...appCardStyle,marginBottom:18}}><h2 style={{marginTop:0}}>Join An Organization</h2><p style={{color:"var(--text-muted)"}}>Enter the join code provided by your organization.</p><input value={joinCode} onChange={e=>setJoinCode(e.target.value.toUpperCase())} placeholder="JOIN CODE" style={{...input,fontSize:20,letterSpacing:2,textTransform:"uppercase"}}/><button disabled={working||!joinCode.trim()} style={{...button,opacity:working ? .6 : 1}} onClick={async()=>{await act({action:"join_organization",code:joinCode});setJoinCode("");}}>Join Organization</button></section>
    <section style={appCardStyle}><h2 style={{marginTop:0}}>Memberships</h2>{context.organizations.length?context.organizations.map((o:Row)=><div key={o.id} style={{padding:"11px 0",borderBottom:"1px solid var(--line-soft)"}}><b>{o.name}</b> <span style={{color:"var(--text-muted)"}}>· {o.role}</span>{context.members.filter((m:Row)=>m.person_type==='minor').map((m:Row)=><button key={m.id} disabled={working} onClick={()=>act({action:"add_student_to_organization",studentPersonId:m.id,organizationId:o.id})} style={{marginLeft:10,padding:"5px 8px",border:"1px solid var(--line-strong)",borderRadius:8,background:"var(--surface)",cursor:"pointer"}}>Add {m.preferred_name||m.display_name}</button>)}</div>):<p>No organization memberships yet.</p>}</section>
    <div style={{marginTop:18}}><TrustedAdults/></div>
  </>}{message&&<div style={{position:"fixed",bottom:20,right:20,maxWidth:360,padding:14,background:"var(--panel-solid)",color:"white",borderRadius:12}}>{message}</div>}</main>;
}
