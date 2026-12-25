// Apple fetches /.well-known/apple-app-site-association to confirm the iPhone
// app belongs to this site. "webcredentials" is what lets passkeys made on
// bandwagon.club work inside the app.

const TEAM_ID = /^[A-Z0-9]{10}$/;
const BUNDLE_ID = /^[A-Za-z0-9.-]+$/;

export type AppleAppSiteAssociation = { webcredentials: { apps: string[] } };

export function buildAppleAppSiteAssociation(input: {
  teamId: string | undefined;
  bundleId: string | undefined;
}): AppleAppSiteAssociation | null {
  // Trim first: a value pasted into a settings page often carries a stray space or line break.
  const teamId = input.teamId?.trim();
  const bundleId = input.bundleId?.trim();
  if (!teamId || !bundleId) return null;
  if (!TEAM_ID.test(teamId) || !BUNDLE_ID.test(bundleId)) return null;
  return { webcredentials: { apps: [`${teamId}.${bundleId}`] } };
}
