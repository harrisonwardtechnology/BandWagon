import { report, v1 } from "@/lib/api-v1/handler";
import { parseUuid } from "@/lib/api-v1/policy";
import { rideNotFound } from "@/lib/api-v1/ride-errors";
import { countWalletLink, recordWalletLink, walletLink, walletOff } from "@/lib/api-v1/wallet-link";
import { platformOrigin } from "@/lib/platform-hosts";
import { getRidePassFor } from "@/lib/ride-passes";
import { walletConfig } from "@/lib/wallet/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A one-time link to a rider's pass for Apple Wallet. Takes no Idempotency-Key, because each call makes a new link. */
export const POST = v1({ auth: "session", organization: true, body: "ignored" }, async ({ request, identity, organizationId, params }) => {
  await countWalletLink(identity!.userAccountId, (error) => report(error, request));
  const config = walletConfig();
  if (!config) throw walletOff();
  const [rideId, personId] = [parseUuid(params.id), parseUuid(params.personId)];
  if (!rideId || !personId) throw rideNotFound();
  return walletLink(getRidePassFor(identity!, rideId, personId, organizationId), config, platformOrigin(), () =>
    recordWalletLink({ actorPersonId: identity!.personId, organizationId: organizationId!, rideId, riderPersonId: personId }, (error) => report(error, request)));
});
