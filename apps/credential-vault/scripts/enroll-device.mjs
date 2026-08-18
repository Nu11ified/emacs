#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, platform, tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import qrcode from "qrcode-terminal";
import {
  applyBootstrap,
  markBootstrapApplied,
  persistBootstrap,
} from "./apply-bootstrap.mjs";

const roles = new Set(["workstation", "home-gateway", "t3", "management"]);

function usage(message) {
  if (message) console.error(message);
  console.error("Usage: ./bootstrap.sh join --url https://vault.example.com [--role workstation] [--name laptop]");
  process.exit(message ? 2 : 0);
}

function argumentsFrom(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help" || argument === "-h") usage();
    if (!argument?.startsWith("--")) usage(`Unknown argument: ${argument}`);
    if (argument === "--apply") {
      result.apply = true;
      continue;
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) usage(`Missing value for ${argument}`);
    result[argument.slice(2)] = value;
    index += 1;
  }
  return result;
}

function base64UrlToBytes(value) {
  return Buffer.from(value.replaceAll("-", "+").replaceAll("_", "/"), "base64");
}

async function publicKeyFingerprint(publicKey) {
  const canonical = JSON.stringify({
    crv: publicKey.crv,
    kty: publicKey.kty,
    x: publicKey.x,
    y: publicKey.y,
  });
  return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical)))
    .toString("base64url")
    .slice(0, 23);
}

function tailscaleBinary() {
  const macApp = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
  try {
    execFileSync(macApp, ["version"], { stdio: "ignore" });
    return macApp;
  } catch {}
  try {
    return execFileSync("which", ["tailscale"], { encoding: "utf8" }).trim();
  } catch {
    throw new Error("Tailscale CLI is not installed or discoverable.");
  }
}

async function requestJson(url, init) {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `Broker request failed (${response.status}).`);
  return body;
}

async function decryptGrant(privateKey, envelope, enrollmentId) {
  if (envelope.version !== 1 || envelope.algorithm !== "ECDH-P256+A256GCM") {
    throw new Error("The broker returned an unsupported device envelope.");
  }
  const publicKey = await crypto.subtle.importKey(
    "jwk",
    envelope.serverPublicKey,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "ECDH", public: publicKey },
    privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: base64UrlToBytes(envelope.iv),
      additionalData: new TextEncoder().encode(`nu11ified-enrollment:${enrollmentId}:v1`),
    },
    key,
    base64UrlToBytes(envelope.ciphertext),
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

function requireUnenrolledTailscale(binary) {
  try {
    const status = JSON.parse(execFileSync(binary, ["status", "--json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }));
    if (status.BackendState === "Running" && status.Self?.ID) {
      throw new Error(
        `This machine is already enrolled as Tailscale device ${status.Self.ID}; revoke or log out before re-enrolling.`,
      );
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("This machine is already enrolled")) throw error;
  }
}

function connectTailscale(binary, grant, deviceName) {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), "nu11ified-enroll-"));
  const authKeyFile = join(temporaryDirectory, "auth-key");
  try {
    writeFileSync(authKeyFile, grant.authKey, { mode: 0o600 });
    chmodSync(authKeyFile, 0o600);
    const command = [
      "up",
      `--auth-key=file:${authKeyFile}`,
      `--advertise-tags=${grant.tags.join(",")}`,
      `--hostname=${deviceName}`,
      "--timeout=2m",
    ];
    const result = spawnSync(binary, command, { stdio: "inherit" });
    if (result.status !== 0) throw new Error(`tailscale up failed (${result.status ?? "signal"}).`);
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
  const status = JSON.parse(execFileSync(binary, ["status", "--json"], { encoding: "utf8" }));
  if (status.BackendState !== "Running" || !status.Self?.ID) {
    throw new Error("Tailscale did not report a running enrolled device.");
  }
  return status.Self.ID;
}

async function main() {
  const args = argumentsFrom(process.argv.slice(2));
  const role = args.role ?? "workstation";
  if (!args.url) usage("--url is required.");
  if (!roles.has(role)) usage("--role must be workstation, home-gateway, t3, or management.");
  const origin = new URL(args.url).origin;
  if (origin !== args.url.replace(/\/$/u, "")) usage("--url must be a bare HTTPS origin.");
  if (new URL(origin).protocol !== "https:" && new URL(origin).hostname !== "localhost") {
    usage("--url must use HTTPS (except localhost development). ");
  }

  const deviceName = args.name ?? hostname();
  const binary = tailscaleBinary();
  requireUnenrolledTailscale(binary);
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveKey"],
  );
  const devicePublicKey = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  const fingerprint = await publicKeyFingerprint(devicePublicKey);
  const created = await requestJson(`${origin}/api/enrollments`, {
    method: "POST",
    body: JSON.stringify({
      name: deviceName,
      hostname: hostname(),
      platform: `${platform()} ${process.arch}`,
      role,
      devicePublicKey,
    }),
  });

  console.log(`\nEnrollment request: ${created.enrollment.id}`);
  console.log(`Role: ${role}`);
  if (created.enrollment.fingerprint !== fingerprint) {
    throw new Error("The broker returned a mismatched device-key fingerprint.");
  }
  console.log(`Device key fingerprint: ${fingerprint}`);
  console.log("\nScan this QR code on your phone and approve with your passkey:\n");
  qrcode.generate(created.approvalUrl, { small: true });
  console.log(`\n${created.approvalUrl}\n`);

  const deadline = Date.parse(created.enrollment.requestExpiresAt);
  let approved;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const result = await requestJson(`${origin}/api/enrollments/${encodeURIComponent(created.enrollment.id)}`, {
      headers: { authorization: `Bearer ${created.pollingSecret}` },
    });
    if (result.enrollment.status === "denied") throw new Error("Enrollment was denied.");
    if (result.enrollment.status === "expired" || result.enrollment.status === "revoked") {
      throw new Error(`Enrollment ${result.enrollment.status}.`);
    }
    if (result.envelope) {
      approved = result;
      break;
    }
    process.stdout.write(".");
  }
  if (!approved) throw new Error("Enrollment request expired before approval.");

  console.log("\nApproval received. Decrypting the machine-specific grant...");
  const grant = await decryptGrant(keyPair.privateKey, approved.envelope, created.enrollment.id);
  if (Date.parse(grant.expiresAt) <= Date.now()) throw new Error("The enrollment grant already expired.");
  if (!grant.bootstrap) throw new Error("The control plane did not return a machine bootstrap manifest.");
  const repository = args.repo ?? process.cwd();
  const stateFile = persistBootstrap(grant.bootstrap, repository);
  console.log(`Saved resumable bootstrap state: ${stateFile}`);
  const tailscaleDeviceId = connectTailscale(binary, grant, deviceName);
  let completionError;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      await requestJson(`${origin}/api/enrollments/${encodeURIComponent(created.enrollment.id)}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${created.pollingSecret}` },
        body: JSON.stringify({
          action: "complete",
          completionSecret: grant.completionSecret,
          tailscaleDeviceId,
        }),
      });
      completionError = undefined;
      break;
    } catch (error) {
      completionError = error;
      if (attempt < 5) await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    }
  }
  if (completionError) throw completionError;
  console.log(`Enrolled ${deviceName} as ${role}; Tailscale device ${tailscaleDeviceId}.`);
  if (args.apply) {
    try {
      applyBootstrap(grant.bootstrap, repository);
      markBootstrapApplied(grant.bootstrap, repository);
      console.log("Machine role configured successfully.");
    } catch (error) {
      console.error("\nEnrollment succeeded, but role setup did not complete.");
      console.error("Fix the reported prerequisite, then run: ./bootstrap.sh apply");
      throw error;
    }
  }
}

main().catch((error) => {
  console.error(`\nEnrollment failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
