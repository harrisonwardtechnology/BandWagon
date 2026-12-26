// Download My Data. The file holds everything about the person, so it lives in
// the cache folder only while the share sheet is open. It's never logged.
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { AppState } from "react-native";

import { authedRequest, sessionPass, sessionUsable } from "../session/store";
import { withSystemSheet } from "../session/sheets";

const exportFile = () => new File(Paths.cache, "bandwagon-data.json");

/** Also run at start, for a file left behind when the app was closed mid-share. */
export function removeExport() {
  const file = exportFile();
  if (file.exists) file.delete();
}

/**
 * Waits until the app is in front. An answer can be handled before iOS says the
 * app is back, and it's only on the way back that the app decides to lock.
 */
function appInFront(): Promise<void> {
  const away = (state: unknown) => state === "background" || state === "inactive";
  if (!away(AppState.currentState)) return Promise.resolve();
  return new Promise((done) => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      subscription.remove();
      done();
    });
  });
}

/** Does nothing while the app is locked, and nothing more, quietly, if it locks or signs out on the way. */
export async function shareMyData(): Promise<void> {
  if (!sessionUsable()) return;
  const stillOpen = sessionPass();
  const mayGoOn = async () => {
    await appInFront();
    return stillOpen();
  };
  // Gathering everything takes longer than an ordinary request.
  const data = await authedRequest<unknown>("/api/v1/account/export", { timeoutMs: 30_000 });
  if (!(await mayGoOn())) return;
  const file = exportFile();
  try {
    file.create({ overwrite: true });
    await file.write(JSON.stringify(data, null, 2));
    if (!(await mayGoOn())) return;
    await withSystemSheet(() => Sharing.shareAsync(file.uri, { mimeType: "application/json", UTI: "public.json" }));
  } finally {
    removeExport();
  }
}
