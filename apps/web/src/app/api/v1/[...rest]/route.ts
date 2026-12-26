import { v1 } from "@/lib/api-v1/handler";
import { V1Problem } from "@/lib/api-v1/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Every path under /api/v1 that isn't a route. Next only comes here when no
 * other route matches. A real path with a method it doesn't have never gets
 * this far, so the middleware answers that.
 */
const noSuchPath = async () => {
  throw new V1Problem("not_found", "There's nothing at this address.");
};

export const GET = v1({ auth: "none", organization: false, body: "ignored" }, noSuchPath);
export const POST = v1({ auth: "none", organization: false, body: "ignored" }, noSuchPath);
export const PUT = v1({ auth: "none", organization: false, body: "ignored" }, noSuchPath);
export const PATCH = v1({ auth: "none", organization: false, body: "ignored" }, noSuchPath);
export const DELETE = v1({ auth: "none", organization: false, body: "ignored" }, noSuchPath);
export const OPTIONS = v1({ auth: "none", organization: false, body: "ignored" }, noSuchPath);
