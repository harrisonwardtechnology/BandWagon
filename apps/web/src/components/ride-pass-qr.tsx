"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { codeUrl, type CodeKind } from "@/lib/ride-pass-policy";

/** The QR is drawn in the browser. It is always dark on white so cameras can read it in dark mode. */
export function RidePassQr({ kind, token, label }: { kind: CodeKind; token: string; label: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let live = true;
    void QRCode.toString(codeUrl(location.origin, kind, token), { type: "svg", margin: 4, errorCorrectionLevel: "M" }).then(value => { if (live) setSvg(value); });
    return () => { live = false; };
  }, [kind, token]);
  return <div className="ride-pass-qr" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} />;
}
