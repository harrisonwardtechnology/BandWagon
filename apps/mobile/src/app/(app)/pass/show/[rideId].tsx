// The passes for one ride, for its driver to scan. usePasses() holds them.
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { RefreshControl } from "react-native";

import type { RidePassesResponse } from "../../../../api/types";
import { PassCard } from "../../../../components/pass/PassCard";
import { Card } from "../../../../components/rides/Card";
import { RidesProblem } from "../../../../components/rides/RidesProblem";
import { Body, ErrorText, Screen, useColors } from "../../../../components/ui";
import { usePasses } from "../../../../pass/usePasses";
import { isOver, rideWhen, statusLabel } from "../../../../rides/format";
import { useSession } from "../../../../session/SessionProvider";
import { t, type StringKey } from "../../../../strings";

/** What to do with the passes on screen. Null once everyone is in. */
function nextStep(ride: RidePassesResponse["ride"], passes: RidePassesResponse["passes"]): StringKey | null {
  if (!passes.length) return "passesOff";
  if (passes.every(({ checkedInAt }) => checkedInAt)) return null;
  if (isOver(ride)) return "passRideOver";
  return ride.status === "confirmed" ? "passNotYet" : "passHow";
}

function RideSummary({ ride }: { ride: RidePassesResponse["ride"] }) {
  const { title, status, pickupAt, eventStartsAt, eventAllDay, driverName, vehicle } = ride;
  return (
    <Card
      title={title}
      lines={[
        rideWhen({ scheduledPickupAt: pickupAt, eventStartsAt, eventAllDay }),
        statusLabel(status),
        t("rideDriver").replace("{name}", () => driverName),
        vehicle ? t("passCar").replace("{car}", () => vehicle) : null,
      ]}
    />
  );
}

function RidePasses({ rideId }: { rideId: string }) {
  const colors = useColors();
  const { state, words, ride, passes, refresh } = usePasses(rideId);
  const [pulled, setPulled] = useState(false);
  const step = ride ? nextStep(ride, passes) : null;

  const pull = async () => {
    setPulled(true);
    await refresh();
    setPulled(false);
  };

  return (
    <Screen
      testID="pass-show-scroll"
      top
      refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void pull()} tintColor={colors.title} />}
    >
      <ErrorText message={words} />
      {!ride && state !== "refused" ? <RidesProblem state={state} onRetry={() => void refresh()} /> : null}
      {ride ? (
        <>
          {/* The pass can still be scanned. It's only this screen that can't hear about it. */}
          <ErrorText message={state === "offline" ? t("youAreOffline") : state === "unavailable" ? t("notAvailable") : null} />
          {step ? <Body>{t(step)}</Body> : null}
          {passes.map((pass) => (
            <PassCard key={pass.personId} pass={pass} />
          ))}
          <RideSummary ride={ride} />
        </>
      ) : null}
    </Screen>
  );
}

// Drawn only while signed in, and afresh for each community and ride, so a lock, a
// sign-out or another community leaves no code behind.
export default function ShowPass() {
  const { status, communityId } = useSession();
  const { rideId } = useLocalSearchParams<{ rideId: string }>();
  return status === "signedIn" ? <RidePasses key={`${communityId}:${rideId}`} rideId={rideId} /> : null;
}
