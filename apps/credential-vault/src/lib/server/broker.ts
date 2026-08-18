import type {
  DeviceEnvelope,
  DeviceRole,
  EnrollmentSummary,
} from "../contracts";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  decryptJson,
  encryptJson,
  opaqueIdentifier,
  randomBase64Url,
  secureEqual,
  publicKeyFingerprint,
} from "./crypto";
import { ROLE_TAGS } from "./tailscale";

const REQUEST_TTL_MS = 10 * 60_000;
const CHALLENGE_TTL_MS = 5 * 60_000;

export interface StoredPasskey {
  readonly id: string;
  readonly publicKey: string;
  readonly counter: number;
  readonly transports?: ReadonlyArray<string>;
  readonly name: string;
  readonly createdAt: string;
  readonly lastUsedAt?: string;
}

export interface WebAuthnChallenge {
  readonly kind: "registration" | "authentication";
  readonly challenge: string;
  readonly expiresAt: number;
}

export interface EnrollmentRecord extends EnrollmentSummary {
  readonly pollingSecretHash: string;
  readonly devicePublicKey: JsonWebKey;
  readonly envelope?: DeviceEnvelope;
  readonly grantExpiresAt?: string;
  readonly tailscaleAuthKeyId?: string;
  readonly completionSecretHash?: string;
  readonly deviceTokenHash?: string;
}

function validDevicePublicKey(value: JsonWebKey): boolean {
  return (
    value.kty === "EC" &&
    value.crv === "P-256" &&
    typeof value.x === "string" &&
    typeof value.y === "string"
  );
}

function enrollmentKey(id: string): string {
  return `broker/enrollments/${id}.json`;
}

function passkeyKey(id: string): string {
  return `broker/passkeys/${id}.json`;
}

function challengeKey(id: string): string {
  return `broker/challenges/${id}.json`;
}

async function putEncrypted(
  bucket: R2Bucket,
  key: string,
  value: unknown,
  encryptionKey: string,
): Promise<void> {
  const encrypted = await encryptJson(value, encryptionKey);
  await bucket.put(key, JSON.stringify(encrypted), {
    httpMetadata: { contentType: "application/json" },
  });
}

async function getEncrypted<T>(
  bucket: R2Bucket,
  key: string,
  encryptionKey: string,
): Promise<T | undefined> {
  const object = await bucket.get(key);
  if (!object) return undefined;
  return decryptJson<T>(await object.json(), encryptionKey);
}

async function listKeys(bucket: R2Bucket, prefix: string): Promise<ReadonlyArray<string>> {
  const keys: Array<string> = [];
  let cursor: string | undefined;
  do {
    const result = await bucket.list({ prefix, cursor });
    keys.push(...result.objects.map((object) => object.key));
    cursor = result.truncated ? result.cursor : undefined;
  } while (cursor);
  return keys;
}

export async function createChallenge(
  bucket: R2Bucket,
  encryptionKey: string,
  kind: WebAuthnChallenge["kind"],
  challenge: string,
  now = Date.now(),
): Promise<string> {
  const id = randomBase64Url(24);
  await putEncrypted(
    bucket,
    challengeKey(id),
    { kind, challenge, expiresAt: now + CHALLENGE_TTL_MS } satisfies WebAuthnChallenge,
    encryptionKey,
  );
  return id;
}

export async function consumeChallenge(
  bucket: R2Bucket,
  encryptionKey: string,
  id: string,
  kind: WebAuthnChallenge["kind"],
  now = Date.now(),
): Promise<WebAuthnChallenge | undefined> {
  const key = challengeKey(id);
  const object = await bucket.get(key);
  if (!object) return undefined;
  const challenge = await decryptJson<WebAuthnChallenge>(await object.json(), encryptionKey);
  if (challenge.kind !== kind || challenge.expiresAt <= now) {
    await bucket.delete(key);
    return undefined;
  }
  const consumed = await encryptJson({ ...challenge, expiresAt: 0 }, encryptionKey);
  const claimed = await bucket.put(key, JSON.stringify(consumed), {
    onlyIf: { etagMatches: object.etag },
    httpMetadata: { contentType: "application/json" },
  });
  if (!claimed) return undefined;
  await bucket.delete(key);
  return challenge;
}

export async function listPasskeys(
  bucket: R2Bucket,
  encryptionKey: string,
): Promise<ReadonlyArray<StoredPasskey>> {
  const keys = await listKeys(bucket, "broker/passkeys/");
  return Promise.all(keys.map((key) => getEncrypted<StoredPasskey>(bucket, key, encryptionKey)))
    .then((values) => values.filter((value): value is StoredPasskey => value !== undefined));
}

export async function getPasskey(
  bucket: R2Bucket,
  encryptionKey: string,
  id: string,
): Promise<StoredPasskey | undefined> {
  return getEncrypted(bucket, passkeyKey(id), encryptionKey);
}

export async function savePasskey(
  bucket: R2Bucket,
  encryptionKey: string,
  passkey: StoredPasskey,
): Promise<void> {
  await putEncrypted(bucket, passkeyKey(passkey.id), passkey, encryptionKey);
}

export function publicKeyBytes(passkey: StoredPasskey): Uint8Array<ArrayBuffer> {
  return base64UrlToBytes(passkey.publicKey);
}

export function storedPublicKey(publicKey: Uint8Array): string {
  return bytesToBase64Url(publicKey);
}

export async function createEnrollment(
  bucket: R2Bucket,
  encryptionKey: string,
  sessionSecret: string,
  input: {
    readonly name: string;
    readonly hostname: string;
    readonly platform: string;
    readonly role: DeviceRole;
    readonly devicePublicKey: JsonWebKey;
  },
  now = Date.now(),
): Promise<{ readonly enrollment: EnrollmentRecord; readonly pollingSecret: string }> {
  if (!validDevicePublicKey(input.devicePublicKey)) throw new Error("Invalid device public key.");
  const id = randomBase64Url(18);
  const pollingSecret = randomBase64Url(32);
  const enrollment: EnrollmentRecord = {
    id,
    name: input.name.trim().slice(0, 128),
    hostname: input.hostname.trim().slice(0, 253),
    platform: input.platform.trim().slice(0, 128),
    role: input.role,
    fingerprint: await publicKeyFingerprint(input.devicePublicKey),
    tags: ROLE_TAGS[input.role],
    status: "pending",
    createdAt: new Date(now).toISOString(),
    requestExpiresAt: new Date(now + REQUEST_TTL_MS).toISOString(),
    pollingSecretHash: await opaqueIdentifier(pollingSecret, sessionSecret),
    devicePublicKey: input.devicePublicKey,
  };
  if (!enrollment.name || !enrollment.hostname || !enrollment.platform) {
    throw new Error("Device name, hostname, and platform are required.");
  }
  await putEncrypted(bucket, enrollmentKey(id), enrollment, encryptionKey);
  return { enrollment, pollingSecret };
}

export async function getEnrollment(
  bucket: R2Bucket,
  encryptionKey: string,
  id: string,
  now = Date.now(),
): Promise<EnrollmentRecord | undefined> {
  const record = await getEncrypted<EnrollmentRecord>(bucket, enrollmentKey(id), encryptionKey);
  if (!record) return undefined;
  if (
    (record.status === "pending" || record.status === "issuing" || record.status === "approved") &&
    Date.parse(record.requestExpiresAt) <= now
  ) {
    const expired = { ...record, status: "expired" as const, envelope: undefined };
    await saveEnrollment(bucket, encryptionKey, expired);
    return expired;
  }
  return record;
}

export async function saveEnrollment(
  bucket: R2Bucket,
  encryptionKey: string,
  enrollment: EnrollmentRecord,
): Promise<void> {
  await putEncrypted(bucket, enrollmentKey(enrollment.id), enrollment, encryptionKey);
}

export async function claimPendingEnrollment(
  bucket: R2Bucket,
  encryptionKey: string,
  id: string,
): Promise<EnrollmentRecord | undefined> {
  const key = enrollmentKey(id);
  const object = await bucket.get(key);
  if (!object) return undefined;
  const enrollment = await decryptJson<EnrollmentRecord>(await object.json(), encryptionKey);
  if (enrollment.status !== "pending" || Date.parse(enrollment.requestExpiresAt) <= Date.now()) {
    return undefined;
  }
  const claimed = { ...enrollment, status: "issuing" as const };
  const encrypted = await encryptJson(claimed, encryptionKey);
  const result = await bucket.put(key, JSON.stringify(encrypted), {
    onlyIf: { etagMatches: object.etag },
    httpMetadata: { contentType: "application/json" },
  });
  return result ? claimed : undefined;
}

export async function listEnrollments(
  bucket: R2Bucket,
  encryptionKey: string,
): Promise<ReadonlyArray<EnrollmentRecord>> {
  const keys = await listKeys(bucket, "broker/enrollments/");
  const values = await Promise.all(keys.map((key) => {
    const id = key.slice("broker/enrollments/".length, -".json".length);
    return getEnrollment(bucket, encryptionKey, id);
  }));
  return values
    .filter((value): value is EnrollmentRecord => value !== undefined)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

export async function pollingSecretMatches(
  enrollment: EnrollmentRecord,
  secret: string,
  sessionSecret: string,
): Promise<boolean> {
  return secureEqual(
    await opaqueIdentifier(secret, sessionSecret),
    enrollment.pollingSecretHash,
    sessionSecret,
  );
}

export async function authorizeDeviceToken(
  bucket: R2Bucket,
  encryptionKey: string,
  sessionSecret: string,
  token: string,
): Promise<EnrollmentRecord | undefined> {
  const match = /^n11_([A-Za-z0-9_-]+)_([A-Za-z0-9_-]+)$/u.exec(token);
  if (!match) return undefined;
  const enrollment = await getEnrollment(bucket, encryptionKey, match[1]);
  if (!enrollment || enrollment.status !== "active" || !enrollment.deviceTokenHash) {
    return undefined;
  }
  const candidate = await opaqueIdentifier(token, sessionSecret);
  return secureEqual(candidate, enrollment.deviceTokenHash, sessionSecret)
    ? enrollment
    : undefined;
}

export function enrollmentSummary(enrollment: EnrollmentRecord): EnrollmentSummary {
  const {
    pollingSecretHash: _pollingSecretHash,
    devicePublicKey: _devicePublicKey,
    envelope: _envelope,
    grantExpiresAt: _grantExpiresAt,
    tailscaleAuthKeyId: _tailscaleAuthKeyId,
    completionSecretHash: _completionSecretHash,
    deviceTokenHash: _deviceTokenHash,
    ...summary
  } = enrollment;
  return summary;
}
