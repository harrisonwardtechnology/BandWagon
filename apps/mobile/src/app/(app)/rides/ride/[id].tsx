// One ride on its day: how it's going, the buttons the server allows, the exact
// addresses behind a tap, and for its driver the seats and who is waiting for one.
import { router, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { AccessibilityInfo, Alert, Linking, RefreshControl } from "react-native";

import { ApiError } from "../../../../api/problem";
import type { DashboardResponse, RideOverview } from "../../../../api/types";
import { VerifyPickup } from "../../../../components/pass/VerifyPickup";
import { AddressReveal } from "../../../../components/rides/AddressReveal";
import { DriverWaitlist } from "../../../../components/rides/DriverWaitlist";
import { RideCard } from "../../../../components/rides/RideCard";
import { RideDayButtons, type NextStatus } from "../../../../components/rides/RideDayButtons";
import { RidesProblem } from "../../../../components/rides/RidesProblem";
import { SeatStepper } from "../../../../components/rides/SeatStepper";
import { Body, Busy, Button, ErrorText, Screen, useColors } from "../../../../components/ui";
import { apiBaseUrl } from "../../../../config";
import { usePickupCheckOffers } from "../../../../pass/usePickupCheck";
import { useFailureWords } from "../../../../reporting/useFailureWords";
import { setRideSeats, setRideStatus } from "../../../../rides/api";
import { statusLabel } from "../../../../rides/format";
import { useRides } from "../../../../rides/store";
import { useRideAction } from "../../../../rides/useRideAction";
import { useStillInFront } from "../../../../rides/useStillInFront";
import { useSession } from "../../../../session/SessionProvider";
import { t } from "../../../../strings";

type Status = RideOverview["rides"][number]["status"];

/** Refusals that mean the ride has changed since the overview was read. */
const OUT_OF_DATE = ["bad_request", "not_allowed", "not_found"];

/** The ride hasn't reached its pickup. */
const BEFORE_PICKUP: Status[] = ["confirmed", "driver_en_route", "arrived"];

/** For a driver the app couldn't offer the check. There's no page for one ride, so it opens all of them. */
function WebsiteStep() {
  const failureWords = useFailureWords();
  const open = () =>
    void Linking.openURL(`${apiBaseUrl()}/app/rides`).catch((failure) => Alert.alert(failureWords(failure)));
  return (
    <>
      <Body>{t("confirmOnWebsite")}</Body>
      <Button label={t("openRidesOnWebsite")} onPress={open} />
    </>
  );
}

function RideDay({ id }: { id: string }) {
  const colors = useColors();
  const stillInFront = useStillInFront();
  const { overview, state, refresh } = useRides();
  const { run, busy, words } = useRideAction();
  /** The ride's status when the last action failed. Null once the words for it are out of date. */
  const [failedIn, setFailedIn] = useState<Status | null>(null);
  const [pickupNotAllowed, setPickupNotAllowed] = useState(false);
  const [pulled, setPulled] = useState(false);
  const ride = overview?.rides.find((one) => one.id === id);
  // Null is a child somebody helps, whose row doesn't say.
  const { coveredRider, askAgain } = usePickupCheckOffers([
    { rideId: id, status: ride?.status, needed: ride !== undefined && ride.pickupVerificationRequired !== false },
  ]);
  const verifyOffered = coveredRider(id) !== null;
  /** The last one seen, for an action that ends after the ride has moved on or gone. */
  const lastStatus = useRef<Status | null>(null);
  if (ride) lastStatus.current = ride.status;
  // A new status ends the words for good, so a later read that fails can't bring them
  // back. A ride that has gone keeps them, since they may say why.
  if (ride && failedIn !== null && ride.status !== failedIn) setFailedIn(null);
  const refusal = failedIn === null ? null : words;

  const pull = async () => {
    setPulled(true);
    askAgain();
    await refresh();
    setPulled(false);
  };

  /** Sends it, and after a refusal reads what is true now. Gives the refusal's code to `refused`. */
  const send = async (
    action: string,
    body: unknown,
    call: (key: string, communityId: string | null) => Promise<DashboardResponse>,
    refused?: (code: string) => void,
  ) => {
    let code: string | null = null;
    setPickupNotAllowed(false);
    setFailedIn(null);
    const worked = await run(action, body, (key, communityId) =>
      call(key, communityId).catch((error) => {
        if (error instanceof ApiError) code = error.problem.code;
        setFailedIn(lastStatus.current);
        throw error;
      }),
    );
    if (code !== null && OUT_OF_DATE.includes(code)) {
      refused?.(code);
      void refresh();
    }
    return worked;
  };

  const step = async (toStatus: NextStatus, reason?: string) => {
    const worked = await send(
      `status:${id}`,
      { toStatus, reason },
      (key, communityId) => setRideStatus(id, toStatus, reason, key, communityId),
      (code) => setPickupNotAllowed(toStatus === "picked_up" && code === "not_allowed"),
    );
    // The button that was pressed has gone, so VoiceOver is told what changed.
    if (worked) AccessibilityInfo.announceForAccessibility(statusLabel(toStatus));
    // A cancelled ride is over, and it leaves the family's overview.
    if (worked && toStatus === "cancelled" && stillInFront()) router.dismissTo("/rides");
    return worked;
  };

  const saveSeats = (seats: number) =>
    send(`seats:${id}`, { seats }, (key, communityId) => setRideSeats(id, seats, key, communityId));

  return (
    <Screen
      testID="ride-scroll"
      top
      refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void pull()} tintColor={colors.title} />}
    >
      {!overview ? <RidesProblem state={state} onRetry={() => void refresh()} /> : null}
      {overview && !ride ? <Body>{t("rideGone")}</Body> : null}
      {ride ? <RideCard ride={ride} /> : null}
      {ride?.role === "driver" && ride.pickupVerificationRequired && BEFORE_PICKUP.includes(ride.status) ? (
        <Body>{t("pickupMustBeChecked")}</Body>
      ) : null}
      <ErrorText message={refusal} />
      {verifyOffered ? <VerifyPickup rideId={id} /> : null}
      {refusal && pickupNotAllowed && !verifyOffered && ride?.pickupVerificationRequired ? <WebsiteStep /> : null}
      <Busy busy={busy} />
      {ride?.pickupLocationId ? (
        <AddressReveal key={`pickup:${ride.pickupLocationId}`} place="pickup" locationId={ride.pickupLocationId} rideId={id} />
      ) : null}
      {ride?.dropoffLocationId ? (
        <AddressReveal key={`dropoff:${ride.dropoffLocationId}`} place="dropoff" locationId={ride.dropoffLocationId} rideId={id} />
      ) : null}
      {ride ? <RideDayButtons ride={ride} busy={busy} onStep={step} /> : null}
      {ride?.role === "driver" && ride.status === "confirmed" && ride.seatsTotal !== null ? (
        <SeatStepper seatsTotal={ride.seatsTotal} remainingSeats={ride.remainingSeats} busy={busy} onSave={saveSeats} />
      ) : null}
      {ride?.role === "driver" && ride.waitlist?.length ? <DriverWaitlist waitlist={ride.waitlist} /> : null}
    </Screen>
  );
}

// Drawn only while signed in, and afresh for each community and ride, so a lock or
// another community leaves nothing behind, whatever the store does.
// __tests__/rides-day-guards.test.tsx holds both in place.
export default function Ride() {
  const { status, communityId } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  return status === "signedIn" ? <RideDay key={`${communityId}:${id}`} id={id} /> : null;
}
