// Download My Data. The file holds everything about the person, so it lives in
// the cache folder only while the share sheet is open. It's never logged.
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import { authedRequest } from "../session/store";
import { withSystemSheet } from "../session/sheets";

const exportFile = () => new File(Paths.cache, "bandwagon-data.json");

/** Also run at start, for a file left behind when the app was closed mid-share. */
export function removeExport() {
  const file = exportFile();
  if (file.exists) file.delete();
}

export async function shareMyData(): Promise<void> {
  // Gathering everything takes longer than an ordinary request.
  const data = await authedRequest<unknown>("/api/v1/account/export", { timeoutMs: 30_000 });
  const file = exportFile();
  try {
    file.create({ overwrite: true });
    await file.write(JSON.stringify(data, null, 2));
    await withSystemSheet(() => Sharing.shareAsync(file.uri, { mimeType: "application/json", UTI: "public.json" }));
  } finally {
    removeExport();
  }
}
