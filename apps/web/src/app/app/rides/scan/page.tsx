"use client";

import { Camera, CircleCheck, CircleX, Info } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppNav, appCardStyle, appPageStyle } from "@/components/app-nav";
import { QrScanner } from "@/components/qr-scanner";
import { parseRideCode } from "@/lib/ride-pass-policy";

type Rider = { personId: string; name: string; checkedInAt: string | null; needsPass: boolean };
type Ride = { rideId: string; status: string; title: string; pickupAt: string | null; riders: Rider[] };
type Result = { result: "checked_in" | "already" | "refused"; message: string; riderName?: string; ridersLeft?: number };

const VIEW = {
  checked_in: { title: "Checked In", Icon: CircleCheck },
  already: { title: "Already In", Icon: Info },
  refused: { title: "Stop", Icon: CircleX },
} as const;

export default function ScanPage() {
  const [rides, setRides] = useState<Ride[] | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [message, setMessage] = useState("");
  const [camera, setCamera] = useState(false);
  const busy = useRef(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/ride-pass", { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (response.status === 401) { setMessage("Please sign in, then scan the pass again."); return; }
      if (!response.ok) { setMessage(body.error || "We couldn't load your riders."); return; }
      setRides(body.result.rides);
    } catch { setMessage("You're offline. Reconnect to check riders in."); }
  }, []);

  const send = useCallback(async (payload: Record<string, string>) => {
    if (busy.current) return;
    busy.current = true;
    setMessage("");
    try {
      const response = await fetch("/api/ride-pass", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const body = await response.json().catch(() => ({}));
      if (response.status === 401) setMessage("Please sign in, then scan the pass again.");
      else if (!response.ok) setMessage(body.error || "That didn't work. Please try again.");
      else {
        setResult(body.result);
        setCamera(false);
        navigator.vibrate?.(body.result.result === "checked_in" ? 120 : [120, 80, 120]);
        void load();
      }
    } catch { setMessage("You're offline, so nobody was checked in. Reconnect and scan again."); }
    finally { busy.current = false; }
  }, [load]);

  const onCode = useCallback((value: string) => {
    // Any other QR in view (a poster, a Wi-Fi card) is ignored.
    if (parseRideCode(value)) void send({ action: "scan", code: value });
  }, [send]);

  useEffect(() => {
    // Someone scanned with the normal phone camera, which opened this page with
    // the code after the "#". Use it once, then take it out of the address bar.
    const open = () => {
      const code = location.hash;
      if (parseRideCode(code)) { history.replaceState(null, "", location.pathname); void send({ action: "scan", code }); }
    };
    open();
    void load();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [load, send]);

  const view = result && VIEW[result.result];
  return <main style={appPageStyle}><AppNav active="Rides" />
    <div className="scan-page">
      <h1>Scan Riders</h1>
      <div aria-live="assertive">
        {result && view && <section className={`scan-result scan-${result.result}`}><view.Icon size={72} aria-hidden="true" /><strong>{view.title}</strong><p>{result.message}</p>{result.result === "checked_in" && result.ridersLeft === 0 && <p>Everyone is in. Have a safe drive.</p>}</section>}
        {message && <p role="alert" className="scan-camera-error">{message} {message.startsWith("Please sign in") && <a href="/login">Sign In</a>}</p>}
      </div>
      {camera ? <QrScanner onCode={onCode} /> : <button type="button" className="scan-start" onClick={() => { setResult(null); setMessage(""); setCamera(true); }}><Camera aria-hidden="true" /> {result ? "Scan Next Rider" : "Start Scanning"}</button>}
      {rides && !rides.length && <section style={appCardStyle}><h2 style={{ marginTop: 0 }}>No Rides Right Now</h2><p>Your riders show up here about 6 hours before pickup.</p><a href="/app/rides">Back To Rides</a></section>}
      {rides?.map(ride => <section key={ride.rideId} style={appCardStyle}>
        <h2 style={{ marginTop: 0 }}>{ride.title}</h2>
        {ride.status === "confirmed" && <p>Tap On My Way on the <a href="/app/rides">Rides page</a> before you check anyone in.</p>}
        <ul className="scan-riders">{ride.riders.map(rider => <li key={rider.personId}>
          <span><b>{rider.name}</b><small>{rider.checkedInAt ? "Checked In" : rider.needsPass ? "Ride Pass Needed" : "Waiting"}</small></span>
          {rider.checkedInAt ? <CircleCheck aria-hidden="true" /> : !rider.needsPass && ride.status !== "confirmed" && <button type="button" aria-label={`Check off ${rider.name}`} onClick={() => { if (window.confirm(`Is ${rider.name} in the car? Use this only when there's no pass to scan.`)) void send({ action: "check_off", rideId: ride.rideId, personId: rider.personId }); }}>Check Off</button>}
        </li>)}</ul>
      </section>)}
    </div>
  </main>;
}
