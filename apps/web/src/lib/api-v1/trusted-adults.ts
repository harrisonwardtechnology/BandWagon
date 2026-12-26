import type { SessionIdentity } from "@/lib/auth";
import { isNotHouseholdManager } from "@/lib/api-v1/ride-errors";
import type { Repeat } from "@/lib/api-v1/ride-route";
import { mapTrustedAdults, type TrustedAdults } from "@/lib/api-v1/trusted-adults-map";
import { getDelegateOverview, getHouseholdDelegates } from "@/lib/household-delegates";

/** The household this person manages, with its trusted adults and invitations, or null when they don't manage one. */
export async function managedHousehold(identity: SessionIdentity) {
  try {
    return await getHouseholdDelegates(identity);
  } catch (error) {
    if (isNotHouseholdManager(error)) return null;
    throw error;
  }
}

/** What the website's trusted adults screen shows this person. */
export async function trustedAdults(identity: SessionIdentity): Promise<TrustedAdults> {
  const [household, { families }] = await Promise.all([managedHousehold(identity), getDelegateOverview(identity)]);
  return mapTrustedAdults(household, families);
}

/** For the routes that answer with the lists. */
export const listsAgain: Repeat = { again: ({ identity }) => trustedAdults(identity!) };
