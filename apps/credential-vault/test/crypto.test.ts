import { describe, expect, it } from "vitest";
import {
  decryptJson,
  derivePasswordHash,
  encryptJson,
  encryptForDevice,
  issueSession,
  randomBase64,
  verifySession,
  base64UrlToBytes,
} from "../src/lib/server/crypto";

describe("credential vault crypto", () => {
  it("round-trips encrypted JSON and rejects the wrong key", async () => {
    const key = randomBase64(32);
    const encrypted = await encryptJson({ token: "server-only" }, key);
    await expect(decryptJson(encrypted, key)).resolves.toEqual({ token: "server-only" });
    await expect(decryptJson(encrypted, randomBase64(32))).rejects.toThrow();
  });

  it("signs, validates, expires, and detects tampering in sessions", async () => {
    const now = Date.now();
    const { token } = await issueSession("owner", "session-secret", now);
    await expect(verifySession(token, "session-secret", now)).resolves.toMatchObject({ sub: "owner" });
    await expect(verifySession(`${token}x`, "session-secret", now)).resolves.toBeUndefined();
    await expect(verifySession(token, "session-secret", now + 9 * 60 * 60_000)).resolves.toBeUndefined();
  });

  it("derives stable password verifiers", async () => {
    const salt = randomBase64(32);
    await expect(derivePasswordHash("correct horse battery staple", salt)).resolves.toBe(
      await derivePasswordHash("correct horse battery staple", salt),
    );
  });

  it("encrypts an enrollment grant only to the requesting device", async () => {
    const recipient = await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveKey"],
    );
    const envelope = await encryptForDevice(
      { authKey: "tskey-auth-one-use", role: "workstation" },
      await crypto.subtle.exportKey("jwk", recipient.publicKey),
      "request-1",
    );
    const sender = await crypto.subtle.importKey(
      "jwk",
      envelope.serverPublicKey,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      [],
    );
    const key = await crypto.subtle.deriveKey(
      { name: "ECDH", public: sender },
      recipient.privateKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );
    const plaintext = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: base64UrlToBytes(envelope.iv),
        additionalData: new TextEncoder().encode("nu11ified-enrollment:request-1:v1"),
      },
      key,
      base64UrlToBytes(envelope.ciphertext),
    );
    expect(JSON.parse(new TextDecoder().decode(plaintext))).toEqual({
      authKey: "tskey-auth-one-use",
      role: "workstation",
    });
  });
});
