// One ride on its day: how it's going, the buttons the server allows, the exact
// addresses behind a tap, and the seats for its driver.
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { useState } from "react";
import { Alert, Linking } from "react-native";

import { ApiError } from "../../../../api/problem";
import type { DashboardResponse } from "../../../../api/types";
import { AddressReveal } from "../../../../components/rides/AddressReveal";
import { RideCard } from "../../../../components/rides/RideCard";
import { RideDayButtons, type NextStatus } from "../../../../components/rides/RideDayButtons";
import { RidesProblem } from "../../../../components/rides/RidesProblem";
import { SeatStepper } from "../../../../components/rides/SeatStepper";
import { Body, Busy, Button, ErrorText, Screen } from "../../../../components/ui";
import { apiBaseUrl } from "../../../../config";
import { useFailureWords } from "../../../../reporting/useFailureWords";
import { setRideSeats, setRideStatus } from "../../../../rides/api";
import { useRides } from "../../../../rides/store";
import { useRideAction } from "../../../../rides/useRideAction";
import { useSession } from "../../../../session/SessionProvider";
import { t } from "../../../../strings";

/** Refusals that mean the ride has changed since the overview was read. */
const OUT_OF_DATE = ["bad_request", "not_allowed", "not_found"];

/** Until the app can check a pickup itself. There's no page for one ride, so it opens all of them. */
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
  const navigation = useNavigation();
  const { overview, state, refresh } = useRides();
  const { run, busy, words } = useRideAction();
  const [needsCheck, setNeedsCheck] = useState(false);
  const ride = overview?.rides.find((one) => one.id === id);

  /** Sends it, and after a refusal reads what is true now. Gives the refusal's code to `refused`. */
  const send = async (
    action: string,
    body: unknown,
    call: (key: string, communityId: string | null) => Promise<DashboardResponse>,
    refused?: (code: string) => void,
  ) => {
    let code: string | null = null;
    setNeedsCheck(false);
    const worked = await run(action, body, (key, communityId) =>
      call(key, communityId).catch((error) => {
        if (error instanceof ApiError) code = error.problem.code;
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
      // The only thing that stops a driver who was given this button.
      (code) => setNeedsCheck(toStatus === "picked_up" && code === "not_allowed"),
    );
    // A cancelled ride is over, and it leaves the family's overview.
    if (worked && toStatus === "cancelled" && navigation.isFocused()) router.dismissTo("/rides");
    return worked;
  };

  const saveSeats = (seats: number) =>
    send(`seats:${id}`, { seats }, (key, communityId) => setRideSeats(id, seats, key, communityId));

  const mayChangeSeats = ride?.role === "driver" && ride.status === "confirmed";

  return (
    <Screen testID="ride-scroll" top>
      {!overview ? <RidesProblem state={state} onRetry={() => void refresh()} /> : null}
      {overview && !ride ? <Body>{t("rideGone")}</Body> : null}
      {ride ? <RideCard ride={ride} /> : null}
      {/* Outside the ride, so a refusal is still read once the ride has gone. */}
      <ErrorText message={words} />
      {words && needsCheck ? <WebsiteStep /> : null}
      <Busy busy={busy} />
      {ride?.pickupLocationId ? (
        <AddressReveal key={`pickup:${ride.pickupLocationId}`} place="pickup" locationId={ride.pickupLocationId} rideId={id} />
      ) : null}
      {ride?.dropoffLocationId ? (
        <AddressReveal key={`dropoff:${ride.dropoffLocationId}`} place="dropoff" locationId={ride.dropoffLocationId} rideId={id} />
      ) : null}
      {ride ? <RideDayButtons ride={ride} busy={busy} onStep={step} /> : null}
      {mayChangeSeats && ride.remainingSeats !== null ? (
        <SeatStepper remainingSeats={ride.remainingSeats} busy={busy} onSave={saveSeats} />
      ) : null}
    </Screen>
  );
}

// Drawn only while signed in, and afresh for each community and ride, so a lock or
// another community leaves nothing behind.
export default function Ride() {
  const { status, communityId } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  return status === "signedIn" ? <RideDay key={`${communityId}:${id}`} id={id} /> : null;
}
