import { takeWalletPass, walletPassSize } from "@/lib/api-v1/wallet-link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Where a link from POST /api/v1/rides/{id}/passes/{personId}/wallet-link leads.
// The phone's browser opens it, so it isn't in /api/v1 and there's no sign-in: the
// ticket is the permission. It reads no cookie or token, and must never throw,
// because an error report would hold the address with the ticket in it.
type Route = { params: Promise<{ ticket: string }> };

const nothing = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

const headers = (size: number) => ({
  "Content-Type": "application/vnd.apple.pkpass",
  "Content-Disposition": 'attachment; filename="ride-pass.pkpass"',
  "Content-Length": String(size),
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
});

/** The pass, once. Anything else is an empty 404. */
export async function GET(_request: Request, { params }: Route) {
  const bytes = await takeWalletPass((await params).ticket);
  return bytes ? new Response(new Uint8Array(bytes), { headers: headers(bytes.length) }) : nothing();
}

/** What GET would answer, without the pass and without using the ticket up. Left out, Next would answer HEAD with GET. */
export async function HEAD(_request: Request, { params }: Route) {
  const size = await walletPassSize((await params).ticket);
  return size ? new Response(null, { headers: headers(size) }) : nothing();
}
