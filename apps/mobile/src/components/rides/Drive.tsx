// The Drive side of the Rides tab: the rides this person is driving, then the
// requests in this community that need a driver.
import { router } from "expo-router";

import type { RideOverview } from "../../api/types";
import { isOver } from "../../rides/format";
import { t } from "../../strings";
import { Body } from "../ui";
import { Heading } from "./Card";
import { DriverSetupCard } from "./DriverSetupCard";
import { OpenRequestRow } from "./OpenRequestRow";
import { inOrder } from "./MyRides";
import { openRide, RideCard } from "./RideCard";

export function Drive({ overview }: { overview: RideOverview }) {
  const { driver, openRequests } = overview;
  const drives = inOrder(overview.rides.filter((ride) => ride.role === "driver" && !isOver(ride)));

  return (
    <>
      {/* Someone who has stopped being ready may still have rides to drive. */}
      {driver.ready || drives.length ? (
        <>
          <Heading>{t("drivingTitle")}</Heading>
          {drives.length ? null : <Body>{t("noDrives")}</Body>}
          {drives.map((ride) => (
            <RideCard key={ride.id} ride={ride} onPress={() => openRide(ride.id)} />
          ))}
        </>
      ) : null}
      {driver.ready ? (
        <>
          <Heading>{t("openRequestsTitle")}</Heading>
          {openRequests.length ? null : <Body>{t("noRequests")}</Body>}
          {openRequests.map((request) => (
            <OpenRequestRow
              key={request.id}
              request={request}
              onOffer={() => router.push({ pathname: "/rides/offer/[id]", params: { id: request.id } })}
            />
          ))}
        </>
      ) : (
        <DriverSetupCard setupUrl={driver.setupUrl} />
      )}
    </>
  );
}
