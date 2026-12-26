// The family's side of the Rides tab: events to ask about, requests and rides.
import { router } from "expo-router";

import type { RideOverview } from "../../api/types";
import { rideAt, upcomingEvents } from "../../home/dashboard";
import { t } from "../../strings";
import { Body, Button } from "../ui";
import { Heading } from "./Card";
import { EventRow } from "./EventRow";
import { RequestCard } from "./RequestCard";
import { RideCard } from "./RideCard";

type Ride = RideOverview["rides"][number];

const OVER: Ride["status"][] = ["completed", "cancelled", "no_show"];

/** What's still to come, the soonest first, then what's over, the newest first. */
function inOrder(rides: Ride[]): Ride[] {
  const time = (ride: Ride) => Date.parse(rideAt(ride) ?? "") || 0;
  const over = (ride: Ride) => OVER.includes(ride.status);
  return [...rides].sort(
    (a, b) => Number(over(a)) - Number(over(b)) || (over(a) ? time(b) - time(a) : time(a) - time(b)),
  );
}

export function MyRides({ overview }: { overview: RideOverview }) {
  const { people, rides } = overview;
  const events = upcomingEvents(overview.events);
  const helped = new Set(people.filter((person) => person.actingFor).map((person) => person.id));
  // A matched request is a ride by now. For a helped child the server only sends one that has no ride to show.
  const requests = overview.requests.filter(
    ({ status, passengerPersonId }) =>
      status === "draft" ||
      status === "pending_approval" ||
      status === "open" ||
      (status === "matched" && helped.has(passengerPersonId)),
  );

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
        <RequestCard
          key={request.id}
          request={request}
          onPress={() => router.push({ pathname: "/rides/request/[id]", params: { id: request.id } })}
        />
      ))}

      <Heading>{t("ridesTitle")}</Heading>
      {rides.length ? null : <Body>{t("noRides")}</Body>}
      {inOrder(rides).map((ride) => (
        <RideCard key={ride.id} ride={ride} />
      ))}
    </>
  );
}
