import { useIsFocused } from "expo-router";
import { useState } from "react";
import { RefreshControl } from "react-native";

import { Choices } from "../../../components/rides/Choices";
import { Drive } from "../../../components/rides/Drive";
import { MyRides } from "../../../components/rides/MyRides";
import { RidesProblem } from "../../../components/rides/RidesProblem";
import { StateScreen } from "../../../components/StateScreen";
import { Screen, useColors } from "../../../components/ui";
import { useRides } from "../../../rides/store";
import { useSession } from "../../../session/SessionProvider";
import { useCommunityCheck } from "../../../session/useCommunityCheck";
import { t } from "../../../strings";

export default function Rides() {
  const colors = useColors();
  const { communityId } = useSession();
  const { overview, state, refresh } = useRides();
  const [view, setView] = useState<"mine" | "drive">("mine");
  const [pulled, setPulled] = useState(false);
  const joined = useCommunityCheck();
  // The tab bar draws every tab. This one waits until it's first opened, and only
  // speaks up about a problem while it's in front, so VoiceOver hears it once.
  const focused = useIsFocused();
  const [opened, setOpened] = useState(focused);
  if (focused && !opened) setOpened(true);

  if (!opened) return null;
  if (!communityId) {
    return <StateScreen kind={joined.problem ?? "empty"} testID="rides-scroll" onRetry={joined.check} busy={joined.checking} />;
  }

  const pull = async () => {
    setPulled(true);
    await refresh();
    setPulled(false);
  };

  return (
    <Screen
      testID="rides-scroll"
      top
      refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void pull()} tintColor={colors.title} />}
    >
      <Choices
        name="view"
        options={[
          { value: "mine" as const, label: t("myRides") },
          { value: "drive" as const, label: t("drive") },
        ]}
        value={view}
        onChange={setView}
      />
      {overview || !focused ? null : <RidesProblem state={state} onRetry={() => void refresh()} />}
      {overview ? view === "mine" ? <MyRides overview={overview} /> : <Drive overview={overview} /> : null}
    </Screen>
  );
}
