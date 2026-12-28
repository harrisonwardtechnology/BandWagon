// The two-sided pickup check for one ride, the same screen for the driver and for the
// rider's side. usePickupCheck() holds what it shows.
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { RefreshControl } from "react-native";

import type { PickupCheck } from "../../../../api/types";
import { PickupPhrase, PickupVerified } from "../../../../components/pass/PickupPhrase";
import { RidesProblem } from "../../../../components/rides/RidesProblem";
import { Body, Busy, Button, ErrorText, Notice, Screen, Title, useColors } from "../../../../components/ui";
import { usePickupCheck } from "../../../../pass/usePickupCheck";
import { useHold } from "../../../../rides/useHold";
import { useSession } from "../../../../session/SessionProvider";
import { t } from "../../../../strings";

type StepProps = {
  held: PickupCheck;
  busy: boolean;
  onStart: () => void;
  /** Gets the check that was on screen when it was tapped. */
  onConfirm: (checkId: string) => void;
  onBack: () => void;
};

/** Where the check is, and this side's one next step. */
function Step({ held: { required, check }, busy, onStart, onConfirm, onBack }: StepProps) {
  // A new check can take the last one's place under a finger.
  const justChanged = useHold(check?.id ?? null);
  if (!required && (!check || check.status === "expired")) return <Body>{t("pickupCheckNotNeeded")}</Body>;
  if (!check) {
    return (
      <>
        <Body>{t("pickupCheckHow")}</Body>
        <Button label={t("startPickupCheck")} onPress={onStart} disabled={busy} large />
      </>
    );
  }
  if (check.status === "verified") {
    return (
      <>
        <PickupVerified />
        {check.myRole === "driver" ? <Body>{t("pickupCheckOneRider")}</Body> : null}
        <Button label={t("backToTheRide")} onPress={onBack} large />
      </>
    );
  }
  if (check.status === "expired") {
    return (
      <>
        <Title>{t("pickupCheckExpired")}</Title>
        <Body>{t("pickupCheckExpiredText")}</Body>
        <Button label={t("startAgain")} onPress={onStart} disabled={busy} large />
      </>
    );
  }
  const { id, color, word, icon, myRole, iConfirmed, theyConfirmed } = check;
  return (
    <>
      {iConfirmed ? null : <Body>{t("pickupCheckCompare")}</Body>}
      <PickupPhrase color={color} word={word} icon={icon} />
      {iConfirmed ? null : (
        <>
          <Button label={t("yesItMatches")} onPress={() => onConfirm(id)} disabled={busy || justChanged} large />
          <Body>{t("pickupCheckNoMatch")}</Body>
        </>
      )}
      {iConfirmed && !theyConfirmed ? (
        <Notice title={t(myRole === "driver" ? "waitingForRider" : "waitingForDriver")} text={t("pickupCheckKeepOpen")} />
      ) : null}
    </>
  );
}

function RidePickupCheck({ rideId }: { rideId: string }) {
  const colors = useColors();
  const { state, words, busy, held, start, confirm, refresh } = usePickupCheck(rideId);
  const [pulled, setPulled] = useState(false);

  const pull = async () => {
    setPulled(true);
    await refresh();
    setPulled(false);
  };

  // The last read got no answer, so what's shown may be behind the other phone. A verified check has nothing left to hear.
  const waiting = held !== null && held.check?.status !== "verified";
  const unheard = waiting && state === "offline" ? t("youAreOffline") : waiting && state === "unavailable" ? t("notAvailable") : null;

  return (
    <Screen
      testID="check-scroll"
      top
      refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void pull()} tintColor={colors.title} />}
    >
      <ErrorText message={words} />
      {unheard === words ? null : <ErrorText message={unheard} />}
      {!held && state !== "refused" ? <RidesProblem state={state} onRetry={() => void refresh()} /> : null}
      {held ? (
        <Step
          held={held}
          busy={busy}
          onStart={() => void start()}
          onConfirm={(checkId) => void confirm(checkId)}
          onBack={() => router.navigate({ pathname: "/rides/ride/[id]", params: { id: rideId } })}
        />
      ) : null}
      <Busy busy={busy} />
    </Screen>
  );
}

// Drawn only while signed in, and afresh for each community and ride, so a lock, a
// sign-out or another community leaves no phrase behind.
export default function PickupCheckScreen() {
  const { status, communityId } = useSession();
  const { rideId } = useLocalSearchParams<{ rideId: string }>();
  return status === "signedIn" ? <RidePickupCheck key={`${communityId}:${rideId}`} rideId={rideId} /> : null;
}
