"use client";

import { CircleCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AppNav, appCardStyle, appPageStyle } from "@/components/app-nav";
import { RidePassQr } from "@/components/ride-pass-qr";

type Pass = { personId: string; name: string; token: string | null; checkedInAt: string | null };
type Ride = { rideId: string; status: string; title: string; pickupAt: string | null; driverName: string; vehicle: string | null; opensAt: string | null; passes: Pass[] };

const time = (value: string) => new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export default function RidePassPage() {
  const [ride, setRide] = useState<Ride | null>(null);
  const [message, setMessage] = useState("");
  const [offline, setOffline] = useState(false);

  const load = useCallback(async () => {
    const rideId = new URL(location.href).searchParams.get("rideId") || "";
    try {
      const response = await fetch(`/api/ride-pass?rideId=${encodeURIComponent(rideId)}`, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (response.status === 401) { location.href = "/login"; return; }
      setOffline(false);
      if (!response.ok || !rideId) { setRide(null); setMessage(body.error || "We couldn't open this pass."); return; }
      setMessage("");
      setRide(body.result);
    } catch {
      // Keep the pass on screen. A driver can still scan it without this phone being online.
      setOffline(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  const waiting = Boolean(ride?.passes.some(pass => pass.token));
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 4000);
    return () => clearInterval(timer);
  }, [waiting, load]);
  useEffect(() => {
    if (!waiting || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let ended = false;
    void navigator.wakeLock.request("screen").then(value => { if (ended) void value.release(); else lock = value; }).catch(() => {});
    return () => { ended = true; void lock?.release().catch(() => {}); };
  }, [waiting]);

  const over = ride && ["completed", "cancelled", "no_show"].includes(ride.status);
  const early = ride?.opensAt && new Date(ride.opensAt) > new Date();
  return <main style={appPageStyle}><AppNav active="Rides" />
    {!ride && <section style={appCardStyle}>{message ? <><h1 style={{ marginTop: 0 }}>No Pass Here</h1><p>{message}</p><a href="/app/rides">Back To Rides</a></> : "Loading your pass…"}</section>}
    {ride && <div className="ride-pass-list" aria-live="polite">
      {ride.passes.map(pass => <section key={pass.personId} className={`ride-pass${pass.checkedInAt ? " ride-pass-in" : ""}`}>
        <div className="ride-pass-head"><span>Ride Pass</span><strong>{ride.title}</strong>{ride.pickupAt && <span>{new Date(ride.pickupAt).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>}</div>
        <h1>{pass.name}</h1>
        {pass.checkedInAt
          ? <div className="ride-pass-done"><CircleCheck size={88} aria-hidden="true" /><strong>You&apos;re Checked In</strong><span>{time(pass.checkedInAt)}</span></div>
          : pass.token && <RidePassQr kind="pass" token={pass.token} label={`Ride pass QR code for ${pass.name}`} />}
        <dl><div><dt>Driver</dt><dd>{ride.driverName}</dd></div>{ride.vehicle && <div><dt>Car</dt><dd>{ride.vehicle}</dd></div>}</dl>
        {!pass.checkedInAt && <p>{over ? "This ride is finished, so the pass is off." : early ? "Your pass turns on 6 hours before the ride." : "Let your driver scan this. Get in after this screen says You're Checked In."}</p>}
      </section>)}
      {!ride.passes.length && <section style={appCardStyle}><h1 style={{ marginTop: 0 }}>Passes Are Off</h1><p>Your organization doesn&apos;t use ride passes.</p></section>}
      {offline && <p role="status">You&apos;re offline. Your driver can still scan the pass, but this screen won&apos;t turn green until you reconnect.</p>}
    </div>}
  </main>;
}
