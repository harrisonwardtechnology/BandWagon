// Asking for a ride. What's typed lives in this screen only, so it's gone when the
// screen closes, the app locks or another community is picked.
import DateTimePicker from "@react-native-community/datetimepicker";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text } from "react-native";

import { Choices } from "../../../components/rides/Choices";
import { PersonPicker, ridersToAskFor } from "../../../components/rides/PersonPicker";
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
  const [riderId, setRiderId] = useState<string | null>(null);
  const [eventId, setEventId] = useState(startEventId);
  const [direction, setDirection] = useState<AskForRideInput["direction"] | null>(null);
  const [seats, setSeats] = useState(1);
  const [timed, setTimed] = useState(false);
  /** Null until one is picked, and until then the picker follows the event. */
  const [picked, setPicked] = useState<Date | null>(null);
  const [pickupAddress, setPickupAddress] = useState("");
  const [pickupNote, setPickupNote] = useState("");
  const [dropoffAddress, setDropoffAddress] = useState("");
  const [dropoffNote, setDropoffNote] = useState("");
  const colors = useColors();

  const events = upcomingEvents(overview?.events ?? []);
  const event = events.find((one) => one.id === eventId);
  const riders = ridersToAskFor(overview?.people ?? []);
  const rider = riders.find((one) => one.id === riderId) ?? riders[0];
  // A trusted adult asks for one seat, with no drop-off details.
  const helped = rider?.actingFor === true;
  const going = direction ?? (event ? "to_event" : "other");
  const pickup = timed ? (picked ?? startingPickup(event)) : null;

  const ask = async () => {
    if (!rider) return;
    const input: AskForRideInput = {
      passengerPersonId: rider.id,
      eventId: event?.id,
      direction: going,
      seatsNeeded: helped ? undefined : seats,
      requestedPickupAt: pickup ? pickupIso(pickup) : undefined,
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
      ) : !rider ? (
        <Body>{t("nobodyToAsk")}</Body>
      ) : (
        <>
          <PersonPicker riders={riders} value={rider.id} onChange={setRiderId} />
          <Choices
            name="event"
            label={t("eventLabel")}
            options={[
              ...events.map((one) => ({ value: one.id as string | null, label: one.title })),
              { value: null, label: t("directionOther") },
            ]}
            value={event?.id ?? null}
            onChange={setEventId}
          />
          <Choices
            name="direction"
            label={t("directionLabel")}
            options={DIRECTIONS.map((value) => ({ value, label: directionLabel(value) }))}
            value={going}
            onChange={setDirection}
          />
          {helped ? null : (
            <Choices
              name="seats"
              label={t("seatsLabel")}
              options={SEATS.map((value) => ({ value, label: String(value) }))}
              value={seats}
              onChange={setSeats}
            />
          )}
          {pickup ? (
            <>
              <Body>{rideDayAndTime(pickup.toISOString())}</Body>
              <DateTimePicker
                accessibilityLabel={t("pickupTime")}
                mode="datetime"
                display="inline"
                value={pickup}
                accentColor={colors.accent}
                onValueChange={(_change, at) => setPicked(at)}
              />
              <Button
                label={t("removePickupTime")}
                onPress={() => {
                  setTimed(false);
                  setPicked(null);
                }}
                plain
              />
            </>
          ) : (
            <Button label={t("addPickupTime")} onPress={() => setTimed(true)} plain />
          )}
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
          <ErrorText message={words} />
          <Busy busy={busy} />
          <Button label={t("askForRide")} onPress={() => void ask()} disabled={busy} />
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
