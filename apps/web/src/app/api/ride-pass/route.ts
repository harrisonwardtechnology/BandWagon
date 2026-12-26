import { NextResponse } from "next/server";
import { getSessionIdentity } from "@/lib/auth";
import { checkOffRider, getDriverRoster, getRidePasses, scanRideCode } from "@/lib/ride-passes";
import { resolveTenant } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "no-store" };

async function context() {
  const identity = await getSessionIdentity();
  if (!identity) return null;
  const tenant = await resolveTenant();
  return { identity, scope: tenant.type === "organization" ? tenant.organizationId : null };
}
const signedOut = () => NextResponse.json({ error: "Please sign in" }, { status: 401, headers: NO_STORE });
const failed = (error: unknown) => NextResponse.json({ error: error instanceof Error ? error.message : "Ride pass failed" }, { status: 400, headers: NO_STORE });

/** ?rideId= returns passes to show. Without it, the driver's own riders. */
export async function GET(request: Request) {
  try {
    const ctx = await context();
    if (!ctx) return signedOut();
    const rideId = new URL(request.url).searchParams.get("rideId");
    if (rideId && !UUID.test(rideId)) throw new Error("Ride not found");
    const result = rideId ? await getRidePasses(ctx.identity, rideId, ctx.scope) : { rides: await getDriverRoster(ctx.identity, ctx.scope) };
    return NextResponse.json({ ok: true, result }, { headers: NO_STORE });
  } catch (error) {
    return failed(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await context();
    if (!ctx) return signedOut();
    const body = await request.json().catch(() => ({}));
    if (body.action === "scan") return NextResponse.json({ ok: true, result: await scanRideCode(ctx.identity, body.code, ctx.scope) }, { headers: NO_STORE });
    if (body.action === "check_off") {
      if (!UUID.test(String(body.rideId)) || !UUID.test(String(body.personId))) throw new Error("Rider not found");
      return NextResponse.json({ ok: true, result: await checkOffRider(ctx.identity, body.rideId, body.personId, ctx.scope) }, { headers: NO_STORE });
    }
    throw new Error("Unknown action");
  } catch (error) {
    return failed(error);
  }
}
