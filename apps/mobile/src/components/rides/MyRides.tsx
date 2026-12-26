// The family's side of the Rides tab: places in line, events to ask about,
// requests, rides, and the carpools others are driving.
import { router } from "expo-router";

import type { RideOverview } from "../../api/types";
import { isWaiting, listedEvents } from "../../home/dashboard";
import { rideInstant } from "../../rides/format";
import { useNow } from "../../rides/useNow";
import { useWaitlistActions } from "../../rides/useWaitlistActions";
import { t } from "../../strings";
import { Body, Button, ErrorText } from "../ui";
import { Heading } from "./Card";
import { CarpoolRow } from "./CarpoolRow";
import { EventRow } from "./EventRow";
import { RequestCard } from "./RequestCard";
import { openRide, RideCard } from "./RideCard";
import { StandbyOffer } from "./StandbyOffer";
import { WaitlistCard } from "./WaitlistCard";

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
  const now = useNow();
  const events = listedEvents(overview.events, now);
  const helped = new Set(people.filter((person) => person.actingFor).map((person) => person.id));
  const requests = overview.requests.filter(isWaiting);
  // A matched request shows as its ride. The server only sends a helped child's
  // when there's no ride to show, so it goes with the rides instead.
  const matched = overview.requests.filter(
    ({ status, passengerPersonId }) => status === "matched" && helped.has(passengerPersonId),
  );
  const { carpools, waitlists } = overview;
  const line = useWaitlistActions(waitlists);
  // A refusal whose card has since gone is still shown, above everything.
  const shown = [...carpools.map((one) => one.rideId), ...waitlists.map((one) => one.id)];
  const open = (id: string) => router.push({ pathname: "/rides/request/[id]", params: { id } });

  return (
    <>
      <ErrorText message={line.goneWords(shown)} />
      {/* First, because an offer of a seat doesn't last. */}
      {waitlists.length ? <Heading>{t("waitlistsTitle")}</Heading> : null}
      {waitlists.map((entry) => {
        const own = line.at(entry.id, entry.standbyOfferExpiresAt);
        return entry.status === "offered" ? (
          <StandbyOffer key={entry.id} entry={entry} line={own} now={now} />
        ) : (
          <WaitlistCard key={entry.id} entry={entry} line={own} />
        );
      })}

      <Heading>{t("upcomingEvents")}</Heading>
      {events.length ? null : <Body>{t("noEvents")}</Body>}
      {events.map((event) => (
        <EventRow
          key={event.id}
          event={event}
          now={now}
          onPress={() => router.push({ pathname: "/rides/ask", params: { eventId: event.id } })}
        />
      ))}
      <Button label={t("askForRide")} onPress={() => router.push("/rides/ask")} />

      <Heading>{t("requestsTitle")}</Heading>
      {requests.length ? null : <Body>{t("noRequests")}</Body>}
      {requests.map((request) => (
        <RequestCard key={request.id} request={request} onPress={() => open(request.id)} />
      ))}

      <Heading>{t("ridesTitle")}</Heading>
      {rides.length || matched.length ? null : <Body>{t("noRides")}</Body>}
      {matched.map((request) => (
        <RequestCard key={request.id} request={request} onPress={() => open(request.id)} />
      ))}
      {inOrder(rides).map((ride) => (
        <RideCard key={ride.id} ride={ride} onPress={() => openRide(ride.id)} />
      ))}

      {carpools.length ? <Heading>{t("carpoolsTitle")}</Heading> : null}
      {carpools.map((carpool) => (
        <CarpoolRow
          key={carpool.rideId}
          carpool={carpool}
          events={events}
          people={people}
          waitlists={waitlists}
          line={line.at(carpool.rideId)}
          // A ride that's only here for a child the person helps has no seat count.
          riding={rides.some((ride) => ride.id === carpool.rideId && ride.remainingSeats !== null)}
        />
      ))}
    </>
  );
}
