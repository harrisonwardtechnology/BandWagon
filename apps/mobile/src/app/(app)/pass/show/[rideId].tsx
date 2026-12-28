// The passes for one ride, for its driver to scan. usePasses() holds them. Only one
// picture is drawn at a time, so the camera can't read another rider's by mistake.
import { useLocalSearchParams } from "expo-router";
import { Fragment, useState } from "react";
import { RefreshControl } from "react-native";

import type { RidePassesResponse } from "../../../../api/types";
import { PassCard } from "../../../../components/pass/PassCard";
import { Card } from "../../../../components/rides/Card";
import { RidesProblem } from "../../../../components/rides/RidesProblem";
import { Body, Button, ErrorText, Screen, useColors } from "../../../../components/ui";
import { usePasses } from "../../../../pass/usePasses";
import { useAddToWallet } from "../../../../pass/wallet";
import { isOver, rideTimeFrom, rideWhen, statusLabel } from "../../../../rides/format";
import { useNow } from "../../../../rides/useNow";
import { useSession } from "../../../../session/SessionProvider";
import { t } from "../../../../strings";

type Shown = Pick<RidePassesResponse, "ride" | "passes">;

/** The last answer didn't come, and why. */
type Unheard = "offline" | "unavailable" | null;

const everyoneIn = ({ passes }: Pick<Shown, "passes">) => passes.length > 0 && passes.every(({ checkedInAt }) => checkedInAt);

/** What to do with the passes on screen. Nothing once everyone is in. */
function nextSteps({ ride, passes }: Shown, unheard: Unheard, now: number): string[] {
  if (!passes.length) return [t("passesOff")];
  if (everyoneIn({ passes })) return [];
  if (isOver(ride)) return [t("passRideOver")];
  const step = howItStands(ride, unheard, now);
  if (!unheard) return [step];
  // Nobody should wait for a screen that can't hear about the check-in.
  return [step, t(unheard === "offline" ? "passWontTurnOffline" : "passWontTurnUnavailable")];
}

function howItStands({ status, opensAt }: Shown["ride"], unheard: Unheard, now: number): string {
  if (status === "confirmed") return t("passNotYet");
  if (opensAt !== null && now < Date.parse(opensAt)) return t("passOpensLater").replace("{time}", () => rideTimeFrom(opensAt, now));
  return t(unheard ? "passStillScans" : "passHow");
}

/** Drawn again with each answer, every 5 seconds while a pass is left, so the clock is never far behind. */
function Steps({ ride, passes, unheard, now }: Shown & { unheard: Unheard; now: number }) {
  const words = unheard && !everyoneIn({ passes }) ? t(unheard === "offline" ? "youAreOffline" : "notAvailable") : null;
  return (
    <>
      <ErrorText message={words} />
      {nextSteps({ ride, passes }, unheard, now).map((step) => (
        <Body key={step}>{step}</Body>
      ))}
    </>
  );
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
  const { state, words, ride, passes, walletReady, refresh } = usePasses(rideId);
  const wallet = useAddToWallet(rideId);
  const [pulled, setPulled] = useState(false);
  /** The rider whose pass was asked for. Once they're in, the first one who isn't is open again. */
  const [chosen, setChosen] = useState<string | null>(null);
  const left = passes.filter(({ qr, checkedInAt }) => qr && !checkedInAt);
  const open = left.find(({ personId }) => personId === chosen) ?? left[0];
  const now = useNow();
  const unheard = state === "offline" || state === "unavailable" ? state : null;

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
          <Steps ride={ride} passes={passes} unheard={unheard} now={now} />
          {passes.map((pass) => (
            <Fragment key={pass.personId}>
              <PassCard pass={pass} open={pass === open} onOpen={() => setChosen(pass.personId)} />
              {walletReady && pass.code ? (
                <>
                  <ErrorText message={wallet.failure?.personId === pass.personId ? wallet.failure.words : null} />
                  <Button
                    label={t("addToWallet")}
                    accessibilityLabel={t("addToWalletNamed").replace("{name}", () => pass.name)}
                    onPress={() => void wallet.add(pass.personId)}
                    disabled={wallet.asking}
                  />
                </>
              ) : null}
            </Fragment>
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
