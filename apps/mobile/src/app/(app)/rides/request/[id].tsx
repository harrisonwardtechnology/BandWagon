// One ride request: its offers, and a guardian's yes or no while it waits for one.
import { router, useLocalSearchParams } from "expo-router";
import { Alert } from "react-native";

import { Heading } from "../../../../components/rides/Card";
import { OfferRow } from "../../../../components/rides/OfferRow";
import { RequestCard } from "../../../../components/rides/RequestCard";
import { RidesProblem } from "../../../../components/rides/RidesProblem";
import { Body, Busy, Button, ErrorText, Screen } from "../../../../components/ui";
import { acceptOffer, decideRequest } from "../../../../rides/api";
import { useRides } from "../../../../rides/store";
import { useRideAction } from "../../../../rides/useRideAction";
import { useStillInFront } from "../../../../rides/useStillInFront";
import { sessionPass } from "../../../../session/store";
import { t } from "../../../../strings";

export default function RideRequest() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const stillInFront = useStillInFront();
  const { overview, state, refresh } = useRides();
  const { run, busy, words } = useRideAction();
  const request = overview?.requests.find((one) => one.id === id);
  const rider = overview?.people.find((one) => one.id === request?.passengerPersonId);
  // For a helped child, accepting goes with being allowed to ask for their rides.
  const mayAccept = !rider?.actingFor || rider.mayDo.includes("request_rides");

  const backToList = (worked: boolean) => {
    if (worked && stillInFront()) router.dismissTo("/rides");
  };

  const accept = async (offerId: string) =>
    backToList(
      await run(`accept:${offerId}`, undefined, (key, communityId) => acceptOffer(id, offerId, key, communityId)),
    );

  const decide = async (approve: boolean) => {
    const worked = await run(`decide:${id}`, { approve }, (key, communityId) =>
      decideRequest(id, approve, key, communityId),
    );
    // A declined request is over. An approved one is still worth looking at.
    if (!approve) backToList(worked);
  };

  // Declining cancels the request, and there's no taking it back in the app.
  const askToDecline = () => {
    // An alert stays up through a lock, and then its button must do nothing.
    const stillOpen = sessionPass();
    Alert.alert(t("declineTitle"), undefined, [
      { text: t("keepIt"), style: "cancel" },
      {
        text: t("decline"),
        style: "destructive",
        onPress: () => {
          if (stillOpen()) void decide(false);
        },
      },
    ]);
  };

  return (
    <Screen testID="request-scroll" top>
      {!overview ? <RidesProblem state={state} onRetry={() => void refresh()} /> : null}
      {overview && !request ? <Body>{t("requestGone")}</Body> : null}
      {request ? (
        <>
          <RequestCard request={request} />
          {request.needsApproval ? (
            <>
              <Button label={t("approve")} onPress={() => void decide(true)} disabled={busy} />
              <Button label={t("notThisTime")} onPress={askToDecline} disabled={busy} plain />
            </>
          ) : null}
          <Heading>{t("offersTitle")}</Heading>
          {request.offers.length ? null : <Body>{t("noOffers")}</Body>}
          {request.offers.map((offer) => (
            <OfferRow
              key={offer.id}
              offer={offer}
              onAccept={offer.status === "offered" && mayAccept ? () => void accept(offer.id) : undefined}
              busy={busy}
            />
          ))}
        </>
      ) : null}
      <Busy busy={busy} />
      <ErrorText message={words} />
    </Screen>
  );
}
