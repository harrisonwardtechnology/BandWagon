// One ride the person drives now: who is on it, who is in, and Check Off for a rider
// with no pass to scan, or Verify Pickup for one who needs a pass and has none.
import { StyleSheet, Text, View } from "react-native";

import type { RidePassRidersResponse } from "../../api/types";
import { usePickupCheckOffered } from "../../pass/usePickupCheck";
import { rideWhen, statusLabel } from "../../rides/format";
import { t, type StringKey } from "../../strings";
import { Card } from "../rides/Card";
import { confirmFirst } from "../rides/confirm";
import { Body, Button, useColors } from "../ui";
import { VerifyPickup } from "./VerifyPickup";

type Drive = RidePassRidersResponse["rides"][number];
type Rider = Drive["riders"][number];

const standing = ({ checkedInAt, needsPass }: Rider): StringKey =>
  checkedInAt ? "riderCheckedIn" : needsPass ? "riderNeedsPass" : "riderWaiting";

/** Only the check or their own pass will do for them. */
const mustVerify = ({ checkedInAt, needsPass }: Rider) => needsPass && !checkedInAt;

type Props = {
  ride: Drive;
  /** A check-in is out. */
  busy: boolean;
  /** Called once the driver has said yes. */
  onCheckOff: (rideId: string, personId: string) => void;
};

export function RidersCard({ ride, busy, onCheckOff }: Props) {
  const colors = useColors();
  const { rideId, status, title, pickupAt, eventStartsAt, eventAllDay, riders } = ride;
  // The server checks nobody in before On My Way.
  const tooSoon = status === "confirmed";

  // The check is the ride's, so one answer does for all of its riders.
  const verifyOffered = usePickupCheckOffered(rideId, status, riders.some(mustVerify));

  const ask = ({ personId, name }: Rider) =>
    confirmFirst("checkOffTitle", "cancel", "checkOff", () => onCheckOff(rideId, personId), {
      name,
      message: "checkOffText",
    });

  return (
    <Card title={title} lines={[rideWhen({ scheduledPickupAt: pickupAt, eventStartsAt, eventAllDay }), statusLabel(status)]}>
      {tooSoon ? <Body>{t("tapOnMyWayFirst")}</Body> : null}
      {riders.map((rider) => (
        <View key={rider.personId} style={styles.rider}>
          <Text style={[styles.name, { color: colors.title }]}>{rider.name}</Text>
          <Text style={[styles.standing, { color: colors.body }]}>{t(standing(rider))}</Text>
          {rider.checkedInAt || rider.needsPass || tooSoon ? null : (
            <Button
              label={t("checkOff")}
              accessibilityLabel={t("checkOffNamed").replace("{name}", () => rider.name)}
              onPress={() => ask(rider)}
              disabled={busy}
            />
          )}
          {verifyOffered && mustVerify(rider) ? <VerifyPickup rideId={rideId} name={rider.name} /> : null}
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  rider: { gap: 4, marginTop: 12 },
  name: { fontSize: 17, fontWeight: "600" },
  standing: { fontSize: 17 },
});
