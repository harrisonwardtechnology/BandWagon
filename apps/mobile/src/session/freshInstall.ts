// The Keychain outlives deleting the app, so without this a reinstall would come
// back signed in, with the old settings and a security key the iPhone no longer
// holds. An empty file in the app's documents folder does go with the app, so
// when it's missing this is a new install.
import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";

import { KEYS, type KeychainKey } from "./keys";

const file = (name: string) => new File(Paths.document, name);

async function wipeIfNew() {
  const marker = file("installed");
  if (marker.exists) return;
  // If a file can't be written, the marker couldn't be either, and every start would wipe.
  const probe = file("installed.probe");
  probe.create({ overwrite: true });
  probe.delete();
  const wiped = await Promise.allSettled(Object.values(KEYS).map((key: KeychainKey) => SecureStore.deleteItemAsync(key)));
  // Anything left behind is tried again at the next start.
  if (wiped.every((one) => one.status === "fulfilled")) marker.create();
}

let checked: Promise<void> | null = null;

/**
 * Await this before reading the Keychain at start. It checks once each start and
 * never fails: if the marker can't be read or written, nothing is wiped.
 */
export function clearIfFreshInstall(): Promise<void> {
  checked ??= wipeIfNew().catch(() => {});
  return checked;
}
