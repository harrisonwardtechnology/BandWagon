import { v1 } from "@/lib/api-v1/handler";
import { getProductDashboard } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The family's rides in one community: the website's dashboard, limited to the
 * header's community, minus its identity block. The app gets who is signed in
 * from GET /api/v1/session.
 */
export const GET = v1({ auth: "session", organization: true }, async ({ identity, organizationId }) => {
  const { identity: _identity, ...dashboard } = await getProductDashboard(identity!, organizationId);
  return { dashboard };
});
