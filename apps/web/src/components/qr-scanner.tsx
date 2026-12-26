"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Live camera QR reader. Frames are read on this phone and never uploaded.
 * jsQR is used everywhere because iPhone browsers have no built-in QR reader.
 */
export function QrScanner({ onCode }: { onCode: (value: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const callback = useRef(onCode);
  const [error, setError] = useState("");
  useEffect(() => { callback.current = onCode; }, [onCode]);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) { setError("This browser can't open the camera. Use the rider list below."); return; }
      try {
        const [{ default: jsQR }, media] = await Promise.all([
          import("jsqr"),
          navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "environment", width: { ideal: 1280 } } }),
        ]);
        stream = media;
        const element = video.current;
        if (stopped || !element) { media.getTracks().forEach(track => track.stop()); return; }
        element.srcObject = media;
        await element.play();
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { willReadFrequently: true });
        const read = () => {
          if (stopped || !context) return;
          if (element.videoWidth) {
            const scale = Math.min(1, 720 / Math.max(element.videoWidth, element.videoHeight));
            canvas.width = Math.round(element.videoWidth * scale);
            canvas.height = Math.round(element.videoHeight * scale);
            context.drawImage(element, 0, 0, canvas.width, canvas.height);
            const image = context.getImageData(0, 0, canvas.width, canvas.height);
            const found = jsQR(image.data, image.width, image.height, { inversionAttempts: "dontInvert" });
            if (found?.data) callback.current(found.data);
          }
          timer = setTimeout(read, 150);
        };
        read();
      } catch (reason) {
        if (stopped) return;
        const name = reason instanceof Error ? reason.name : "";
        setError(name === "NotAllowedError" ? "Camera access is off. Allow it in your browser settings, or use the rider list below." : "We couldn't open the camera. Use the rider list below.");
      }
    }
    void start();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach(track => track.stop()); };
  }, []);

  if (error) return <p role="alert" className="scan-camera-error">{error}</p>;
  return <div className="scan-camera"><video ref={video} muted playsInline aria-label="Camera view for scanning ride passes" /><span aria-hidden="true" /></div>;
}
