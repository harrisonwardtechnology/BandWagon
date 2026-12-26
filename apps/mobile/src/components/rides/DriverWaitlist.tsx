// Who is waiting for a seat in the driver's carpool, as the server names them.
// There's nothing for the driver to do here: an open seat is offered by itself.
import type { RideOverview } from "../../api/types";
import { t } from "../../strings";
import { Card, Heading } from "./Card";
import { seatsText } from "./RequestCard";

type Waiting = NonNullable<RideOverview["rides"][number]["waitlist"]>;

export function DriverWaitlist({ waitlist }: { waitlist: Waiting }) {
  return (
    <>
      <Heading>{t("driverWaitingTitle")}</Heading>
      {waitlist.map(({ id, passengerName, seatsNeeded, position, pickupArea }) => (
        <Card
          key={id}
          title={passengerName}
          lines={[
            seatsText(seatsNeeded),
            t("numberInLine").replace("{position}", String(position)),
            pickupArea && t("pickupAreaLine").replace("{area}", () => pickupArea),
          ]}
        />
      ))}
    </>
  );
}
