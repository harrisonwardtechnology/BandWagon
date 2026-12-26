// The family's side of the Rides tab: events to ask about, requests and rides.
import { router } from "expo-router";

import type { RideOverview } from "../../api/types";
import { isWaiting, upcomingEvents } from "../../home/dashboard";
import { rideInstant } from "../../rides/format";
import { t } from "../../strings";
import { Body, Button } from "../ui";
import { Heading } from "./Card";
import { EventRow } from "./EventRow";
import { RequestCard } from "./RequestCard";
import { openRide, RideCard } from "./RideCard";

type Ride = RideOverview["rides"][number];

const OVER: Ride["status"][] = ["completed", "cancelled", "no_show"];

export const isOver = (ride: Ride) => OVER.includes(ride.status);

/** What's still to come, the soonest first, then what's over, the newest first. */
export function inOrder(rides: Ride[]): Ride[] {
  const time = (ride: Ride) => rideInstant(ride)?.getTime() ?? 0;
  return [...rides].sort(
    (a, b) => Number(isOver(a)) - Number(isOver(b)) || (isOver(a) ? time(b) - time(a) : time(a) - time(b)),
  );
}

export function MyRides({ overview }: { overview: RideOverview }) {
  const { people, rides } = overview;
  const events = upcomingEvents(overview.events);
  const helped = new Set(people.filter((person) => person.actingFor).map((person) => person.id));
  const requests = overview.requests.filter(isWaiting);
  // A matched request shows as its ride. The server only sends a helped child's
  // when there's no ride to show, so it goes with the rides instead.
  const matched = overview.requests.filter(
    ({ status, passengerPersonId }) => status === "matched" && helped.has(passengerPersonId),
  );
  const open = (id: string) => router.push({ pathname: "/rides/request/[id]", params: { id } });

  return (
    <>
      <Heading>{t("upcomingEvents")}</Heading>
      {events.length ? null : <Body>{t("noEvents")}</Body>}
      {events.map((event) => (
        <EventRow
          key={event.id}
          event={event}
          onPress={() => router.push({ pathname: "/rides/ask", params: { eventId: event.id } })}
        />
      ))}
      <Button label={t("askForRide")} onPress={() => router.push("/rides/ask")} />

      <Heading>{t("requestsTitle")}</Heading>
      {requests.length ? null : <Body>{t("noRequests")}</Body>}
      {requests.map((request) => (
        <RequestCard key={request.id} request={request} events={overview.events} onPress={() => open(request.id)} />
      ))}

      <Heading>{t("ridesTitle")}</Heading>
      {rides.length || matched.length ? null : <Body>{t("noRides")}</Body>}
      {matched.map((request) => (
        <RequestCard key={request.id} request={request} events={overview.events} onPress={() => open(request.id)} />
      ))}
      {inOrder(rides).map((ride) => (
        <RideCard key={ride.id} ride={ride} onPress={() => openRide(ride.id)} />
      ))}
    </>
  );
}
