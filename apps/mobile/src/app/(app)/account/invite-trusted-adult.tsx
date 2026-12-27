// Inviting a trusted adult by email. What's typed lives in this screen only, so it's
// gone when the screen closes, the app locks or another community is picked.
import { Stack, useIsFocused, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

import { Choices } from "../../../components/rides/Choices";
import { PickupTime, usePickupTime } from "../../../components/rides/PickupTime";
import { RidesProblem } from "../../../components/rides/RidesProblem";
import { InvitationCard, type Invitation } from "../../../components/trusted/InvitationCard";
import { SwitchRow } from "../../../components/SwitchRow";
import { Body, Busy, Button, ErrorText, Field, Screen, Title } from "../../../components/ui";
import { cancelInvitation, inviteTrustedAdult, type InviteTrustedAdultInput } from "../../../rides/api";
import { dateAndTime } from "../../../rides/format";
import { useRides } from "../../../rides/store";
import { useTrustedAction } from "../../../rides/useTrustedAction";
import { useHoldOpen } from "../../../session/holding";
import { useSession } from "../../../session/SessionProvider";
import { t } from "../../../strings";

const MAY_DO = [
  ["requestRides", "mayRequestRides"],
  ["approveRides", "mayApproveRides"],
  ["viewRideDetails", "mayViewRideDetails"],
  ["receiveNotifications", "mayReceiveAlerts"],
] as const;

const END_WORDS = { add: "addEndDate", label: "accessEndsLabel", remove: "removeEndDate" } as const;

/** Where the end picker starts: far enough off that a stray tap doesn't end access within the hour. */
const inAMonth = (now: Date) => new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

/**
 * What the server answered. `invitation` is the one this call made, when it's still
 * listed. When the email failed, nobody has been told about it.
 */
type Result = { emailSent: boolean; invitation: Invitation | undefined };

function InviteForm() {
  const router = useRouter();
  const { overview, state, refresh } = useRides();
  const { run, busy, words } = useTrustedAction();
  const [email, setEmail] = useState("");
  const [relationship, setRelationship] = useState("");
  // Nothing is chosen for the person: every permission and child is their own tap.
  const [scopes, setScopes] = useState<InviteTrustedAdultInput["scopes"]>({});
  const [childScope, setChildScope] = useState<InviteTrustedAdultInput["childScope"]>();
  const [picked, setPicked] = useState<string[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [cancelled, setCancelled] = useState(false);
  /** The invitation itself is out. Leaving now would lose what came of it. */
  const [sending, setSending] = useState(false);
  // A tapped alert waits for the result to be read too, until Done or the person goes elsewhere.
  const inFront = useIsFocused();
  useHoldOpen(sending || (result !== null && inFront));
  const end = usePickupTime(inAMonth, { mustBeLater: true });

  // Their own children, never one they only help with.
  const children = (overview?.people ?? []).filter((person) => !person.actingFor && !person.isSelf);
  const childIds = children.filter((child) => picked.includes(child.id)).map((child) => child.id);
  const missing = !email.trim()
    ? "needEmail"
    : !Object.values(scopes).some(Boolean)
      ? "needPermission"
      : !childScope
        ? "needChildScope"
        : childScope === "selected" && !childIds.length
          ? "needChild"
          : null;

  const announced = result?.emailSent ? t("invitationSent") : cancelled ? t("invitationCancelled") : null;
  useEffect(() => {
    if (announced) AccessibilityInfo.announceForAccessibility(announced);
  }, [announced]);

  const invite = async () => {
    if (missing || !childScope) return;
    const ends = end.check();
    if (!ends) return;
    const input: InviteTrustedAdultInput = {
      contact: email.trim(),
      relationshipLabel: relationship.trim() || undefined,
      // Only what's switched on.
      scopes: Object.fromEntries(Object.entries(scopes).filter(([, on]) => on)),
      childScope,
      childIds: childScope === "selected" ? childIds : undefined,
      endsAt: ends.at,
    };
    setCancelled(false);
    setSending(true);
    await run("invite", input, (key, communityId) => inviteTrustedAdult(input, key, communityId), (answer) => {
      // Only the ID says which one this call made: the list is the whole household's.
      const invitation = answer.invitations.find((one) => one.id === answer.invitationId);
      setEmail("");
      setResult({ emailSent: answer.emailSent, invitation });
    });
    setSending(false);
  };

  const cancel = (id: string) =>
    void run(`cancel-invitation:${id}`, undefined, (key, communityId) => cancelInvitation(id, key, communityId), () => {
      setResult(null);
      setCancelled(true);
    });

  // Both ways back are held while it's sent, which is 30 seconds at most.
  const header = <Stack.Screen options={{ headerBackVisible: !sending, gestureEnabled: !sending }} />;

  if (result) {
    const { emailSent, invitation } = result;
    return (
      <Screen testID="invite-scroll" top>
        {header}
        {!emailSent ? (
          <>
            <ErrorText message={t("emailNotSent")} />
            <Body>{t(invitation ? "emailNotSentNext" : "emailNotSentNotShown")}</Body>
            {invitation ? (
              <InvitationCard invitation={invitation} onCancel={() => cancel(invitation.id)} busy={busy} />
            ) : null}
          </>
        ) : (
          <>
            <Title>{t("invitationSent")}</Title>
            {invitation ? (
              <>
                {invitation.contactHint ? (
                  <Body>{t("emailedLink").replace("{hint}", () => invitation.contactHint!)}</Body>
                ) : null}
                <Body>{t("acceptOnWebsite")}</Body>
                <InvitationCard invitation={invitation} />
              </>
            ) : (
              <Body>{t("sentNotShown")}</Body>
            )}
          </>
        )}
        <ErrorText message={words} />
        <Busy busy={busy} />
        <Button label={t("done")} onPress={() => router.back()} disabled={busy} />
      </Screen>
    );
  }

  return (
    <Screen testID="invite-scroll" top>
      {header}
      {cancelled ? <Body>{t("invitationCancelled")}</Body> : null}
      <Body>{t("inviteHow")}</Body>
      <Field
        label={t("theirEmail")}
        value={email}
        onChangeText={setEmail}
        editable={!busy}
        maxLength={320}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        // It's someone else's address, so the iPhone shouldn't offer the person's own.
        autoComplete="off"
        textContentType="none"
      />
      <Field
        label={t("relationshipOptional")}
        value={relationship}
        onChangeText={setRelationship}
        editable={!busy}
        maxLength={80}
      />
      <Title>{t("mayLabel")}</Title>
      {MAY_DO.map(([field, key]) => (
        <SwitchRow
          key={field}
          label={t(key)}
          on={Boolean(scopes[field])}
          onPress={() => setScopes((now) => ({ ...now, [field]: !now[field] }))}
          disabled={busy}
        />
      ))}
      <Choices
        name="children"
        label={t("whichChildren")}
        options={[
          { value: "all" as const, label: t("allChildrenChoice") },
          { value: "selected" as const, label: t("chosenChildrenChoice") },
        ]}
        value={childScope}
        onChange={setChildScope}
        disabled={busy}
      />
      {childScope !== "selected" ? null : !overview ? (
        <RidesProblem state={state} onRetry={() => void refresh()} />
      ) : !children.length ? (
        <Body>{t("noChildrenHere")}</Body>
      ) : (
        children.map((child) => (
          <SwitchRow
            key={child.id}
            label={child.displayName}
            on={picked.includes(child.id)}
            onPress={() =>
              setPicked((now) => (now.includes(child.id) ? now.filter((id) => id !== child.id) : [...now, child.id]))
            }
            disabled={busy}
          />
        ))
      )}
      <PickupTime {...end.field} disabled={busy} words={END_WORDS} format={dateAndTime} />
      <ErrorText message={end.passed ? t("endDatePassed") : words} />
      {missing ? <Body>{t(missing)}</Body> : null}
      <Busy busy={busy} />
      <Button label={t("sendInvitation")} onPress={() => void invite()} disabled={busy || missing !== null} />
    </Screen>
  );
}

export default function InviteTrustedAdult() {
  const { status, communityId } = useSession();
  return status === "signedIn" && communityId ? <InviteForm key={communityId} /> : null;
}
