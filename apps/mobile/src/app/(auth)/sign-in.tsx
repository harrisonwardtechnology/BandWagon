import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";

import { readPending, requestCode } from "../../auth/code";
import { endOffer } from "../../auth/offer";
import { signInWithPasskey } from "../../auth/passkey";
import { useAttempt } from "../../auth/useAttempt";
import { Body, Busy, Button, ErrorText, Field, Notice, Screen, Title } from "../../components/ui";
import { integritySupported } from "../../integrity/attest";
import { useSession } from "../../session/SessionProvider";
import { t } from "../../strings";

export default function SignIn() {
  const router = useRouter();
  const { status, signIn, signOutUnheard } = useSession();
  const [address, setAddress] = useState("");
  const { busy, error, run } = useAttempt();
  const supported = integritySupported();
  const looked = useRef(false);

  // The app may have been closed while the person went to read their code.
  useEffect(() => {
    if (status !== "signedOut" || !supported || looked.current) return;
    looked.current = true;
    void readPending().then((pending) => {
      if (pending) router.push("/code");
    });
  }, [status, supported, router]);

  // A locked phone shows the lock and nothing else.
  if (status === "locked") return null;

  if (!supported) {
    return (
      <Screen testID="sign-in-scroll">
        <Title>{t("appName")}</Title>
        <Body>{t("integrityUnsupported")}</Body>
      </Screen>
    );
  }

  const withPasskey = () =>
    run(async () => {
      const token = await signInWithPasskey();
      endOffer();
      await signIn(token);
    });

  const sendCode = () =>
    run(async () => {
      await requestCode(address.trim());
      router.push("/code");
    });

  const cannotSend = busy || !address.trim();

  return (
    <Screen testID="sign-in-scroll">
      {signOutUnheard ? <Notice title={t("signOutUnheardTitle")} text={t("signOutUnheardText")} /> : null}
      <Title>{t("signInTitle")}</Title>
      <Button label={t("passkeyButton")} onPress={() => void withPasskey()} disabled={busy} />
      <Field
        label={t("addressLabel")}
        value={address}
        onChangeText={setAddress}
        keyboardType="email-address"
        textContentType="username"
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="send"
        onSubmitEditing={() => {
          if (!cannotSend) void sendCode();
        }}
      />
      <Button label={t("sendCode")} onPress={() => void sendCode()} disabled={cannotSend} />
      <ErrorText message={error} />
      <Busy busy={busy} />
    </Screen>
  );
}
