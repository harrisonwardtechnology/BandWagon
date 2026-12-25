import type { SessionIdentity } from "@/lib/auth";
import { resolveBranding } from "@/lib/branding-policy";
import { getDb } from "@/lib/db";

export type V1Community = {
  id: string;
  slug: string;
  displayName: string;
  primaryHostname: string | null;
  /** What the community's public home page already shows. Never the raw saved settings. */
  branding: Record<string, unknown>;
};

export type V1Session = {
  person: { id: string; displayName: string; type: "adult" | "minor" };
  householdId: string | null;
  communities: V1Community[];
};

/** Memberships outlive a community that is suspended or closing, so v1 checks both. */
export async function isActiveCommunity(organizationId: string): Promise<boolean> {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  const result = await db.query(`select 1 from organizations where id=$1 and status='active'`, [organizationId]);
  return Boolean(result.rowCount);
}

/** The active communities this person is an active member of, by name. */
export async function listCommunities(identity: SessionIdentity): Promise<V1Community[]> {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  const result = await db.query(
    `select id,name,display_name,slug,tenant_hostname,branding from organizations
      where id=any($1::uuid[]) and status='active'`,
    [identity.organizationIds],
  );
  return result.rows
    .map((row) => {
      const { name, ...branding } = resolveBranding({ displayName: row.display_name, name: row.name, branding: row.branding });
      return { id: row.id, slug: row.slug, displayName: name, primaryHostname: row.tenant_hostname || null, branding };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id));
}

/** Who is signed in and where they belong. The app loads this first. */
export async function sessionFor(identity: SessionIdentity): Promise<V1Session> {
  return {
    person: { id: identity.personId, displayName: identity.displayName, type: identity.personType },
    householdId: identity.householdId,
    communities: await listCommunities(identity),
  };
}
