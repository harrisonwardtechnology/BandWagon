// The Pass tab: the rides the person can show a pass for.
import { useIsFocused } from "expo-router";
import { useState } from "react";
import { RefreshControl } from "react-native";

import { PassRideRow } from "../../../components/pass/PassRideRow";
import { RidesProblem } from "../../../components/rides/RidesProblem";
import { StateScreen } from "../../../components/StateScreen";
import { Body, Screen, Title, useColors } from "../../../components/ui";
import { passRides } from "../../../pass/rides";
import { useRides } from "../../../rides/store";
import { useSession } from "../../../session/SessionProvider";
import { useCommunityCheck } from "../../../session/useCommunityCheck";
import { t } from "../../../strings";

export default function Pass() {
  const colors = useColors();
  const { communityId } = useSession();
  const { overview, state, refresh } = useRides();
  const [pulled, setPulled] = useState(false);
  const joined = useCommunityCheck();
  // As on Rides: nothing until it's first opened, and a problem only while it's in front.
  const focused = useIsFocused();
  const [opened, setOpened] = useState(focused);
  if (focused && !opened) setOpened(true);

  if (!opened) return null;
  if (!communityId) {
    return <StateScreen kind={joined.problem ?? "empty"} testID="pass-scroll" onRetry={joined.check} busy={joined.checking} />;
  }

  const pull = async () => {
    setPulled(true);
    await refresh();
    setPulled(false);
  };

  const rides = overview ? passRides(overview.rides) : [];
  return (
    <Screen
      testID="pass-scroll"
      top
      refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void pull()} tintColor={colors.title} />}
    >
      {overview || !focused ? null : <RidesProblem state={state} onRetry={() => void refresh()} />}
      {overview ? (
        <>
          <Title>{t("passesTitle")}</Title>
          <Body>{t(rides.length ? "passesText" : "noPasses")}</Body>
          {rides.map((ride) => (
            <PassRideRow key={ride.id} ride={ride} />
          ))}
        </>
      ) : null}
    </Screen>
  );
}
