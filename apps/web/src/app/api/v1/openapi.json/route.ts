import { v1 } from "@/lib/api-v1/handler";
import { buildOpenApiDocument } from "@/lib/api-v1/openapi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The shapes of /api/v1, readable without signing in. */
export const GET = v1({ auth: "none", organization: false }, async () => buildOpenApiDocument());
