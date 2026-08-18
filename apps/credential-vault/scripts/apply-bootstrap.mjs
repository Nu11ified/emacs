import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const STATE_FILE = join(homedir(), ".config", "nu11ified", "bootstrap.json");

function run(repository, args, extraEnvironment = {}) {
  const command = join(repository, "bootstrap.sh");
  const result = spawnSync(command, args, {
    cwd: repository,
    env: { ...process.env, ...extraEnvironment },
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed (${result.status ?? "signal"}).`);
  }
}

function requireManifest(manifest) {
  if (
    !manifest ||
    manifest.version !== 1 ||
    typeof manifest.role !== "string" ||
    typeof manifest.controlPlaneUrl !== "string" ||
    typeof manifest.gatewayInferenceUrl !== "string" ||
    typeof manifest.deviceToken !== "string"
  ) {
    throw new Error("The stored bootstrap manifest is invalid or unsupported.");
  }
  return manifest;
}

export function persistBootstrap(manifest, repository) {
  const state = {
    manifest: requireManifest(manifest),
    repository: resolve(repository),
    savedAt: new Date().toISOString(),
    applied: false,
  };
  mkdirSync(dirname(STATE_FILE), { recursive: true, mode: 0o700 });
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  chmodSync(STATE_FILE, 0o600);
  return STATE_FILE;
}

export function applyBootstrap(manifest, repository) {
  const validated = requireManifest(manifest);
  const repo = resolve(repository);
  if (!existsSync(join(repo, "bootstrap.sh"))) {
    throw new Error(`Emacs repository not found: ${repo}`);
  }
  switch (validated.role) {
    case "workstation":
    case "t3":
      run(repo, ["workstation"], {
        T3_GATEWAY_URL: validated.gatewayInferenceUrl,
        T3_GATEWAY_TOKEN: validated.deviceToken,
      });
      break;
    case "home-gateway": {
      const gateway = validated.gateway;
      if (!gateway) throw new Error("The gateway bootstrap manifest is missing.");
      const environment = {
        TAILSCALE_ALLOWED_LOGINS: gateway.tailscaleAllowedLogins ?? "",
        TAILSCALE_REQUIRED_CAPABILITY: gateway.tailscaleCapability,
        CLOUDFLARE_TEAM_DOMAIN: gateway.cloudflareTeamDomain ?? "",
        CLOUDFLARE_ACCESS_AUD: gateway.cloudflareAccessAud ?? "",
        CLOUDFLARE_ALLOWED_EMAILS: gateway.cloudflareAllowedEmails ?? "",
        CLOUDFLARE_TUNNEL_TOKEN: gateway.cloudflareTunnelToken ?? "",
        CLIPROXY_INFERENCE_KEY: gateway.cliproxyInferenceKey,
        CLIPROXY_MANAGEMENT_KEY: gateway.cliproxyManagementKey,
        OBJECTSTORE_ENDPOINT: gateway.objectStoreEndpoint,
        OBJECTSTORE_BUCKET: gateway.objectStoreBucket,
        OBJECTSTORE_ACCESS_KEY: gateway.objectStoreAccessKey,
        OBJECTSTORE_SECRET_KEY: gateway.objectStoreSecretKey,
      };
      run(repo, ["home-gateway", "init"], environment);
      run(repo, ["home-gateway", "up"], environment);
      run(repo, ["home-gateway", "tailnet"], environment);
      if (gateway.cloudflareTunnelToken) {
        run(repo, ["home-gateway", "cloudflare-up"], environment);
      }
      break;
    }
    case "management":
      break;
    default:
      throw new Error(`Unsupported machine role: ${validated.role}`);
  }
}

export function markBootstrapApplied(manifest, repository) {
  const safeManifest = {
    version: manifest.version,
    role: manifest.role,
    controlPlaneUrl: manifest.controlPlaneUrl,
    gatewayInferenceUrl: manifest.gatewayInferenceUrl,
    configurationVersion: manifest.configurationVersion,
  };
  writeFileSync(STATE_FILE, `${JSON.stringify({
    manifest: safeManifest,
    repository: resolve(repository),
    savedAt: new Date().toISOString(),
    applied: true,
  }, null, 2)}\n`, { mode: 0o600 });
  chmodSync(STATE_FILE, 0o600);
}

export function applyStoredBootstrap() {
  if (!existsSync(STATE_FILE)) {
    throw new Error(`No pending bootstrap manifest exists at ${STATE_FILE}.`);
  }
  const state = JSON.parse(readFileSync(STATE_FILE, "utf8"));
  applyBootstrap(state.manifest, state.repository);
  markBootstrapApplied(state.manifest, state.repository);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    applyStoredBootstrap();
    console.log("Machine bootstrap applied successfully.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
