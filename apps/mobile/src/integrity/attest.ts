// App Attest: proves to the server that a sign-in request comes from our app on a
// real iPhone. docs/API-V1.md, "Registering a Copy of the App" and "Signing a
// Sign-In Request".
//
// Not proven yet: we pass the challenge (to attest) and the signed payload (to
// assert) as plain text, and count on the library handing Apple the SHA-256 of its
// UTF-8 bytes, which is what the server checks. Only a real iPhone can prove it.
import * as AppIntegrity from "@expo/app-integrity";
import * as SecureStore from "expo-secure-store";

import { request } from "../api/client";
import { ApiError, serverProblem } from "../api/problem";
import { KEYS, type KeychainKey } from "../session/keys";
import { t } from "../strings";
import { signedPayload } from "./payload";

const SERVER_UNAVAILABLE = "ERR_APP_INTEGRITY_SERVER_UNAVAILABLE";
/** Signing failures that mean the phone no longer holds the key, as after a reinstall. */
const KEY_GONE = ["ERR_APP_INTEGRITY_INVALID_KEY", "ERR_APP_INTEGRITY_INVALID_INPUT"];

/**
 * How long to wait for Apple. A first attestation goes over the network to Apple
 * and can be slow, so this is far longer than request() waits for our server.
 */
const APPLE_TIMEOUT_MS = 60_000;

const save = (name: KeychainKey, keyId: string) =>
  SecureStore.setItemAsync(name, keyId, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });

const errorCode = (error: unknown) => (error as { code?: unknown } | null)?.code;

const appleUnavailable = (appleCode?: string) =>
  new ApiError({ code: "unavailable", message: t("integrityAppleUnavailable"), appleCode });

/** Turns a failure from Apple's side into the shape the screens handle, with Apple's code kept on it. */
function appleProblem(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const code = errorCode(error);
  const appleCode = typeof code === "string" ? code : undefined;
  if (appleCode === SERVER_UNAVAILABLE) return appleUnavailable(appleCode);
  return new ApiError({ ...serverProblem().problem, appleCode });
}

/**
 * Apple's calls have no time limit of their own, and one that never settled would
 * hold up every later sign-in. Giving up leaves the key where it is.
 */
function withTimeout<T>(call: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(appleUnavailable()), APPLE_TIMEOUT_MS);
  });
  return Promise.race([call, limit]).finally(() => clearTimeout(timer));
}

export function integritySupported(): boolean {
  return AppIntegrity.isSupported === true;
}

function requireSupport() {
  if (!integritySupported()) throw new ApiError({ code: "unavailable", message: t("integrityUnsupported") });
}

/** The registered key's ID, or null. Never makes one. */
export function storedKeyId(): Promise<string | null> {
  return SecureStore.getItemAsync(KEYS.attestKey);
}

/** Forgets this key, unless a newer one has already taken its place. */
async function forgetKey(keyId: string) {
  if ((await storedKeyId()) === keyId) await SecureStore.deleteItemAsync(KEYS.attestKey);
}

async function newChallenge(): Promise<string> {
  const { challenge } = await request<{ challenge: string }>("/api/v1/attest/challenge", { method: "POST" });
  return challenge;
}

async function registerNewKey(): Promise<string> {
  // A key still waiting to be attested is kept while Apple or the server can't be reached.
  let keyId = await SecureStore.getItemAsync(KEYS.attestPendingKey);
  if (!keyId) {
    keyId = await withTimeout(AppIntegrity.generateKeyAsync()).catch((error) => {
      throw appleProblem(error);
    });
    await save(KEYS.attestPendingKey, keyId);
  }

  const challenge = await newChallenge();
  let attestation: string;
  try {
    attestation = await withTimeout(AppIntegrity.attestKeyAsync(keyId, challenge));
  } catch (error) {
    const problem = appleProblem(error);
    if (problem.problem.code !== "unavailable") await SecureStore.deleteItemAsync(KEYS.attestPendingKey);
    throw problem;
  }
  // Apple attests a key only once, so from here a failure means starting over with a new one.
  await SecureStore.deleteItemAsync(KEYS.attestPendingKey);
  await request("/api/v1/attest/register", { method: "POST", body: { keyId, attestation, challenge } });
  await save(KEYS.attestKey, keyId);
  return keyId;
}

let registering: Promise<string> | null = null;

/** The registered key's ID, making and registering a key first if there isn't one. */
export function ensureAttestedKey(): Promise<string> {
  // Calls that arrive together share one run, so only one key is made.
  registering ??= (async () => {
    requireSupport();
    return (await storedKeyId()) ?? registerNewKey();
  })().finally(() => {
    registering = null;
  });
  return registering;
}

/**
 * The three headers for one request. Each set works once.
 * Sign-in code must go through withAttestRetry: calling this directly skips the queue.
 */
export async function attestHeaders(method: string, path: string, bodyText: string): Promise<Record<string, string>> {
  const signedPath = path.split("?")[0];
  const sign = async (keyId: string) => {
    const challenge = await newChallenge();
    const assertion = await withTimeout(
      AppIntegrity.generateAssertionAsync(keyId, signedPayload(method, signedPath, bodyText, challenge)),
    );
    return {
      "X-BandWagon-Attest-Key": keyId,
      "X-BandWagon-Attest-Challenge": challenge,
      "X-BandWagon-Attest-Assertion": assertion,
    };
  };

  const keyId = await ensureAttestedKey();
  try {
    return await sign(keyId);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (!KEY_GONE.includes(errorCode(error) as string)) throw appleProblem(error);
    await forgetKey(keyId);
    return sign(await ensureAttestedKey()).catch((again) => {
      throw appleProblem(again);
    });
  }
}

let lastSigned: Promise<unknown> = Promise.resolve();

/**
 * Makes a signed request. If the server answers not_allowed, it's tried once more
 * with a new key. Signed requests run one at a time, because the server refuses
 * one that arrives after a later one. So `call` must not use this itself.
 */
export function withAttestRetry<T>(
  call: (headers: Record<string, string>) => Promise<T>,
  method: string,
  path: string,
  bodyText: string,
): Promise<T> {
  const run = async () => {
    const headers = await attestHeaders(method, path, bodyText);
    try {
      return await call(headers);
    } catch (error) {
      if (!(error instanceof ApiError) || error.problem.code !== "not_allowed") throw error;
      await forgetKey(headers["X-BandWagon-Attest-Key"]);
      return call(await attestHeaders(method, path, bodyText));
    }
  };
  const result = lastSigned.then(run, run);
  lastSigned = result.catch(() => {});
  return result;
}
