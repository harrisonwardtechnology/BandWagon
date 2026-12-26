import { NextResponse } from "next/server";
import { listDevices } from "@/lib/api-v1/devices";
import { requireSessionIdentity } from "@/lib/auth";

// The phones signed in to the BandWagon app, for Settings, Security.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const privateHeaders = { "cache-control": "no-store, private" };

export async function GET() {
  try {
    const identity = await requireSessionIdentity();
    return NextResponse.json({ ok: true, devices: await listDevices(identity), readOnly: Boolean(identity.supportMode) }, { headers: privateHeaders });
  } catch (error) {
    if (error instanceof Error && error.message === "Authentication required") {
      return NextResponse.json({ error: error.message }, { status: 401, headers: privateHeaders });
    }
    console.error("Listing phones failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Your phones are temporarily unavailable" }, { status: 500, headers: privateHeaders });
  }
}
