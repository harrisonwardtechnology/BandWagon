import { listDevices } from "@/lib/api-v1/devices";
import { v1 } from "@/lib/api-v1/handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = v1({ auth: "session", organization: false }, async ({ identity }) => ({ devices: await listDevices(identity!) }));
