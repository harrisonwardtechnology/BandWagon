import { v1 } from "@/lib/api-v1/handler";
import { getProductDashboard } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The family's rides in one community: the same dashboard the website shows, limited to the header's community. */
export const GET = v1({ auth: "session", organization: true }, async ({ identity, organizationId }) => ({
  dashboard: await getProductDashboard(identity!, organizationId),
}));
