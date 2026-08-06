import type { CredentialRecord } from "../contracts";
import { decryptJson, encryptJson, opaqueIdentifier } from "./crypto";

const VAULT_OBJECT = "vault/v1.json";

export async function readVault(
  bucket: R2Bucket,
  encryptionKey: string,
): Promise<ReadonlyArray<CredentialRecord>> {
  const object = await bucket.get(VAULT_OBJECT);
  if (!object) return [];
  const encrypted = (await object.json()) as Parameters<typeof decryptJson>[0];
  const records = await decryptJson<unknown>(encrypted, encryptionKey);
  if (!Array.isArray(records)) throw new Error("Vault payload is not an array.");
  return records as ReadonlyArray<CredentialRecord>;
}

export async function writeVault(
  bucket: R2Bucket,
  encryptionKey: string,
  records: ReadonlyArray<CredentialRecord>,
): Promise<void> {
  const encrypted = await encryptJson(records, encryptionKey);
  await bucket.put(VAULT_OBJECT, JSON.stringify(encrypted), {
    httpMetadata: { contentType: "application/json" },
  });
}

interface RateLimitRecord {
  readonly failures: number;
  readonly blockedUntil: number;
}

function validRateLimit(value: unknown): value is RateLimitRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as RateLimitRecord).failures === "number" &&
    typeof (value as RateLimitRecord).blockedUntil === "number"
  );
}

async function rateLimitKey(identity: string, secret: string): Promise<string> {
  return `auth/${await opaqueIdentifier(identity, secret)}.json`;
}

export async function isLoginBlocked(
  bucket: R2Bucket,
  identity: string,
  secret: string,
  now = Date.now(),
): Promise<boolean> {
  const object = await bucket.get(await rateLimitKey(identity, secret));
  if (!object) return false;
  const record: unknown = await object.json();
  return validRateLimit(record) && record.blockedUntil > now;
}

export async function recordLoginFailure(
  bucket: R2Bucket,
  identity: string,
  secret: string,
  now = Date.now(),
): Promise<void> {
  const key = await rateLimitKey(identity, secret);
  const object = await bucket.get(key);
  const existing: unknown = object ? await object.json() : undefined;
  const previous = validRateLimit(existing) && existing.blockedUntil > now - 15 * 60_000
    ? existing.failures
    : 0;
  const failures = previous + 1;
  const blockedUntil = failures >= 5 ? now + 15 * 60_000 : now;
  await bucket.put(key, JSON.stringify({ failures, blockedUntil }), {
    httpMetadata: { contentType: "application/json" },
  });
}

export async function clearLoginFailures(
  bucket: R2Bucket,
  identity: string,
  secret: string,
): Promise<void> {
  await bucket.delete(await rateLimitKey(identity, secret));
}
