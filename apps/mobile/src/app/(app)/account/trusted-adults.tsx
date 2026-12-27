// Who may act for the household's children, invitations still waiting, and the
// families this person helps. Nothing is kept once the screen closes, and a lock or
// another community takes it away.
import { useRouter } from "expo-router";
import { useEffect, useRef } from "react";

import { useLoad } from "../../../account/useLoad";
import type { TrustedAdultsResponse } from "../../../api/types";
import { Card, Heading } from "../../../components/rides/Card";
import { confirmFirst } from "../../../components/rides/confirm";
import { StateMessage } from "../../../components/StateScreen";
import { InvitationCard } from "../../../components/trusted/InvitationCard";
import { Body, Busy, Button, ErrorText, Screen } from "../../../components/ui";
import { cancelInvitation, leaveFamily, listTrustedAdults, setTrustedAdultStatus } from "../../../rides/api";
import { accessEndLine, mayDoLine, trustedStatusLabel } from "../../../rides/format";
import { useTrustedAction } from "../../../rides/useTrustedAction";
import { useSession } from "../../../session/SessionProvider";
import { useCommunityCheck } from "../../../session/useCommunityCheck";
import { t, type StringKey } from "../../../strings";

type Adult = TrustedAdultsResponse["trustedAdults"][number];
type Family = TrustedAdultsResponse["familiesHelped"][number];

/** For VoiceOver, so each button says whom it is about. */
const named = (key: StringKey, name: string) => t(key).replace("{name}", () => name);

function childrenLine({ allChildren, childNames }: Adult) {
  if (allChildren) return t("allChildrenChoice");
  return childNames.length ? t("childrenLine").replace("{names}", () => childNames.join(", ")) : t("noChildrenCovered");
}

function TrustedList() {
  const router = useRouter();
  const { communityId } = useSession();
  // The route is about the community in the header, so with none there's nothing to ask.
  const { data, problem, loading, load, put } = useLoad(communityId ? listTrustedAdults : null, { onFocus: true });
  const { run, busy, words } = useTrustedAction();
  const waiting = busy || loading;
  const joined = useCommunityCheck();

  // A write that another screen sent, or this one before it was closed and opened
  // again, may land after the list was read. So it's read again when that one ends.
  const sentHere = useRef(false);
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) {
      if (!sentHere.current) void load();
      sentHere.current = false;
    }
    wasBusy.current = busy;
  }, [busy, load]);

  const send = async (
    action: string,
    body: unknown,
    call: (key: string, communityId: string | null) => Promise<TrustedAdultsResponse>,
  ) => {
    sentHere.current = true;
    const outcome = await run(action, body, call, put);
    // Nothing was sent, so what ends next is somebody else's.
    if (outcome === "busy") sentHere.current = false;
    // After a failure the list may not be true any more, such as when an answer was lost.
    if (outcome === "failed") await load();
  };

  const setStatus = (id: string, status: "active" | "paused" | "revoked") =>
    void send(`trusted:${id}`, { status }, (key, community) => setTrustedAdultStatus(id, status, key, community));

  const adultCard = (adult: Adult) => (
    <Card
      key={adult.id}
      title={adult.name}
      lines={[
        adult.relationshipLabel,
        trustedStatusLabel(adult.status),
        childrenLine(adult),
        mayDoLine(adult.mayDo),
        accessEndLine(adult.endsAt),
      ]}
    >
      {adult.status === "active" || adult.status === "not_started" ? (
        <Button
          label={t("pauseAccess")}
          accessibilityLabel={named("pauseNamed", adult.name)}
          onPress={() => setStatus(adult.id, "paused")}
          disabled={waiting}
        />
      ) : null}
      {adult.status === "paused" ? (
        <Button
          label={t("resumeAccess")}
          accessibilityLabel={named("resumeNamed", adult.name)}
          onPress={() => setStatus(adult.id, "active")}
          disabled={waiting}
        />
      ) : null}
      <Button
        label={t("removeAccess")}
        accessibilityLabel={named("removeNamed", adult.name)}
        onPress={() =>
          confirmFirst("removeTrustedTitle", "keepIt", "removeAccess", () => setStatus(adult.id, "revoked"), {
            name: adult.name,
            message: "removeTrustedText",
          })
        }
        disabled={waiting}
        plain
      />
    </Card>
  );

  const familyCard = (family: Family) => (
    <Card
      key={family.id}
      title={family.householdName}
      lines={[trustedStatusLabel(family.status), mayDoLine(family.mayDo), accessEndLine(family.endsAt)]}
    >
      <Button
        label={t("stopHelping")}
        accessibilityLabel={named("stopHelpingNamed", family.householdName)}
        onPress={() =>
          confirmFirst(
            "stopHelpingTitle",
            "keepIt",
            "stopHelping",
            () => void send(`leave:${family.id}`, undefined, (key, community) => leaveFamily(family.id, key, community)),
            { name: family.householdName, message: "stopHelpingText" },
          )
        }
        disabled={waiting}
        plain
      />
    </Card>
  );

  return (
    <Screen testID="trusted-scroll" top>
      {!communityId ? (
        <StateMessage kind={joined.problem ?? "empty"} onRetry={joined.check} busy={joined.checking} />
      ) : null}
      {problem ? <StateMessage kind={problem} onRetry={() => void load()} busy={loading} /> : <Busy busy={waiting} />}
      <ErrorText message={words} />
      {data?.canManage ? (
        <>
          <Body>{t("trustedAdultsText")}</Body>
          <Button label={t("inviteTrustedAdult")} onPress={() => router.push("/account/invite-trusted-adult")} />
          <Heading>{t("trustedAdults")}</Heading>
          {data.trustedAdults.length ? data.trustedAdults.map(adultCard) : <Body>{t("noTrustedAdults")}</Body>}
          {data.invitations.length ? <Heading>{t("invitationsTitle")}</Heading> : null}
          {data.invitations.map((invitation) => (
            <InvitationCard
              key={invitation.id}
              invitation={invitation}
              busy={waiting}
              onCancel={() =>
                void send(`cancel-invitation:${invitation.id}`, undefined, (key, community) =>
                  cancelInvitation(invitation.id, key, community),
                )
              }
            />
          ))}
        </>
      ) : null}
      {data && !data.canManage ? <Body>{t("managerOnly")}</Body> : null}
      {data?.familiesHelped.length ? (
        <>
          <Heading>{t("familiesTitle")}</Heading>
          {data.familiesHelped.map(familyCard)}
        </>
      ) : null}
    </Screen>
  );
}

export default function TrustedAdults() {
  const { status, communityId } = useSession();
  return status === "signedIn" ? <TrustedList key={communityId} /> : null;
}
