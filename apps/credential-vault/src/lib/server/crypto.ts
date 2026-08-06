const encoder = new TextEncoder();
const decoder = new TextDecoder();
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const PBKDF2_ITERATIONS = 600_000;
const VAULT_AAD = encoder.encode("nu11ified-credential-vault:v1");

export interface SessionPayload {
  readonly sub: string;
  readonly csrf: string;
  readonly exp: number;
  readonly authMethod: "password" | "passkey";
  readonly stepUpAt?: number;
}

export interface EncryptedPayload {
  readonly version: 1;
  readonly iv: string;
  readonly ciphertext: string;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function importEncryptionKey(secretBase64: string): Promise<CryptoKey> {
  const key = base64ToBytes(secretBase64);
  if (key.byteLength !== 32) {
    throw new Error("VAULT_ENCRYPTION_KEY must decode to exactly 32 bytes.");
  }
  return crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function derivePasswordHash(
  password: string,
  saltBase64: string,
): Promise<string> {
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: base64ToBytes(saltBase64),
      iterations: PBKDF2_ITERATIONS,
    },
    material,
    256,
  );
  return bytesToBase64(new Uint8Array(bits));
}

export async function secureEqual(
  actual: string,
  expected: string,
  comparisonKey: string,
): Promise<boolean> {
  const key = await importHmacKey(comparisonKey);
  const [actualMac, expectedMac] = await Promise.all([
    crypto.subtle.sign("HMAC", key, encoder.encode(actual)),
    crypto.subtle.sign("HMAC", key, encoder.encode(expected)),
  ]);
  const left = new Uint8Array(actualMac);
  const right = new Uint8Array(expectedMac);
  let difference = left.length ^ right.length;
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}

export async function issueSession(
  username: string,
  secret: string,
  now = Date.now(),
  authMethod: "password" | "passkey" = "password",
): Promise<{ readonly token: string; readonly payload: SessionPayload }> {
  const payload: SessionPayload = {
    sub: username,
    csrf: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(24))),
    exp: Math.floor(now / 1000) + SESSION_TTL_SECONDS,
    authMethod,
    ...(authMethod === "passkey" ? { stepUpAt: Math.floor(now / 1000) } : {}),
  };
  const encoded = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(encoded));
  return { token: `${encoded}.${bytesToBase64Url(new Uint8Array(signature))}`, payload };
}

export async function verifySession(
  token: string | undefined,
  secret: string,
  now = Date.now(),
): Promise<SessionPayload | undefined> {
  if (!token) return undefined;
  const [encoded, signature, extra] = token.split(".");
  if (!encoded || !signature || extra) return undefined;

  try {
    const key = await importHmacKey(secret);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlToBytes(signature),
      encoder.encode(encoded),
    );
    if (!valid) return undefined;
    const payload = JSON.parse(decoder.decode(base64UrlToBytes(encoded))) as SessionPayload;
    if (
      typeof payload.sub !== "string" ||
      typeof payload.csrf !== "string" ||
      typeof payload.exp !== "number" ||
      (payload.authMethod !== "password" && payload.authMethod !== "passkey") ||
      payload.exp <= Math.floor(now / 1000)
    ) {
      return undefined;
    }
    return payload;
  } catch {
    return undefined;
  }
}

export async function encryptJson(
  value: unknown,
  secretBase64: string,
): Promise<EncryptedPayload> {
  const key = await importEncryptionKey(secretBase64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: VAULT_AAD },
    key,
    encoder.encode(JSON.stringify(value)),
  );
  return {
    version: 1,
    iv: bytesToBase64Url(iv),
    ciphertext: bytesToBase64Url(new Uint8Array(ciphertext)),
  };
}

export async function decryptJson<T>(
  payload: EncryptedPayload,
  secretBase64: string,
): Promise<T> {
  if (payload.version !== 1) throw new Error("Unsupported vault payload version.");
  const key = await importEncryptionKey(secretBase64);
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: base64UrlToBytes(payload.iv),
      additionalData: VAULT_AAD,
    },
    key,
    base64UrlToBytes(payload.ciphertext),
  );
  return JSON.parse(decoder.decode(plaintext)) as T;
}

export async function opaqueIdentifier(value: string, secret: string): Promise<string> {
  const key = await importHmacKey(secret);
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return bytesToBase64Url(new Uint8Array(digest));
}

export function randomBase64(byteLength: number): string {
  return bytesToBase64(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export function randomBase64Url(byteLength: number): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export function hasRecentPasskeyStepUp(
  session: SessionPayload,
  now = Date.now(),
  maximumAgeSeconds = 5 * 60,
): boolean {
  return (
    session.authMethod === "passkey" &&
    typeof session.stepUpAt === "number" &&
    Math.floor(now / 1000) - session.stepUpAt <= maximumAgeSeconds
  );
}

export async function publicKeyFingerprint(publicKey: JsonWebKey): Promise<string> {
  const canonical = JSON.stringify({
    crv: publicKey.crv,
    kty: publicKey.kty,
    x: publicKey.x,
    y: publicKey.y,
  });
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(canonical));
  return bytesToBase64Url(new Uint8Array(digest)).slice(0, 23);
}

export interface DeviceEnvelope {
  readonly version: 1;
  readonly algorithm: "ECDH-P256+A256GCM";
  readonly serverPublicKey: JsonWebKey;
  readonly iv: string;
  readonly ciphertext: string;
}

export async function encryptForDevice(
  value: unknown,
  devicePublicKey: JsonWebKey,
  enrollmentId: string,
): Promise<DeviceEnvelope> {
  const recipientKey = await crypto.subtle.importKey(
    "jwk",
    devicePublicKey,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sender = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "ECDH", public: recipientKey },
    sender.privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: encoder.encode(`nu11ified-enrollment:${enrollmentId}:v1`),
    },
    key,
    encoder.encode(JSON.stringify(value)),
  );
  return {
    version: 1,
    algorithm: "ECDH-P256+A256GCM",
    serverPublicKey: await crypto.subtle.exportKey("jwk", sender.publicKey),
    iv: bytesToBase64Url(iv),
    ciphertext: bytesToBase64Url(new Uint8Array(ciphertext)),
  };
}
