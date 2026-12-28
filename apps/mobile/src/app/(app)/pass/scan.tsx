// The driver's scanner. The camera is on only between Start Scanning and the first code
// it reads, and useScan() sends that code and forgets it.
import { CameraView } from "expo-camera";
import { useCallback, useRef, useState } from "react";
import { Alert, Linking, StyleSheet } from "react-native";

import { hasEnded, ScanResult } from "../../../components/pass/ScanResult";
import { Body, Busy, Button, ErrorText, Screen, Title } from "../../../components/ui";
import { askForCamera, cameraPermission } from "../../../pass/camera";
import { useScan } from "../../../pass/useScan";
import { useWhileInFront } from "../../../pass/useWhileInFront";
import { useFailureWords } from "../../../reporting/useFailureWords";
import { useSession } from "../../../session/SessionProvider";
import { t } from "../../../strings";

const QR_ONLY = { barcodeTypes: ["qr" as const] };

/** Whether iOS says the camera is turned off for the app, read again on each return. It never asks. */
function useCameraDenied() {
  const [denied, setDenied] = useState(false);
  const look = useCallback(() => {
    cameraPermission().then(
      (permission) => setDenied(permission === "denied"),
      // Start Scanning finds out, and says what went wrong.
      () => {},
    );
  }, []);
  const nothing = useCallback(() => {}, []);
  useWhileInFront(look, nothing);
  return { denied, setDenied };
}

function CameraOff() {
  const failureWords = useFailureWords();
  const openSettings = () => void Linking.openSettings().catch((error) => Alert.alert(failureWords(error)));
  return (
    <>
      <Title>{t("cameraOffTitle")}</Title>
      <Body>{t("cameraOffText")}</Body>
      <Button label={t("openSettings")} onPress={openSettings} />
    </>
  );
}

function Scanner() {
  const { onCode, next, stop, ...checkIn } = useScan();
  const { denied, setDenied } = useCameraDenied();
  const failureWords = useFailureWords();
  /** Why the camera isn't on, when it should be. */
  const [trouble, setTrouble] = useState<string | null>(null);
  const asking = useRef(false);

  const start = async () => {
    if (asking.current) return;
    asking.current = true;
    setTrouble(null);
    try {
      if ((await askForCamera()) === "allowed") next();
      else setDenied(true);
    } catch (error) {
      setTrouble(failureWords(error));
    }
    asking.current = false;
  };

  const cameraStopped = () => {
    stop();
    setTrouble(t("cameraStopped"));
  };

  if (hasEnded(checkIn)) {
    return (
      <Screen testID="scan-scroll">
        <ScanResult checkIn={checkIn} />
        <Button label={t(checkIn.phase === "failed" ? "tryAgain" : "scanNext")} onPress={next} large />
      </Screen>
    );
  }
  if (checkIn.phase === "sending") {
    return (
      <Screen testID="scan-scroll">
        <Busy busy />
      </Screen>
    );
  }
  if (checkIn.phase === "scanning") {
    return (
      <Screen testID="scan-scroll">
        <CameraView
          accessible
          accessibilityLabel={t("cameraView")}
          barcodeScannerSettings={QR_ONLY}
          mute
          onBarcodeScanned={({ data }) => onCode(data)}
          onMountError={cameraStopped}
          style={styles.camera}
        />
        <Body>{t("scanAim")}</Body>
      </Screen>
    );
  }
  return (
    <Screen testID="scan-scroll">
      {denied ? (
        <CameraOff />
      ) : (
        <>
          <Body>{t("scanHow")}</Body>
          <ErrorText message={trouble} />
          <Button label={t("startScanning")} onPress={() => void start()} large />
        </>
      )}
    </Screen>
  );
}

// Drawn only while signed in and afresh for each community, so a lock, a sign-out or
// another community turns the camera off and leaves no result behind.
export default function Scan() {
  const { status, communityId } = useSession();
  return status === "signedIn" ? <Scanner key={communityId} /> : null;
}

const styles = StyleSheet.create({
  camera: { width: "100%", aspectRatio: 3 / 4, borderRadius: 12, overflow: "hidden" },
});
