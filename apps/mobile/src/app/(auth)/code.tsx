import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError } from "../../api/problem";
import { CODE_LIFE_MS, clearPending, readPending, requestNewCode, verifyCode, type PendingCode } from "../../auth/code";
import { isRefusal } from "../../auth/message";
import { endOffer, offerPasskey } from "../../auth/offer";
import { useAttempt } from "../../auth/useAttempt";
import { Body, Busy, Button, ErrorText, Field, Screen, Title } from "../../components/ui";
import { integritySupported } from "../../integrity/attest";
import { useSession } from "../../session/SessionProvider";
import { t } from "../../strings";

const RESEND_AFTER_MS = 30_000;
const REFUSALS_BEFORE_HINT = 3;

const expiredCode = () => new ApiError({ code: "bad_request", message: t("signInRefused") });

export default function Code() {
  const router = useRouter();
  const { signIn } = useSession();
  const [pending, setPending] = useState<PendingCode | null>(null);
  const [code, setCode] = useState("");
  const [canResend, setCanResend] = useState(false);
  const [refusals, setRefusals] = useState(0);
  const { busy, error, run, clearError } = useAttempt();
  const mounted = useRef(true);

  const startOver = useCallback(async () => {
    await clearPending();
    router.dismissTo("/sign-in");
  }, [router]);

  useEffect(() => {
    mounted.current = true;
    void readPending().then((found) => {
      if (!mounted.current) return;
      if (found) setPending(found);
      else void startOver();
    });
    return () => {
      mounted.current = false;
    };
  }, [startOver]);

  useEffect(() => {
    if (!pending) return;
    const age = Date.now() - pending.issuedAt;
    const resend = setTimeout(() => setCanResend(true), Math.max(0, RESEND_AFTER_MS - age));
    const expire = setTimeout(() => void clearPending(), Math.max(0, CODE_LIFE_MS - age));
    return () => {
      clearTimeout(resend);
      clearTimeout(expire);
    };
  }, [pending]);

  if (!integritySupported()) {
    return (
      <Screen testID="code-scroll">
        <Body>{t("integrityUnsupported")}</Body>
      </Screen>
    );
  }

  const submit = async () => {
    const failure = await run(async () => {
      const current = await readPending();
      // Ten minutes are up. It reads like any other code that doesn't work.
      if (!current) throw expiredCode();
      const token = await verifyCode(current.challengeId, code);
      offerPasskey();
      try {
        await signIn(token);
      } catch (cause) {
        endOffer();
        throw cause;
      }
    });
    // Signing in leaves this screen, so only the code going through ends a run of refusals.
    if (isRefusal(failure)) setRefusals((count) => count + 1);
  };

  const sendNewCode = () =>
    run(async () => {
      if (!(await requestNewCode())) return startOver();
      setCode("");
      setCanResend(false);
      setPending(await readPending());
    });

  return (
    <Screen testID="code-scroll">
      <Title>{t("checkMessages")}</Title>
      <Body>{t("codeSent")}</Body>
      <Field
        label={t("codeLabel")}
        value={code}
        // Autofill and pasting can bring spaces along.
        onChangeText={(text) => {
          clearError();
          setCode(text.replace(/\D/g, "").slice(0, 6));
        }}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
      />
      <Button label={t("codeSubmit")} onPress={() => void submit()} disabled={busy || code.length !== 6} />
      <ErrorText message={error} />
      {refusals >= REFUSALS_BEFORE_HINT ? <Body>{t("passkeyHint")}</Body> : null}
      <Busy busy={busy} />
      {canResend ? <Button label={t("sendNewCode")} onPress={() => void sendNewCode()} disabled={busy} plain /> : null}
      <Button label={t("differentAddress")} onPress={() => void startOver()} disabled={busy} plain />
    </Screen>
  );
}
