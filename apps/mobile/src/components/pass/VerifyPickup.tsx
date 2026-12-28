// The way into the pickup check, from a ride and from a rider on Your Riders. Draw it
// only when usePickupCheckOffered() says so. Only the ride's ID goes along.
import { router } from "expo-router";

import { t } from "../../strings";
import { Button } from "../ui";

/** `name` is for VoiceOver, where a list has more than one of these. */
export function VerifyPickup({ rideId, name }: { rideId: string; name?: string }) {
  return (
    <Button
      label={t("verifyPickup")}
      accessibilityLabel={name === undefined ? undefined : t("verifyPickupNamed").replace("{name}", () => name)}
      onPress={() => router.push({ pathname: "/pass/check/[rideId]", params: { rideId } })}
    />
  );
}
