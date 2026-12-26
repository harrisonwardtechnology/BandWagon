"use client";

import { useEffect, useState } from "react";
import { AppNav, appCardStyle, appPageStyle } from "@/components/app-nav";
import { RidePassQr } from "@/components/ride-pass-qr";

type Badge = { name: string; badge: { createdAt: string; token: string | null } | null };

export default function RiderBadgePage() {
  const [data, setData] = useState<Badge | null>(null);
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);

  async function call(action?: "create" | "turn_off") {
    const personId = new URL(location.href).searchParams.get("personId") || "";
    setWorking(true);
    setMessage("");
    try {
      const response = action
        ? await fetch("/api/rider-badge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, personId }) })
        : await fetch(`/api/rider-badge?personId=${encodeURIComponent(personId)}`, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (response.status === 401) { location.href = "/login"; return; }
      if (!response.ok) setMessage(body.error || "We couldn't open this badge.");
      else setData(body.result);
    } catch { setMessage("You're offline. Please try again."); }
    finally { setWorking(false); }
  }
  useEffect(() => { void call(); }, []);

  const badge = data?.badge;
  return <main style={appPageStyle}><div className="no-print"><AppNav active="Household" /></div>
    <section className="no-print" style={{ ...appCardStyle, marginBottom: 18 }}>
      <h1 style={{ marginTop: 0 }}>{data ? `Rider Badge For ${data.name}` : "Rider Badge"}</h1>
      <ul style={{ lineHeight: 1.7, paddingLeft: 20 }}>
        <li>The driver scans it at pickup. You get an alert.</li>
        <li>It works only for the driver of a ride you already said yes to.</li>
        <li>No name, school or phone number is on it.</li>
        <li>Lost it? Make a new one. The old one stops working right away.</li>
        <li>It doesn&apos;t replace Require Verified Pickup. Those rides still need a ride pass.</li>
      </ul>
      {data && <div className="badge-actions">
        {badge?.token && <button type="button" onClick={() => window.print()}>Print Badge</button>}
        <button type="button" disabled={working} onClick={() => { if (!badge || window.confirm("Make a new badge? The old one stops working right away.")) void call("create"); }}>{badge ? "Replace Badge" : "Make Badge"}</button>
        {badge && <button type="button" disabled={working} onClick={() => { if (window.confirm("Turn off this badge? Drivers won't be able to scan it.")) void call("turn_off"); }}>Turn Off</button>}
      </div>}
      {badge && !badge.token && <p>The badge you printed still works. To print another copy, replace it.</p>}
      {message && <p role="alert">{message}</p>}
    </section>
    {badge?.token && <section className="rider-badge" aria-label="Printable badge"><strong>BandWagon</strong><RidePassQr kind="badge" token={badge.token} label="Rider badge QR code" /><span>Drivers: Scan At Pickup</span></section>}
  </main>;
}
