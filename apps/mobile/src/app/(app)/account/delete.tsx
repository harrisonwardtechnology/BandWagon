import { useState } from "react";

import { actionMessage } from "../../../account/message";
import { useLoad } from "../../../account/useLoad";
import type { AccountResponse } from "../../../api/types";
import { StateMessage } from "../../../components/StateScreen";
import { Body, Busy, Button, ErrorText, Field, Screen, Title } from "../../../components/ui";
import { useFailureWords } from "../../../reporting/useFailureWords";
import { authedRequest } from "../../../session/store";
import { t } from "../../../strings";

/** The statuses in which the server counts a deletion as active. */
const ACTIVE = ["requested", "processing", "scheduled", "blocked", "failed"];

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });

export default function DeleteAccount() {
  const { data, problem, loading, load } = useLoad<AccountResponse>("/api/v1/account");
  const failureWords = useFailureWords();
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (path: string, method: "POST" | "DELETE", body?: object) => {
    setBusy(true);
    setError(null);
    try {
      await authedRequest(path, { method, body });
      setPhrase("");
    } catch (failure) {
      setError(failureWords(failure, actionMessage));
    }
    // Asked again either way: a refusal can mean something now blocks it.
    await load();
    setBusy(false);
  };

  const scheduled = data?.requests.find((one) => one.type === "delete_account" && ACTIVE.includes(one.status));

  const blockers = data?.deletionBlockers ?? [];
  const blockerList = blockers.length ? (
    <>
      <Title>{t("deletionBlocked")}</Title>
      {blockers.map((blocker) => (
        <Body key={blocker.key}>
          {blocker.items?.length ? `${blocker.message} (${blocker.items.join(", ")})` : blocker.message}
        </Body>
      ))}
    </>
  ) : null;

  const content = () => {
    if (!data) return null;
    if (scheduled) {
      // Once it's being carried out, it can't be called back.
      if (scheduled.status === "processing") return <Body>{t("deletionProcessing")}</Body>;
      // While something blocks it, the server only tries again on that date.
      const onHold = scheduled.status === "blocked" || blockers.length > 0;
      return (
        <>
          {blockerList}
          {scheduled.scheduledFor ? (
            <Body>{t(onHold ? "deletionOnHold" : "deletionScheduled").replace("{date}", day(scheduled.scheduledFor))}</Body>
          ) : null}
          <Button
            label={t("cancelDeletion")}
            onPress={() => void send(`/api/v1/account/deletion/${encodeURIComponent(scheduled.id)}`, "DELETE")}
            disabled={busy}
          />
        </>
      );
    }
    if (blockerList) return blockerList;
    return (
      <>
        <Body>{t("deleteAccountText")}</Body>
        <Body>{t("typeToContinue").replace("{phrase}", t("deletionPhrase"))}</Body>
        <Field
          label={t("confirmationLabel")}
          value={phrase}
          onChangeText={(text) => {
            setError(null);
            setPhrase(text);
          }}
          autoCapitalize="characters"
          autoCorrect={false}
          spellCheck={false}
        />
        <Button
          label={t("deleteAccount")}
          // The server judges the phrase, so a wrong one gets its message.
          onPress={() => void send("/api/v1/account/deletion", "POST", { confirmation: phrase })}
          disabled={busy || !phrase.trim()}
        />
      </>
    );
  };

  return (
    <Screen testID="delete-scroll">
      {problem ? <StateMessage kind={problem} onRetry={() => void load()} busy={loading} /> : <Busy busy={loading || busy} />}
      {content()}
      <ErrorText message={error} />
    </Screen>
  );
}
