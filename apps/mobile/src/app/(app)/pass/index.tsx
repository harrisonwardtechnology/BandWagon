// The Pass tab: the riders the person drives now, then the rides they can show a pass for.
import { router, useIsFocused } from "expo-router";
import { useState } from "react";
import { RefreshControl } from "react-native";

import { PassRideRow } from "../../../components/pass/PassRideRow";
import { RidersCard } from "../../../components/pass/RidersCard";
import { hasEnded, ScanResult } from "../../../components/pass/ScanResult";
import { RidesProblem } from "../../../components/rides/RidesProblem";
import { StateScreen } from "../../../components/StateScreen";
import { Body, Busy, Button, ErrorText, Screen, Title, useColors } from "../../../components/ui";
import { mustVerify, passRides } from "../../../pass/rides";
import { usePickupCheckOffers } from "../../../pass/usePickupCheck";
import { useRiders } from "../../../pass/useRiders";
import { useCheckOff } from "../../../pass/useScan";
import { isOver } from "../../../rides/format";
import { useHold } from "../../../rides/useHold";
import { useRides } from "../../../rides/store";
import { useSession } from "../../../session/SessionProvider";
import { useCommunityCheck } from "../../../session/useCommunityCheck";
import { t } from "../../../strings";

function PassTab({ focused }: { focused: boolean }) {
  const colors = useColors();
  const { overview, state, refresh } = useRides();
  const riders = useRiders();
  const { asking, ask, notNow, checkOff, tryAgain, close, ...checkIn } = useCheckOff(() => void riders.refresh());
  const drives = riders.rides ?? [];
  const { coveredRider, askAgain } = usePickupCheckOffers(
    drives.map(({ rideId, status, riders: listed }) => ({ rideId, status, needed: listed.some(mustVerify) })),
  );
  // Yes is drawn about where Check Off was tapped.
  const justAsked = useHold(asking && `${asking.turn}:${asking.rideId}:${asking.personId}`);
  const [pulled, setPulled] = useState(false);

  if (hasEnded(checkIn)) {
    const failed = checkIn.phase === "failed";
    return (
      <Screen testID="pass-scroll">
        <ScanResult checkIn={checkIn} />
        {failed ? <Button label={t("tryAgain")} onPress={tryAgain} large /> : null}
        <Button label={t("backToRiders")} onPress={close} large={!failed} plain={failed} />
      </Screen>
    );
  }

  const pull = async () => {
    setPulled(true);
    askAgain();
    await Promise.all([refresh(), riders.refresh()]);
    setPulled(false);
  };

  const sending = checkIn.phase === "sending";
  const passes = overview ? passRides(overview.rides) : [];
  // Someone who drives nothing isn't told about a list they'd never see.
  const waitingForRiders = !riders.rides && Boolean(overview?.rides.some((ride) => ride.role === "driver" && !isOver(ride)));
  const noAnswer = riders.state === "offline" || riders.state === "unavailable" ? riders.state : null;

  const scan = <Button label={t("scanRiders")} onPress={() => router.push("/pass/scan")} large />;

  return (
    <Screen
      testID="pass-scroll"
      top
      refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void pull()} tintColor={colors.title} />}
    >
      {drives.length ? (
        <>
          <Title>{t("yourRiders")}</Title>
          <ErrorText message={noAnswer && t(noAnswer === "offline" ? "youAreOffline" : "notAvailable")} />
          {scan}
          <Busy busy={sending} />
          {drives.map((ride) => (
            <RidersCard
              key={ride.rideId}
              ride={ride}
              coveredRider={coveredRider(ride.rideId)}
              busy={sending}
              askingAbout={asking?.rideId === ride.rideId ? asking.personId : null}
              justAsked={justAsked}
              onAsk={(personId) => ask({ rideId: ride.rideId, personId })}
              onNotNow={notNow}
              onCheckOff={(personId) => void checkOff({ rideId: ride.rideId, personId })}
            />
          ))}
        </>
      ) : null}
      {waitingForRiders && focused ? <RidesProblem state={riders.state} onRetry={() => void riders.refresh()} /> : null}
      {/* A scan doesn't need the list. */}
      {waitingForRiders && noAnswer ? scan : null}
      {overview || !focused ? null : <RidesProblem state={state} onRetry={() => void refresh()} />}
      {passes.length || (overview && !drives.length && !waitingForRiders) ? (
        <>
          <Title>{t("passesTitle")}</Title>
          <Body>{t(passes.length ? "passesText" : "noPasses")}</Body>
          {passes.map((ride) => (
            <PassRideRow key={ride.id} ride={ride} />
          ))}
        </>
      ) : null}
    </Screen>
  );
}

export default function Pass() {
  const { status, communityId } = useSession();
  const joined = useCommunityCheck();
  // As on Rides: nothing until it's first opened, and a problem only while it's in front.
  const focused = useIsFocused();
  const [opened, setOpened] = useState(focused);
  if (focused && !opened) setOpened(true);

  // Nothing under a lock, and drawn afresh for another community, so no rider's name stays.
  if (!opened || status !== "signedIn") return null;
  if (!communityId) {
    return <StateScreen kind={joined.problem ?? "empty"} testID="pass-scroll" onRetry={joined.check} busy={joined.checking} />;
  }
  return <PassTab key={communityId} focused={focused} />;
}
