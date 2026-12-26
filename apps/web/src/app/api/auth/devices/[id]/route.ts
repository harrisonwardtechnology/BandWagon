import { NextResponse } from "next/server";
import { revokeDevice } from "@/lib/api-v1/devices";
import { requireSessionIdentity } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const privateHeaders = { "cache-control": "no-store, private" };

/** Removes one phone and signs it out, for someone signed in on the website. */
export async function DELETE(_request: Request, route: { params: Promise<{ id: string }> }) {
  try {
    const identity = await requireSessionIdentity();
    // The middleware refuses writes in Support Mode. This holds even if it's changed.
    if (identity.supportMode) return NextResponse.json({ error: "Support View cannot remove phones" }, { status: 403, headers: privateHeaders });
    // One answer for someone else's, made up and malformed, so it never says which.
    if (!(await revokeDevice(identity, (await route.params).id))) {
      return NextResponse.json({ error: "We couldn't find that phone." }, { status: 404, headers: privateHeaders });
    }
    return NextResponse.json({ ok: true }, { headers: privateHeaders });
  } catch (error) {
    if (error instanceof Error && error.message === "Authentication required") {
      return NextResponse.json({ error: error.message }, { status: 401, headers: privateHeaders });
    }
    console.error("Removing a phone failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Unable to remove the phone. Try again." }, { status: 500, headers: privateHeaders });
  }
}
