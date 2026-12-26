// An exact pickup or drop-off address, shown only after a tap. The server records
// every look. The address is held here and nowhere else, and only while the person
// is looking at it: leaving the screen or the app drops it, and so does an answer
// that comes too late. The screen draws this only while signed in and by community,
// so a lock or another community drops it too.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Alert, AppState, Linking, type HostInstance } from "react-native";

import { actionMessage } from "../../account/message";
import type { LocationViewResponse } from "../../api/types";
import { useFailureWords } from "../../reporting/useFailureWords";
import { viewLocation } from "../../rides/api";
import { appleMapsUrl, GOOGLE_MAPS_APP, googleMapsUrl } from "../../rides/maps";
import { newKey } from "../../rides/useKeyedAction";
import { useSession } from "../../session/SessionProvider";
import { sessionPass } from "../../session/store";
import { t } from "../../strings";
import { Busy, Button, ErrorText } from "../ui";
import { Card } from "./Card";

async function openMap(link: (address: string) => string, address: string) {
  try {
    await Linking.openURL(link(address));
  } catch {
    // The error holds the link, and so the address. It must never reach a report.
    Alert.alert(t("somethingWentWrong"));
  }
}

function MapButtons({ address }: { address: string }) {
  const [google, setGoogle] = useState(false);
  useEffect(() => {
    let drawn = true;
    Linking.canOpenURL(GOOGLE_MAPS_APP).then(
      (there) => {
        if (drawn) setGoogle(there);
      },
      () => {},
    );
    return () => {
      drawn = false;
    };
  }, []);
  return (
    <>
      <Button label={t("openInAppleMaps")} onPress={() => void openMap(appleMapsUrl, address)} />
      {google ? <Button label={t("openInGoogleMaps")} onPress={() => void openMap(googleMapsUrl, address)} plain /> : null}
    </>
  );
}

const PLACES = {
  pickup: { show: "showPickupAddress", title: "pickupAddress" },
  dropoff: { show: "showDropoffAddress", title: "dropoffAddress" },
} as const;

/** VoiceOver moves to the title, since the button it was on has gone. The address is only read if the person moves on to it. */
function ShownAddress({ title, location }: { title: string; location: LocationViewResponse["location"] }) {
  const heading = useRef<HostInstance>(null);
  useEffect(() => {
    if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
  }, []);
  return (
    <Card title={title} titleRef={heading} lines={[location.label, location.address]}>
      <MapButtons address={location.address} />
    </Card>
  );
}

type Props = { place: keyof typeof PLACES; locationId: string; rideId: string };

/** Give it the location ID as its `key`, so another place never shows this one's address. */
export function AddressReveal({ place, locationId, rideId }: Props) {
  const { communityId } = useSession();
  const failureWords = useFailureWords();
  const [shown, setShown] = useState<LocationViewResponse["location"] | null>(null);
  const [asking, setAsking] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  /** Goes up whenever the person stops looking, so an answer for before is dropped. */
  const looks = useRef(0);

  const forget = useCallback(() => {
    looks.current += 1;
    setShown(null);
    setAsking(false);
    setWords(null);
  }, []);

  // Runs `forget` when the screen loses focus and when it closes.
  useFocusEffect(useCallback(() => forget, [forget]));

  // With the lock on or off, so the app switcher's picture never has the address.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") forget();
    });
    return () => subscription.remove();
  }, [forget]);

  const reveal = async () => {
    const mine = ++looks.current;
    const stillOpen = sessionPass();
    const mayShow = () => mine === looks.current && stillOpen();
    setWords(null);
    setAsking(true);
    try {
      // Not useKeyedAction(): every tap is a new look with a new key, and a look says
      // nothing about whether a ride action that failed was made.
      const { location } = await viewLocation(locationId, rideId, newKey(), communityId);
      if (mayShow()) setShown(location);
    } catch (error) {
      if (mayShow()) setWords(failureWords(error, actionMessage));
    } finally {
      if (mine === looks.current) setAsking(false);
    }
  };

  if (shown) return <ShownAddress title={t(PLACES[place].title)} location={shown} />;
  return (
    <>
      <Button label={t(PLACES[place].show)} onPress={() => void reveal()} disabled={asking} plain />
      <Busy busy={asking} />
      <ErrorText message={words} />
    </>
  );
}
