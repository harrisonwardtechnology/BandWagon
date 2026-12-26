import { buildAppleAppSiteAssociation } from "@/lib/apple-app-site-association";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Apple requires this file at exactly this path, as JSON, with status 200 and
// no hop to another address. Unset or malformed settings answer 404 so Apple
// never caches a broken file.
export async function GET() {
  const association = buildAppleAppSiteAssociation({
    teamId: process.env.APPLE_TEAM_ID,
    bundleId: process.env.IOS_BUNDLE_ID,
  });
  if (!association) return new Response(null, { status: 404 });
  return new Response(JSON.stringify(association), {
    status: 200,
    headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" },
  });
}
