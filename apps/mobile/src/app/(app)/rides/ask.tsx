// Asking for a ride. What's typed lives in this screen only, so it's gone when the
// screen closes, the app locks or another community is picked.
import DateTimePicker from "@react-native-community/datetimepicker";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text } from "react-native";

import { Choices } from "../../../components/rides/Choices";
import { PersonPicker, ridersToAskFor } from "../../../components/rides/PersonPicker";
import { seatsText } from "../../../components/rides/RequestCard";
import { RidesProblem } from "../../../components/rides/RidesProblem";
import { Body, Busy, Button, ErrorText, Field, Screen, useColors } from "../../../components/ui";
import { upcomingEvents } from "../../../home/dashboard";
import { askForRide, type AskForRideInput } from "../../../rides/api";
import { directionLabel, rideDayAndTime } from "../../../rides/format";
import { pickupIso, startingPickup } from "../../../rides/pickupTime";
import { useRides } from "../../../rides/store";
import { useRideAction } from "../../../rides/useRideAction";
import { useSession } from "../../../session/SessionProvider";
import { t } from "../../../strings";

const DIRECTIONS = ["to_event", "from_event", "round_trip", "other"] as const;
const SEATS = [1, 2, 3, 4, 5, 6, 7, 8];

/** What's typed, or nothing when it's empty. */
const filled = (text: string) => text.trim() || undefined;

/** Under an address, which is sent once and never shown again. */
function Private() {
  return <Text style={[styles.note, { color: useColors().body }]}>{t("addressPrivate")}</Text>;
}

function AskForm({ startEventId }: { startEventId: string | null }) {
  const navigation = useNavigation();
  const { overview, state, refresh } = useRides();
  const { run, busy, words } = useRideAction();
  // For both, undefined is the start for a rider and "choose again" for an event.
  // Null is "choose again" for a rider and "another trip" for an event.
  const [riderId, setRiderId] = useState<string | null | undefined>(undefined);
  const [eventId, setEventId] = useState<string | null | undefined>(startEventId);
  const [direction, setDirection] = useState<AskForRideInput["direction"] | null>(null);
  const [seats, setSeats] = useState(1);
  const [timed, setTimed] = useState(false);
  /** Null until one is picked, and until then the picker follows the event. */
  const [picked, setPicked] = useState<Date | null>(null);
  const [pickupAddress, setPickupAddress] = useState("");
  const [pickupNote, setPickupNote] = useState("");
  const [dropoffAddress, setDropoffAddress] = useState("");
  const [dropoffNote, setDropoffNote] = useState("");
  const [passed, setPassed] = useState(false);
  const colors = useColors();

  const events = upcomingEvents(overview?.events ?? []);
  const event = events.find((one) => one.id === eventId);
  const riders = ridersToAskFor(overview?.people ?? []);
  // The form never puts one choice in another's place. A rider is picked for the
  // person only when the form opens, and a choice that's gone has to be made again.
  if (overview) {
    if (riderId === undefined && riders.length) setRiderId(riders[0].id);
    else if (riderId && !riders.some((one) => one.id === riderId)) setRiderId(null);
    if (eventId && !event) setEventId(undefined);
  }
  const rider = riders.find((one) => one.id === riderId);
  // A trusted adult asks for one seat, with no drop-off details.
  const helped = rider?.actingFor === true;
  // Still an event's direction while the event is being chosen again.
  const going = direction ?? (eventId === null ? "other" : "to_event");
  const pickup = timed ? (picked ?? (eventId === undefined ? null : startingPickup(event))) : null;

  const ask = async () => {
    if (!rider || eventId === undefined) return;
    const requestedPickupAt = pickup ? pickupIso(pickup) : undefined;
    if (requestedPickupAt && requestedPickupAt < pickupIso(new Date())) return setPassed(true);
    setPassed(false);
    const input: AskForRideInput = {
      passengerPersonId: rider.id,
      eventId: event?.id,
      direction: going,
      seatsNeeded: helped ? undefined : seats,
      requestedPickupAt,
      pickupAddress: filled(pickupAddress),
      pickupNote: filled(pickupNote),
      dropoffAddress: helped ? undefined : filled(dropoffAddress),
      dropoffNote: helped ? undefined : filled(dropoffNote),
    };
    const worked = await run("ask", input, (key, communityId) => askForRide(input, key, communityId));
    // Someone who has already left the screen isn't moved again.
    if (worked && navigation.isFocused()) router.dismissTo("/rides");
  };

  return (
    <Screen testID="ask-scroll" top>
      {!overview ? (
        <RidesProblem state={state} onRetry={() => void refresh()} />
      ) : !riders.length ? (
        <Body>{t("nobodyToAsk")}</Body>
      ) : (
        <>
          <PersonPicker riders={riders} value={rider?.id} onChange={setRiderId} />
          <ErrorText message={riderId === null ? t("chooseRiderAgain") : null} />
          <Choices
            name="event"
            label={t("eventLabel")}
            options={[
              ...events.map((one) => ({ value: one.id as string | null, label: one.title })),
              { value: null, label: t("directionOther"), spoken: t("anotherTripNoEvent") },
            ]}
            value={eventId}
            onChange={(id) => {
              setPassed(false);
              setEventId(id);
            }}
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
          />
          {helped ? null : (
            <Choices
              name="seats"
              label={t("seatsLabel")}
              options={SEATS.map((value) => ({ value, label: String(value), spoken: seatsText(value) }))}
              value={seats}
              onChange={setSeats}
            />
          )}
          {!timed ? (
            <Button label={t("addPickupTime")} onPress={() => setTimed(true)} plain />
          ) : pickup ? (
            <>
              <Body>{rideDayAndTime(pickup.toISOString())}</Body>
              <DateTimePicker
                accessibilityLabel={t("pickupTime")}
                mode="datetime"
                display="inline"
                value={pickup}
                minimumDate={new Date()}
                accentColor={colors.accent}
                onValueChange={(_change, at) => {
                  setPassed(false);
                  setPicked(at);
                }}
              />
              <Button
                label={t("removePickupTime")}
                onPress={() => {
                  setPassed(false);
                  setTimed(false);
                  setPicked(null);
                }}
                plain
              />
            </>
          ) : null}
          <Field
            label={t("pickupAddress")}
            value={pickupAddress}
            onChangeText={setPickupAddress}
            maxLength={300}
            autoCorrect={false}
            spellCheck={false}
          />
          <Private />
          <Field label={t("pickupNote")} value={pickupNote} onChangeText={setPickupNote} maxLength={500} />
          {helped ? null : (
            <>
              <Field
                label={t("dropoffAddress")}
                value={dropoffAddress}
                onChangeText={setDropoffAddress}
                maxLength={300}
                autoCorrect={false}
                spellCheck={false}
              />
              <Private />
              <Field label={t("dropoffNote")} value={dropoffNote} onChangeText={setDropoffNote} maxLength={500} />
            </>
          )}
          <ErrorText message={passed ? t("pickupTimePassed") : words} />
          <Busy busy={busy} />
          <Button
            label={t("askForRide")}
            onPress={() => void ask()}
            disabled={busy || !rider || eventId === undefined}
          />
        </>
      )}
    </Screen>
  );
}

export default function Ask() {
  const { status, communityId } = useSession();
  const { eventId } = useLocalSearchParams<{ eventId?: string }>();
  return status === "signedIn" ? <AskForm key={communityId} startEventId={eventId ?? null} /> : null;
}

const styles = StyleSheet.create({
  note: { fontSize: 15, marginTop: -8 },
});
