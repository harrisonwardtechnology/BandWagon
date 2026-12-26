import { NextResponse } from "next/server";
import { getSessionIdentity, type SessionIdentity } from "@/lib/auth";
import { createRiderBadge, getRiderBadge, revokeRiderBadge } from "@/lib/ride-passes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "no-store" };

async function respond(run: (identity: SessionIdentity) => Promise<unknown>) {
  try {
    const identity = await getSessionIdentity();
    if (!identity) return NextResponse.json({ error: "Please sign in" }, { status: 401, headers: NO_STORE });
    return NextResponse.json({ ok: true, result: await run(identity) }, { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Rider badge failed" }, { status: 400, headers: NO_STORE });
  }
}

function childId(value: unknown) {
  if (!UUID.test(String(value))) throw new Error("Child not found");
  return String(value);
}

export async function GET(request: Request) {
  return respond(identity => getRiderBadge(identity, childId(new URL(request.url).searchParams.get("personId"))));
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  return respond(identity => {
    if (body.action === "create") return createRiderBadge(identity, childId(body.personId));
    if (body.action === "turn_off") return revokeRiderBadge(identity, childId(body.personId));
    throw new Error("Unknown action");
  });
}
