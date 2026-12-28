// One ride the person drives now: who is on it, who is in, and Check Off for a rider
// with no pass to scan, or Verify Pickup for one who needs a pass, when
// the ride's check covers them. Check Off asks first, in the rider's own row.
import { useEffect } from "react";
import { AccessibilityInfo, StyleSheet, Text, View } from "react-native";

import type { RidePassRidersResponse } from "../../api/types";
import { mustVerify } from "../../pass/rides";
import { rideWhen, statusLabel } from "../../rides/format";
import { t, type StringKey } from "../../strings";
import { Card } from "../rides/Card";
import { Body, Button, useColors } from "../ui";
import { VerifyPickup } from "./VerifyPickup";

type Drive = RidePassRidersResponse["rides"][number];
type Rider = Drive["riders"][number];

const standing = ({ checkedInAt, needsPass }: Rider): StringKey =>
  checkedInAt ? "riderCheckedIn" : needsPass ? "riderNeedsPass" : "riderWaiting";

type Props = {
  ride: Drive;
  /** The one rider its pickup check covers, when this driver is offered it. */
  coveredRider: string | null;
  /** A check-in is out. */
  busy: boolean;
  /** The rider on this ride whose row is asking, if one is. */
  askingAbout: string | null;
  /** The question has only just appeared, so Yes can't be pressed yet. */
  justAsked: boolean;
  /** A tap on Check Off, which only asks. */
  onAsk: (personId: string) => void;
  onNotNow: () => void;
  /** Called once the driver has said yes. */
  onCheckOff: (personId: string) => void;
};

/** In place of the rider's name and button. Read out by VoiceOver, as an alert would be. */
function CheckOffQuestion({ name, hold, onYes, onNotNow }: { name: string; hold: boolean; onYes: () => void; onNotNow: () => void }) {
  const colors = useColors();
  const question = t("checkOffTitle").replace("{name}", () => name);
  const words = `${question} ${t("checkOffText")}`;
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(words);
  }, [words]);
  return (
    <>
      <Text style={[styles.name, { color: colors.title }]}>{question}</Text>
      <Text style={[styles.standing, { color: colors.body }]}>{t("checkOffText")}</Text>
      <Button label={t("yesCheckOff")} onPress={onYes} disabled={hold} />
      <Button label={t("notNow")} onPress={onNotNow} plain />
    </>
  );
}

export function RidersCard({ ride, coveredRider, busy, askingAbout, justAsked, onAsk, onNotNow, onCheckOff }: Props) {
  const colors = useColors();
  const { rideId, status, title, pickupAt, eventStartsAt, eventAllDay, riders } = ride;
  // The server checks nobody in before On My Way.
  const tooSoon = status === "confirmed";

  const canCheckOff = ({ checkedInAt, needsPass }: Rider) => !checkedInAt && !needsPass && !tooSoon;

  return (
    <Card title={title} lines={[rideWhen({ scheduledPickupAt: pickupAt, eventStartsAt, eventAllDay }), statusLabel(status)]}>
      {tooSoon ? <Body>{t("tapOnMyWayFirst")}</Body> : null}
      {riders.map((rider) => (
        <View key={rider.personId} style={styles.rider}>
          {canCheckOff(rider) && rider.personId === askingAbout ? (
            <CheckOffQuestion name={rider.name} hold={justAsked} onYes={() => onCheckOff(rider.personId)} onNotNow={onNotNow} />
          ) : (
            <>
              <Text style={[styles.name, { color: colors.title }]}>{rider.name}</Text>
              <Text style={[styles.standing, { color: colors.body }]}>{t(standing(rider))}</Text>
              {canCheckOff(rider) ? (
                <Button
                  label={t("checkOff")}
                  accessibilityLabel={t("checkOffNamed").replace("{name}", () => rider.name)}
                  onPress={() => onAsk(rider.personId)}
                  disabled={busy}
                />
              ) : null}
            </>
          )}
          {rider.personId === coveredRider && mustVerify(rider) ? <VerifyPickup rideId={rideId} name={rider.name} /> : null}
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
