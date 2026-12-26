// Asking for a ride. What's typed lives in this screen only, so it's gone when the
// screen closes, the app locks or another community is picked.
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text } from "react-native";

import { Choices } from "../../../components/rides/Choices";
import { PersonPicker, ridersToAskFor } from "../../../components/rides/PersonPicker";
import { PickupTime, usePickupTime } from "../../../components/rides/PickupTime";
import { seatOptions } from "../../../components/rides/RequestCard";
import { RidesProblem } from "../../../components/rides/RidesProblem";
import { Body, Busy, Button, ErrorText, Field, Screen, useColors } from "../../../components/ui";
import { eventWhen, listedEvents } from "../../../home/dashboard";
import { askForRide, type AskForRideInput } from "../../../rides/api";
import { UNMATCHED } from "../../../rides/askParams";
import { directionLabel } from "../../../rides/format";
import { startingPickup } from "../../../rides/pickupTime";
import { useNow } from "../../../rides/useNow";
import { useRides } from "../../../rides/store";
import { useRideAction } from "../../../rides/useRideAction";
import { useStillInFront } from "../../../rides/useStillInFront";
import { useSession } from "../../../session/SessionProvider";
import { t } from "../../../strings";

const DIRECTIONS = ["to_event", "from_event", "round_trip", "other"] as const;

type Direction = AskForRideInput["direction"];

/**
 * A carpool sends its direction. Without one the form follows the event (null), and
 * one the form doesn't know has to be chosen (undefined), never swapped for another.
 */
const startingDirection = (sent: string | undefined): Direction | null | undefined =>
  sent === undefined ? null : DIRECTIONS.find((one) => one === sent);

/**
 * The event's ID, null for another trip, or undefined when the person has to choose: a
 * carpool has an event and it can't be told which. Any other word means nothing here.
 */
const startingEvent = (id: string | undefined, sent: string | undefined): string | null | undefined =>
  id ?? (sent === UNMATCHED ? undefined : null);

/** What's typed, or nothing when it's empty. */
const filled = (text: string) => text.trim() || undefined;

/** Under an address, which is sent once and never shown again. */
function Private() {
  return <Text style={[styles.note, { color: useColors().body }]}>{t("addressPrivate")}</Text>;
}

type Start = { startEventId: string | null | undefined; startDirection: string | undefined };

function AskForm({ startEventId, startDirection }: Start) {
  const stillInFront = useStillInFront();
  const { overview, state, refresh } = useRides();
  const { run, busy, words } = useRideAction();
  // Undefined until the riders are listed. A null `id` is nobody, and `again` says
  // the one who was chosen is gone.
  const [chosen, setChosen] = useState<{ id: string | null; again: boolean }>();
  // Undefined is "choose again" and null is "another trip".
  const [eventId, setEventId] = useState<string | null | undefined>(startEventId);
  const [direction, setDirection] = useState(() => startingDirection(startDirection));
  const [seats, setSeats] = useState(1);
  const [pickupAddress, setPickupAddress] = useState("");
  const [pickupNote, setPickupNote] = useState("");
  const [dropoffAddress, setDropoffAddress] = useState("");
  const [dropoffNote, setDropoffNote] = useState("");

  const now = useNow();
  const events = listedEvents(overview?.events ?? [], now);
  const event = events.find((one) => one.id === eventId);
  const riders = ridersToAskFor(overview?.people ?? []);
  // The form never puts one choice in another's place. A rider is picked for the
  // person only when the form opens with just one, and a choice that's gone has to be made again.
  if (overview) {
    if (!chosen && riders.length) setChosen({ id: riders.length === 1 ? riders[0].id : null, again: false });
    else if (chosen?.id && !riders.some((one) => one.id === chosen.id)) setChosen({ id: null, again: true });
    if (eventId && !event) setEventId(undefined);
  }
  const rider = riders.find((one) => one.id === chosen?.id);
  // A trusted adult asks for one seat, with no drop-off details.
  const helped = rider?.actingFor === true;
  // Still an event's direction while the event is being chosen again.
  const going = direction === null ? (eventId === null ? "other" : "to_event") : direction;
  // It follows the event until a time is picked.
  const time = usePickupTime((now) => (eventId === undefined ? null : startingPickup(event, now)));

  const ask = async () => {
    if (!rider || eventId === undefined || !going) return;
    const pickup = time.check();
    if (!pickup) return;
    const input: AskForRideInput = {
      passengerPersonId: rider.id,
      eventId: event?.id,
      direction: going,
      seatsNeeded: helped ? undefined : seats,
      requestedPickupAt: pickup.at,
      pickupAddress: filled(pickupAddress),
      pickupNote: filled(pickupNote),
      dropoffAddress: helped ? undefined : filled(dropoffAddress),
      dropoffNote: helped ? undefined : filled(dropoffNote),
    };
    const worked = await run("ask", input, (key, communityId) => askForRide(input, key, communityId));
    // Someone who has already left the screen isn't moved again.
    if (worked && stillInFront()) router.dismissTo("/rides");
  };

  // Every choice below is held while it's sent. A changed one would be sent as a new
  // request after a lost answer, when the first may have worked.
  return (
    <Screen testID="ask-scroll" top>
      {!overview ? (
        <RidesProblem state={state} onRetry={() => void refresh()} />
      ) : !riders.length ? (
        <Body>{t("nobodyToAsk")}</Body>
      ) : (
        <>
          <PersonPicker riders={riders} value={rider?.id} onChange={(id) => setChosen({ id, again: false })} disabled={busy} />
          {chosen && !chosen.id && !chosen.again ? <Body>{t("chooseRider")}</Body> : null}
          <ErrorText message={chosen?.again ? t("chooseRiderAgain") : null} />
          <Choices
            name="event"
            label={t("eventLabel")}
            options={[
              ...events.map((one) => ({ value: one.id as string | null, label: one.title, detail: eventWhen(one, now) })),
              { value: null, label: t("directionOther"), spoken: t("anotherTripNoEvent") },
            ]}
            value={eventId}
            onChange={(id) => {
              if (id !== eventId) time.restart();
              setEventId(id);
            }}
            disabled={busy}
          />
          <ErrorText message={eventId === undefined ? t("chooseEventAgain") : null} />
          <Choices
            name="direction"
            label={t("directionLabel")}
            options={DIRECTIONS.map((value) => ({
              value,
              label: directionLabel(value),
              spoken: value === "other" ? t("anotherTripDirection") : undefined,
            }))}
            value={going}
            onChange={setDirection}
            disabled={busy}
          />
          {going ? null : <Body>{t("chooseDirection")}</Body>}
          {helped ? null : (
            <Choices
              name="seats"
              label={t("seatsLabel")}
              options={seatOptions()}
              value={seats}
              onChange={setSeats}
              disabled={busy}
            />
          )}
          <PickupTime {...time.field} disabled={busy} />
          <Field
            label={t("pickupAddress")}
            value={pickupAddress}
            onChangeText={setPickupAddress}
            editable={!busy}
            maxLength={300}
            autoCorrect={false}
            spellCheck={false}
          />
          <Private />
          <Field label={t("pickupNote")} value={pickupNote} onChangeText={setPickupNote} editable={!busy} maxLength={500} />
          {helped ? null : (
            <>
              <Field
                label={t("dropoffAddress")}
                value={dropoffAddress}
                onChangeText={setDropoffAddress}
                editable={!busy}
                maxLength={300}
                autoCorrect={false}
                spellCheck={false}
              />
              <Private />
              <Field label={t("dropoffNote")} value={dropoffNote} onChangeText={setDropoffNote} editable={!busy} maxLength={500} />
            </>
          )}
          <ErrorText message={time.passed ? t("pickupTimePassed") : words} />
          <Busy busy={busy} />
          <Button
            label={t("askForRide")}
            onPress={() => void ask()}
            disabled={busy || !rider || eventId === undefined || !going}
          />
        </>
      )}
    </Screen>
  );
}

export default function Ask() {
  const { status, communityId } = useSession();
  const { eventId, event, direction } = useLocalSearchParams<{ eventId?: string; event?: string; direction?: string }>();
  return status === "signedIn" ? (
    <AskForm key={communityId} startEventId={startingEvent(eventId, event)} startDirection={direction} />
  ) : null;
}

const styles = StyleSheet.create({
  note: { fontSize: 15, marginTop: -8 },
});
