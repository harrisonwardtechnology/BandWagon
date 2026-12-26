import { createHash } from "node:crypto";

import { request } from "../src/api/client";
import { ApiError, type Problem } from "../src/api/problem";
import { attestHeaders, ensureAttestedKey, integritySupported, storedKeyId, withAttestRetry } from "../src/integrity/attest";
import { sha256, signedPayload } from "../src/integrity/payload";
import { t } from "../src/strings";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const mockApple = {
  supported: true,
  generateKeyAsync: jest.fn<Promise<string>, []>(),
  attestKeyAsync: jest.fn<Promise<string>, [string, string]>(),
  generateAssertionAsync: jest.fn<Promise<string>, [string, string]>(),
};
jest.mock("@expo/app-integrity", () => ({
  get isSupported() {
    return mockApple.supported;
  },
  generateKeyAsync: () => mockApple.generateKeyAsync(),
  attestKeyAsync: (key: string, challenge: string) => mockApple.attestKeyAsync(key, challenge),
  generateAssertionAsync: (key: string, challenge: string) => mockApple.generateAssertionAsync(key, challenge),
}));

jest.mock("../src/api/client", () => ({ request: jest.fn() }));
const requestMock = request as unknown as jest.Mock<Promise<unknown>, [string, { method?: string; body?: unknown }?]>;
const secureStore = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock };

const PATH = "/api/v1/auth/code/request";
const BODY = '{"identifier":"someone@example.org"}';

let challenges = 0;
let keys = 0;

/** A server that hands out numbered challenges and accepts every registration. */
function server(register: () => Promise<unknown> = async () => ({ ok: true })) {
  requestMock.mockImplementation(async (path) => {
    if (path === "/api/v1/attest/challenge") return { challenge: `challenge-${++challenges}` };
    if (path === "/api/v1/attest/register") return register();
    throw new Error(`Unexpected request to ${path}`);
  });
}

const apiError = (code: Problem["code"]) => new ApiError({ code, message: code });
const appleError = (code: string) => Object.assign(new Error(code), { code });
const registrations = () => requestMock.mock.calls.filter(([path]) => path === "/api/v1/attest/register");

beforeEach(() => {
  mockStore.clear();
  challenges = 0;
  keys = 0;
  mockApple.supported = true;
  mockApple.generateKeyAsync.mockReset().mockImplementation(async () => `key-${++keys}`);
  mockApple.attestKeyAsync.mockReset().mockImplementation(async (key) => `attestation-of-${key}`);
  mockApple.generateAssertionAsync.mockReset().mockImplementation(async (key) => `assertion-by-${key}`);
  requestMock.mockReset();
  secureStore.setItemAsync.mockClear();
  server();
});

describe("signedPayload", () => {
  // The expected texts were printed by signedPayload in apps/web/src/lib/app-attest/verify.ts.
  test.each([
    [
      "POST",
      PATH,
      BODY,
      "Jrk4hX3IO3bCDu9AEq-mhgAAA7ssw9gA.daebd8dee1741ef56deeaa98a0fe05901da4ed968bfd1761eaa2b3bd59a2a093",
      "POST\n/api/v1/auth/code/request\nZRUDVtN9Oc8TKhMTyKAnIWDzypC_nkcNwtsSmJbxQNc\nJrk4hX3IO3bCDu9AEq-mhgAAA7ssw9gA.daebd8dee1741ef56deeaa98a0fe05901da4ed968bfd1761eaa2b3bd59a2a093",
    ],
    [
      "post",
      PATH,
      '{"email":"zoë@example.com","note":"日本 🚌"}',
      "challenge-2",
      "POST\n/api/v1/auth/code/request\nEWVUAYXaz3ptiugj-n7lx0H6EsdAxSejJ_X1MaFHDO0\nchallenge-2",
    ],
    [
      "POST",
      "/api/v1/auth/passkey/options",
      "",
      "challenge-3",
      "POST\n/api/v1/auth/passkey/options\n47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU\nchallenge-3",
    ],
  ])("matches the server's text: %s %s %s", (method, path, body, challenge, expected) => {
    expect(signedPayload(method, path, body, challenge)).toBe(expected);
  });

  test("its SHA-256 agrees with Node's at every length around the block edges", () => {
    for (let length = 0; length <= 200; length++) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + length) & 0xff);
      expect(Buffer.from(sha256(bytes)).toString("hex")).toBe(createHash("sha256").update(bytes).digest("hex"));
    }
    const long = new Uint8Array(16 * 1024).fill(0xff);
    expect(Buffer.from(sha256(long)).toString("hex")).toBe(createHash("sha256").update(long).digest("hex"));
  });
});

describe("ensureAttestedKey", () => {
  test("the first run makes, attests, registers and stores a key", async () => {
    await expect(storedKeyId()).resolves.toBeNull();
    expect(mockApple.generateKeyAsync).not.toHaveBeenCalled();

    await expect(ensureAttestedKey()).resolves.toBe("key-1");

    expect(mockApple.attestKeyAsync).toHaveBeenCalledWith("key-1", "challenge-1");
    expect(registrations()).toEqual([
      [
        "/api/v1/attest/register",
        { method: "POST", body: { keyId: "key-1", attestation: "attestation-of-key-1", challenge: "challenge-1" } },
      ],
    ]);
    await expect(storedKeyId()).resolves.toBe("key-1");
    expect([...mockStore.values()]).toEqual(["key-1"]);
    for (const call of secureStore.setItemAsync.mock.calls) {
      expect(call[2]).toEqual({ keychainAccessible: 6 });
    }
  });

  test("the second run reuses the stored key", async () => {
    await ensureAttestedKey();
    requestMock.mockClear();

    await expect(ensureAttestedKey()).resolves.toBe("key-1");
    expect(requestMock).not.toHaveBeenCalled();
    expect(mockApple.generateKeyAsync).toHaveBeenCalledTimes(1);
  });

  test("two calls at once make and register one key", async () => {
    await expect(Promise.all([ensureAttestedKey(), ensureAttestedKey()])).resolves.toEqual(["key-1", "key-1"]);
    expect(mockApple.generateKeyAsync).toHaveBeenCalledTimes(1);
    expect(registrations()).toHaveLength(1);
  });

  test("Apple being down keeps the key for next time", async () => {
    mockApple.attestKeyAsync.mockRejectedValueOnce(appleError("ERR_APP_INTEGRITY_SERVER_UNAVAILABLE"));

    await expect(ensureAttestedKey()).rejects.toMatchObject({
      problem: { code: "unavailable", message: expect.stringContaining("Apple") },
    });
    await expect(storedKeyId()).resolves.toBeNull();
    expect(registrations()).toHaveLength(0);

    await expect(ensureAttestedKey()).resolves.toBe("key-1");
    expect(mockApple.generateKeyAsync).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["ERR_APP_INTEGRITY_SERVER_UNAVAILABLE", "unavailable"],
    ["ERR_APP_INTEGRITY_UNKNOWN", "server_problem"],
  ])("Apple's %s stays on the problem", async (appleCode, code) => {
    mockApple.attestKeyAsync.mockRejectedValueOnce(appleError(appleCode));
    await expect(ensureAttestedKey()).rejects.toMatchObject({ problem: { code, appleCode } });
  });

  test("any other attestation error discards the key", async () => {
    mockApple.attestKeyAsync.mockRejectedValueOnce(appleError("ERR_APP_INTEGRITY_INVALID_KEY"));

    await expect(ensureAttestedKey()).rejects.toMatchObject({ problem: { code: "server_problem" } });
    expect(mockStore.size).toBe(0);

    await expect(ensureAttestedKey()).resolves.toBe("key-2");
  });

  test("no challenge from the server keeps the unused key", async () => {
    requestMock.mockRejectedValueOnce(apiError("unavailable"));
    await expect(ensureAttestedKey()).rejects.toMatchObject({ problem: { code: "unavailable" } });

    await expect(ensureAttestedKey()).resolves.toBe("key-1");
    expect(mockApple.generateKeyAsync).toHaveBeenCalledTimes(1);
  });

  test("a refused registration stores no key and isn't retried", async () => {
    server(async () => {
      throw apiError("not_allowed");
    });
    await expect(withAttestRetry(jest.fn(), "POST", PATH, BODY)).rejects.toMatchObject({
      problem: { code: "not_allowed" },
    });
    expect(registrations()).toHaveLength(1);
    expect(mockStore.size).toBe(0);
  });

  test("an unsupported phone gets a clear problem and nothing is attempted", async () => {
    mockApple.supported = false;
    expect(integritySupported()).toBe(false);

    for (const attempt of [ensureAttestedKey(), attestHeaders("POST", PATH, BODY)]) {
      await expect(attempt).rejects.toBeInstanceOf(ApiError);
      await expect(attempt).rejects.toMatchObject({
        problem: { code: "unavailable", message: t("integrityUnsupported") },
      });
    }
    expect(requestMock).not.toHaveBeenCalled();
    expect(mockApple.generateKeyAsync).not.toHaveBeenCalled();
  });
});

describe("attestHeaders", () => {
  test("signs a fresh challenge and leaves the query out of what's signed", async () => {
    await ensureAttestedKey();

    await expect(attestHeaders("post", `${PATH}?from=test`, BODY)).resolves.toEqual({
      "X-BandWagon-Attest-Key": "key-1",
      "X-BandWagon-Attest-Challenge": "challenge-2",
      "X-BandWagon-Attest-Assertion": "assertion-by-key-1",
    });
    expect(mockApple.generateAssertionAsync).toHaveBeenCalledWith("key-1", signedPayload("POST", PATH, BODY, "challenge-2"));
  });

  test("a stored key the phone no longer holds is replaced once", async () => {
    // The Keychain outlives a reinstall. The Secure Enclave key doesn't.
    await ensureAttestedKey();
    mockApple.generateAssertionAsync.mockRejectedValueOnce(appleError("ERR_APP_INTEGRITY_INVALID_KEY"));

    await expect(attestHeaders("POST", PATH, BODY)).resolves.toMatchObject({ "X-BandWagon-Attest-Key": "key-2" });
    await expect(storedKeyId()).resolves.toBe("key-2");
  });

  test.each(["ERR_APP_INTEGRITY_SERVER_UNAVAILABLE", "ERR_APP_INTEGRITY_SYSTEM_FAILURE"])(
    "%s while signing keeps the key",
    async (code) => {
      await ensureAttestedKey();
      mockApple.generateAssertionAsync.mockRejectedValueOnce(appleError(code));

      await expect(attestHeaders("POST", PATH, BODY)).rejects.toBeInstanceOf(ApiError);
      await expect(storedKeyId()).resolves.toBe("key-1");
    },
  );
});

describe("withAttestRetry", () => {
  test("not_allowed clears the key and retries exactly once with a new one", async () => {
    await ensureAttestedKey();
    const call = jest.fn<Promise<string>, [Record<string, string>]>().mockRejectedValueOnce(apiError("not_allowed"));
    call.mockResolvedValueOnce("sent");

    await expect(withAttestRetry(call, "POST", PATH, BODY)).resolves.toBe("sent");

    expect(call.mock.calls.map(([headers]) => headers["X-BandWagon-Attest-Key"])).toEqual(["key-1", "key-2"]);
    await expect(storedKeyId()).resolves.toBe("key-2");
  });

  test("a second not_allowed is passed on", async () => {
    const call = jest.fn().mockRejectedValue(apiError("not_allowed"));

    await expect(withAttestRetry(call, "POST", PATH, BODY)).rejects.toMatchObject({ problem: { code: "not_allowed" } });
    expect(call).toHaveBeenCalledTimes(2);
  });

  test.each(["unavailable", "offline", "not_signed_in"] as const)("%s keeps the key and isn't retried", async (code) => {
    const call = jest.fn().mockRejectedValue(apiError(code));

    await expect(withAttestRetry(call, "POST", PATH, BODY)).rejects.toMatchObject({ problem: { code } });
    expect(call).toHaveBeenCalledTimes(1);
    await expect(storedKeyId()).resolves.toBe("key-1");
  });

  test("signed calls go one at a time, and a failed one doesn't hold up the next", async () => {
    // The server refuses a signature counter that arrives out of order.
    const order: string[] = [];
    let fail = () => {};
    const first = withAttestRetry(
      () =>
        new Promise((_, reject) => {
          order.push("first sent");
          fail = () => reject(apiError("offline"));
        }),
      "POST",
      PATH,
      BODY,
    );
    const second = withAttestRetry(async () => order.push("second sent"), "POST", PATH, BODY);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(["first sent"]);

    fail();
    await expect(first).rejects.toMatchObject({ problem: { code: "offline" } });
    await second;
    expect(order).toEqual(["first sent", "second sent"]);
  });
});

describe("an Apple call that never answers", () => {
  const never = () => new Promise<string>(() => {});
  const gaveUp = { problem: { code: "unavailable", message: t("integrityAppleUnavailable") } };

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test.each([
    ["generateKeyAsync", 1],
    // The key is kept, so no second one is made.
    ["attestKeyAsync", 1],
  ] as const)("%s gives up, and the next ensureAttestedKey works", async (name, keysMade) => {
    mockApple[name].mockImplementationOnce(never);

    const first = expect(ensureAttestedKey()).rejects.toMatchObject(gaveUp);
    await jest.advanceTimersByTimeAsync(60_000);
    await first;

    await expect(ensureAttestedKey()).resolves.toBe("key-1");
    expect(mockApple.generateKeyAsync).toHaveBeenCalledTimes(name === "generateKeyAsync" ? 2 : keysMade);
  });

  test("generateAssertionAsync gives up, keeps the key and lets the next signed call through", async () => {
    await ensureAttestedKey();
    mockApple.generateAssertionAsync.mockImplementationOnce(never);
    const send = jest.fn(async () => "sent");

    const first = expect(withAttestRetry(send, "POST", PATH, BODY)).rejects.toMatchObject(gaveUp);
    const second = withAttestRetry(send, "POST", PATH, BODY);
    await jest.advanceTimersByTimeAsync(60_000);
    await first;

    await expect(second).resolves.toBe("sent");
    expect(send).toHaveBeenCalledTimes(1);
    await expect(storedKeyId()).resolves.toBe("key-1");
  });
});
