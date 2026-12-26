// Offering seats on another family's request. What's typed lives in this screen
// only, so it's gone when the screen closes, the app locks or another community is picked.
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ApiError } from "../../../../api/problem";
import type { RideOverview } from "../../../../api/types";
import { Choices } from "../../../../components/rides/Choices";
import { DriverSetupCard } from "../../../../components/rides/DriverSetupCard";
import { OpenRequestRow } from "../../../../components/rides/OpenRequestRow";
import { PickupTime, usePickupTime } from "../../../../components/rides/PickupTime";
import { seatOptions } from "../../../../components/rides/RequestCard";
import { RidesProblem } from "../../../../components/rides/RidesProblem";
import { Body, Busy, Button, ErrorText, Field, Screen } from "../../../../components/ui";
import { offerSeats, type OfferSeatsInput } from "../../../../rides/api";
import { startingPickup } from "../../../../rides/pickupTime";
import { useRides } from "../../../../rides/store";
import { useRideAction } from "../../../../rides/useRideAction";
import { useStillInFront } from "../../../../rides/useStillInFront";
import { useSession } from "../../../../session/SessionProvider";
import { t } from "../../../../strings";

/** Where the picker starts: the time the family asked for, or else the event's, at noon on an all-day one's day. */
function startFor(request: RideOverview["openRequests"][number] | undefined, now: Date) {
  const asked = request?.requestedPickupAt;
  const startsAt = asked ?? request?.eventStartsAt;
  return startingPickup(startsAt ? { startsAt, allDay: !asked && Boolean(request?.eventAllDay) } : undefined, now);
}

function OfferForm({ id }: { id: string }) {
  const stillInFront = useStillInFront();
  const { overview, state, refresh } = useRides();
  const { run, busy, words } = useRideAction();
  const request = overview?.openRequests.find((one) => one.id === id);
  /** Null until one is picked, and until then it's what the driver's profile says. */
  const [picked, setPicked] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const time = usePickupTime((now) => startFor(request, now));
  const seats = picked ?? overview?.driver.seatCapacity ?? 1;

  const offer = async () => {
    const pickup = time.check();
    if (!pickup) return;
    const input: OfferSeatsInput = {
      seatsOffered: seats,
      note: note.trim() || undefined,
      proposedPickupAt: pickup.at,
    };
    let refused = false;
    const worked = await run(`offer:${id}`, input, (key, communityId) =>
      offerSeats(id, input, key, communityId).catch((error) => {
        const code = error instanceof ApiError ? error.problem.code : null;
        refused = code === "not_allowed" || code === "not_found";
        throw error;
      }),
    );
    // The overview said this could be offered on, so something has changed since.
    if (refused) void refresh();
    // Someone who has already left the screen isn't moved again.
    if (worked && stillInFront()) router.dismissTo("/rides");
  };

  // Every choice below is held while it's sent. A changed one would be sent as a new
  // offer after a lost answer, when the first may have worked.
  return (
    <Screen testID="offer-scroll" top>
      {!overview ? (
        <RidesProblem state={state} onRetry={() => void refresh()} />
      ) : !overview.driver.ready ? (
        <DriverSetupCard setupUrl={overview.driver.setupUrl} />
      ) : !request ? (
        <Body>{t("requestGone")}</Body>
      ) : (
        <>
          <OpenRequestRow request={request} />
          {request.myOffer ? null : (
            <>
              <Choices
                name="seats"
                label={t("seatsToOffer")}
                options={seatOptions()}
                value={seats}
                onChange={setPicked}
                disabled={busy}
              />
              <PickupTime {...time.field} disabled={busy} />
              <Field label={t("offerNote")} value={note} onChangeText={setNote} editable={!busy} maxLength={500} />
            </>
          )}
        </>
      )}
      {/* Outside the choice above, so a refusal is still read once the form has gone. */}
      <ErrorText message={time.passed ? t("pickupTimePassed") : words} />
      <Busy busy={busy} />
      {overview?.driver.ready && request && !request.myOffer ? (
        <Button label={t("offerRide")} onPress={() => void offer()} disabled={busy} />
      ) : null}
    </Screen>
  );
}

export default function Offer() {
  const { status, communityId } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  return status === "signedIn" ? <OfferForm key={`${communityId}:${id}`} id={id} /> : null;
}
