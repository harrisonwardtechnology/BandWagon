// A carpool someone else in the community is driving. With room, a family asks for
// a ride the usual way, because the waitlist route refuses a carpool with open
// seats. A full one takes a place in line, unless the community has that off.
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import type { RideOverview } from "../../api/types";
import { joinWaitlist } from "../../rides/api";
import { directionLabel, rideWhen } from "../../rides/format";
import type { Line } from "../../rides/useWaitlistActions";
import { t } from "../../strings";
import { Body, Busy, Button, ErrorText } from "../ui";
import { Card } from "./Card";
import { PersonPicker } from "./PersonPicker";

type Carpool = RideOverview["carpools"][number];

type Props = {
  carpool: Carpool;
  /** The upcoming ones. */
  events: RideOverview["events"];
  people: RideOverview["people"];
  waitlists: RideOverview["waitlists"];
  line: Line;
};

const seatsLeft = (seats: number) => t(seats === 1 ? "oneSeatLeft" : "manySeatsLeft").replace("{count}", String(seats));

const inLine = (count: number) => (count ? t("someInLine").replace("{count}", String(count)) : t("noneInLine"));

/** Opens the ask form, on the carpool's event when it can tell which one that is. */
function AskButton({ carpool, events }: Pick<Props, "carpool" | "events">) {
  // A carpool names its event and its start, and not its ID.
  const matches = events.filter((one) => one.title === carpool.eventTitle && one.startsAt === carpool.eventStartsAt);
  const event = matches.length === 1 ? matches[0] : null;
  return (
    <Button
      label={t("askForRide")}
      accessibilityLabel={event ? t("askForRideTo").replace("{event}", () => event.title) : undefined}
      onPress={() => router.push({ pathname: "/rides/ask", params: event ? { eventId: event.id } : {} })}
    />
  );
}

/** A place in line is only for the person's own family, never a child they help. */
function JoinLine({ carpool, people, waitlists, line }: Omit<Props, "events">) {
  const [chosen, setChosen] = useState<string>();
  const family = people.filter((person) => !person.actingFor);
  const waiting = waitlists
    .filter(({ rideId, status }) => rideId === carpool.rideId && (status === "waiting" || status === "offered"))
    .map((entry) => entry.passengerPersonId);
  const free = family.filter((person) => !waiting.includes(person.id));
  // A family of one has nothing to choose. In any other, nobody is chosen for them.
  const rider = family.length === 1 ? free[0] : free.find((person) => person.id === chosen);

  if (!family.length) return null;
  if (!free.length) return <Body>{t("alreadyInLine")}</Body>;

  const join = () => {
    if (!rider) return;
    line.send(`join:${carpool.rideId}`, { passengerPersonId: rider.id }, (key, communityId) =>
      joinWaitlist(carpool.rideId, rider.id, key, communityId),
    );
  };

  return (
    <>
      {family.length > 1 ? <PersonPicker riders={free} value={rider?.id} onChange={setChosen} /> : null}
      {rider ? null : <Body>{t("chooseRider")}</Body>}
      <Button
        label={t("joinWaitlist")}
        accessibilityLabel={t("joinWaitlistFor").replace("{event}", () => carpool.eventTitle ?? t("rideWithoutEvent"))}
        onPress={join}
        disabled={line.busy || !rider}
      />
    </>
  );
}

export function CarpoolRow({ carpool, events, people, waitlists, line }: Props) {
  const { rideId, eventTitle, direction, pickupArea, remainingSeats, waitlistLength, waitlistsEnabled } = carpool;
  const full = remainingSeats <= 0;
  return (
    <View testID={`carpool-${rideId}`}>
      <Card
        title={eventTitle ?? t("rideWithoutEvent")}
        lines={[
          rideWhen(carpool),
          directionLabel(direction),
          pickupArea && t("pickupAreaLine").replace("{area}", () => pickupArea),
          full ? t("carpoolFull") : seatsLeft(remainingSeats),
          full && waitlistsEnabled ? inLine(waitlistLength) : null,
        ]}
      >
        {full ? null : <AskButton carpool={carpool} events={events} />}
        {full && waitlistsEnabled ? (
          <JoinLine carpool={carpool} people={people} waitlists={waitlists} line={line} />
        ) : null}
        <Busy busy={line.sending} />
        <ErrorText message={line.words} />
      </Card>
    </View>
  );
}
