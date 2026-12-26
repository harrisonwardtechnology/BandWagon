"use client";

import { useEffect, useState } from "react";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { AppNav, appCardStyle, appPageStyle } from "@/components/app-nav";
import { PASSKEY_EXPLAINER, PASSKEY_NICKNAME_MAX } from "@/lib/passkey-policy";

type Passkey = {
  id: string;
  nickname: string;
  rpId: string;
  synced: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  worksHere: boolean;
};

type Status = {
  enabled: boolean;
  rpId: string | null;
  recentSignIn: boolean;
  supportMode: boolean;
  passkeys: Passkey[];
};

type Phone = {
  id: string;
  label: string;
  lastSeenAt: string;
  signedIn: boolean;
  alertsOn: boolean;
};

type Phones = { devices: Phone[]; readOnly: boolean };

const tab = { padding: "9px 12px", borderRadius: 9, background: "var(--surface-3)", color: "var(--text-2)", textDecoration: "none", fontWeight: 800 } as const;
const activeTab = { ...tab, background: "var(--btn-solid)", color: "var(--on-btn-solid)" } as const;
const primary = { border: 0, borderRadius: 10, padding: "11px 15px", fontWeight: 850, cursor: "pointer", background: "var(--btn-solid)", color: "var(--on-btn-solid)" } as const;
const secondary = { border: "1px solid var(--line-strong)", borderRadius: 10, padding: "8px 12px", fontWeight: 750, cursor: "pointer", background: "var(--surface)", color: "var(--text-2)" } as const;
const input = { padding: "10px 12px", border: "1px solid var(--line-strong)", borderRadius: 9, fontSize: 15, width: "100%", boxSizing: "border-box" as const };

function formatDate(value: string | null) {
  if (!value) return "Never";
  return new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export default function SecuritySettingsPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [supported, setSupported] = useState(true);
  const [nickname, setNickname] = useState("");
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState("");
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const [phones, setPhones] = useState<Phones | null>(null);
  const [phonesError, setPhonesError] = useState("");

  useEffect(() => {
    setSupported(browserSupportsWebAuthn());
    void load();
    void loadPhones();
  }, []);

  async function load() {
    const response = await fetch("/api/auth/passkeys", { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) { window.location.href = "/login?next=/app/settings/security"; return; }
    if (!response.ok) { setMessage(data.error || "Unable to load your passkeys."); return; }
    setStatus(data);
  }

  async function loadPhones() {
    try {
      const response = await fetch("/api/auth/devices", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setPhonesError(data.error || "Unable to load your phones."); return; }
      setPhonesError("");
      setPhones(data);
    } catch {
      setPhonesError("Unable to load your phones.");
    }
  }

  async function removePhone(phone: Phone) {
    if (!window.confirm(`Remove "${phone.label}"? It will be signed out of your account.`)) return;
    setWorking(`phone:${phone.id}`); setMessage("");
    try {
      const response = await fetch(`/api/auth/devices/${encodeURIComponent(phone.id)}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      setMessage(response.ok ? `Removed "${phone.label}".` : data.error || "Unable to remove the phone.");
    } catch {
      setMessage("Unable to remove the phone.");
    } finally {
      setWorking("");
    }
    await loadPhones();
  }

  async function addPasskey() {
    setWorking("add"); setMessage("");
    try {
      const optionsResponse = await fetch("/api/auth/passkeys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "register_options" }) });
      const optionsData = await optionsResponse.json().catch(() => ({}));
      if (!optionsResponse.ok) {
        if (optionsData.code === "recent_sign_in_required") await load();
        setMessage(optionsData.error || "Unable to start adding a passkey.");
        return;
      }
      let attestation;
      try {
        attestation = await startRegistration({ optionsJSON: optionsData.options });
      } catch (error) {
        const name = error instanceof Error ? error.name : "";
        setMessage(name === "InvalidStateError" ? "This device already has a passkey for your account." : name === "NotAllowedError" ? "Adding the passkey was canceled." : "This device could not create a passkey.");
        return;
      }
      const verifyResponse = await fetch("/api/auth/passkeys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "register_verify", response: attestation, nickname }) });
      const verifyData = await verifyResponse.json().catch(() => ({}));
      if (!verifyResponse.ok) { setMessage(verifyData.error || "Unable to save the passkey."); return; }
      setNickname("");
      setMessage(`Passkey "${verifyData.passkey?.nickname || "Passkey"}" added. You can use it the next time you sign in.`);
      await load();
    } finally {
      setWorking("");
    }
  }

  async function saveName(id: string, value: string) {
    setWorking(`rename:${id}`); setMessage("");
    const response = await fetch("/api/auth/passkeys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "rename", id, nickname: value }) });
    const data = await response.json().catch(() => ({}));
    setWorking("");
    if (!response.ok) { setMessage(data.error || "Unable to rename the passkey."); return; }
    setEditing(null);
    await load();
  }

  async function remove(passkey: Passkey) {
    if (!window.confirm(`Remove "${passkey.nickname}"? You will not be able to sign in with it anymore.`)) return;
    setWorking(`remove:${passkey.id}`); setMessage("");
    const response = await fetch(`/api/auth/passkeys?id=${encodeURIComponent(passkey.id)}`, { method: "DELETE" });
    const data = await response.json().catch(() => ({}));
    setWorking("");
    if (!response.ok) { setMessage(data.error || "Unable to remove the passkey."); return; }
    setMessage(`Removed "${passkey.nickname}". Also delete it from your device or password manager if you no longer need it.`);
    await load();
  }

  async function signInAgain() {
    await fetch("/api/auth/session", { method: "DELETE" }).catch(() => {});
    window.location.href = "/login?next=/app/settings/security";
  }

  const readOnly = Boolean(status?.supportMode);

  return <main style={appPageStyle}>
    <AppNav active="Settings" />
    <nav aria-label="Settings sections" style={{ display: "flex", gap: 8, marginBottom: 18, flexWrap: "wrap" }}>
      <a href="/app/settings/notifications" style={tab}>Notifications</a>
      <a href="/app/settings/privacy" style={tab}>Privacy &amp; Data</a>
      <a href="/app/settings/security" aria-current="page" style={activeTab}>Security</a>
    </nav>

    <section style={{ ...appCardStyle, marginBottom: 18 }}>
      <div style={{ fontSize: 13, fontWeight: 950, letterSpacing: 1, color: "var(--text-muted)" }}>SECURITY</div>
      <h1 style={{ margin: "7px 0" }}>Passkeys</h1>
      <p style={{ color: "var(--text-3)", margin: "0 0 6px" }}>{PASSKEY_EXPLAINER} No code needed.</p>
      <p style={{ color: "var(--text-muted)", margin: 0, fontSize: 14 }}>Your fingerprint or face never leaves your device. BandWagon only stores a public key. You can still sign in with a code at any time.</p>
    </section>

    {status && !status.enabled && <section style={{ ...appCardStyle, marginBottom: 18 }}>
      <p style={{ margin: 0, color: "var(--text-3)" }}>Passkeys are not available on this address right now. You can keep signing in with a code.</p>
    </section>}

    {status?.enabled && !readOnly && <section style={{ ...appCardStyle, marginBottom: 18 }}>
      <h2 style={{ marginTop: 0 }}>Add A Passkey</h2>
      {!supported ? <p style={{ color: "var(--text-3)" }}>This browser does not support passkeys. Try the latest Safari, Chrome, Edge, or Firefox.</p>
        : !status.recentSignIn ? <>
          <p style={{ color: "var(--text-3)" }}>To keep your account safe, sign in again before adding a passkey. It only takes a moment.</p>
          <button onClick={signInAgain} style={primary}>Sign In Again</button>
        </> : <>
          <label htmlFor="passkey-name" style={{ fontWeight: 750, display: "block", marginBottom: 6 }}>Name This Passkey <span style={{ fontWeight: 400, color: "var(--text-muted)" }}>(Optional)</span></label>
          <input id="passkey-name" value={nickname} maxLength={PASSKEY_NICKNAME_MAX} onChange={(e) => setNickname(e.target.value)} placeholder="For example, My iPhone" style={{ ...input, maxWidth: 360, marginBottom: 12, display: "block" }} />
          <button onClick={addPasskey} disabled={working === "add"} style={{ ...primary, opacity: working === "add" ? .65 : 1 }}>{working === "add" ? "Waiting For Your Device…" : "Add A Passkey"}</button>
          {status.rpId && <p style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 0 }}>This passkey will work on {status.rpId}{status.rpId === "bandwagon.club" ? " and every community site ending in .bandwagon.club" : ""}.</p>}
        </>}
    </section>}

    <section style={{ ...appCardStyle, marginBottom: 18 }}>
      <h2 style={{ marginTop: 0 }}>Your Passkeys</h2>
      {!status ? <p style={{ color: "var(--text-muted)" }}>Loading…</p>
        : status.passkeys.length === 0 ? <p style={{ color: "var(--text-muted)", margin: 0 }}>You have not added any passkeys yet.</p>
        : <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 12 }}>
          {status.passkeys.map((passkey) => <li key={passkey.id} style={{ border: "1px solid var(--line)", borderRadius: 12, padding: 14 }}>
            {editing?.id === passkey.id ? <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <label htmlFor={`rename-${passkey.id}`} style={{ position: "absolute", left: -9999 }}>New Name</label>
              <input id={`rename-${passkey.id}`} value={editing.value} maxLength={PASSKEY_NICKNAME_MAX} onChange={(e) => setEditing({ id: passkey.id, value: e.target.value })} style={{ ...input, maxWidth: 280 }} />
              <button onClick={() => saveName(passkey.id, editing.value)} disabled={!editing.value.trim() || working === `rename:${passkey.id}`} style={secondary}>Save</button>
              <button onClick={() => setEditing(null)} style={secondary}>Cancel</button>
            </div> : <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
              <div>
                <div style={{ fontWeight: 850 }}>{passkey.nickname}</div>
                <div style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 3 }}>
                  Added {formatDate(passkey.createdAt)} · Last used {formatDate(passkey.lastUsedAt)}{passkey.synced ? " · Synced across your devices" : ""}
                </div>
                <div style={{ fontSize: 13, color: passkey.worksHere ? "var(--text-success)" : "var(--text-muted)", marginTop: 3 }}>
                  {passkey.worksHere ? "Works on this site" : `Works on ${passkey.rpId}`}
                </div>
              </div>
              {!readOnly && <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => setEditing({ id: passkey.id, value: passkey.nickname })} style={secondary}>Rename</button>
                <button onClick={() => remove(passkey)} disabled={working === `remove:${passkey.id}`} style={{ ...secondary, color: "var(--text-danger)", borderColor: "var(--line-danger)" }}>Remove</button>
              </div>}
            </div>}
          </li>)}
        </ul>}
    </section>

    <section style={{ ...appCardStyle, marginBottom: 18 }}>
      <h2 id="your-phones" style={{ marginTop: 0 }}>Your Phones</h2>
      <p style={{ color: "var(--text-3)" }}>Phones signed in to BandWagon for iPhone. If one is lost, remove it to sign it out.</p>
      {phonesError ? <p style={{ color: "var(--text-danger)", margin: 0 }}>{phonesError}</p>
        : !phones ? <p style={{ color: "var(--text-muted)", margin: 0 }}>Loading…</p>
        : phones.devices.length === 0 ? <p style={{ color: "var(--text-muted)", margin: 0 }}>No Phones Are Signed In</p>
        // The role keeps Safari reading this as a list without bullets.
        : <ul role="list" aria-labelledby="your-phones" style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 12 }}>
          {phones.devices.map((phone) => <li key={phone.id} style={{ border: "1px solid var(--line)", borderRadius: 12, padding: 14, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            <div>
              <div style={{ fontWeight: 850 }}>{phone.label}</div>
              <div style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 3 }}>Last used {formatDate(phone.lastSeenAt)}</div>
              <div style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 3 }}>{phone.alertsOn ? "Alerts On" : "Alerts Off"}</div>
              {!phone.signedIn && <div style={{ fontSize: 13, fontWeight: 750, color: "var(--text-muted)", marginTop: 3 }}>Signed Out</div>}
            </div>
            {!phones.readOnly && <button onClick={() => removePhone(phone)} disabled={working === `phone:${phone.id}`} aria-label={`Remove ${phone.label}`} style={{ ...secondary, color: "var(--text-danger)", borderColor: "var(--line-danger)" }}>Remove</button>}
          </li>)}
        </ul>}
    </section>

    {message && <div role="status" style={{ padding: 13, borderRadius: 10, background: "var(--bg-info-2)", color: "var(--text)" }}>{message}</div>}
  </main>;
}
