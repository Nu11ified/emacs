import type {
  ControlPlaneConfig,
  ControlPlaneConfigInput,
  DeviceBootstrapManifest,
  DeviceRole,
} from "../contracts";
import { decryptJson, encryptJson, randomBase64Url } from "./crypto";

const CONTROL_PLANE_OBJECT = "control-plane/v1.json";

function optional(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed || undefined;
}

function httpsUrl(value: string, name: string): string {
  const trimmed = value.trim().replace(/\/+$/u, "");
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "https:" || parsed.origin !== trimmed) {
    throw new Error(`${name} must be a bare HTTPS origin.`);
  }
  return trimmed;
}

export function validateControlPlaneInput(
  input: ControlPlaneConfigInput,
): ControlPlaneConfigInput {
  const objectStoreEndpoint = httpsUrl(input.objectStoreEndpoint, "Object-store endpoint");
  const objectStoreBucket = input.objectStoreBucket.trim();
  const objectStoreAccessKey = input.objectStoreAccessKey.trim();
  const objectStoreSecretKey = input.objectStoreSecretKey.trim();
  const tailscaleCapability = input.tailscaleCapability.trim();
  if (
    !objectStoreBucket ||
    !objectStoreAccessKey ||
    !objectStoreSecretKey ||
    !tailscaleCapability
  ) {
    throw new Error("Gateway capability and all object-store fields are required.");
  }
  return {
    gatewayInferenceUrl: httpsUrl(input.gatewayInferenceUrl, "Gateway inference URL"),
    gatewayManagementUrl: input.gatewayManagementUrl
      ? httpsUrl(input.gatewayManagementUrl, "Gateway management URL")
      : undefined,
    tailscaleCapability,
    tailscaleAllowedLogins: optional(input.tailscaleAllowedLogins),
    cloudflareTeamDomain: input.cloudflareTeamDomain
      ? httpsUrl(input.cloudflareTeamDomain, "Cloudflare team domain")
      : undefined,
    cloudflareAccessAud: optional(input.cloudflareAccessAud),
    cloudflareAllowedEmails: optional(input.cloudflareAllowedEmails),
    cloudflareTunnelToken: optional(input.cloudflareTunnelToken),
    objectStoreEndpoint,
    objectStoreBucket,
    objectStoreAccessKey,
    objectStoreSecretKey,
  };
}

export async function readControlPlaneConfig(
  bucket: R2Bucket,
  encryptionKey: string,
): Promise<ControlPlaneConfig | undefined> {
  const object = await bucket.get(CONTROL_PLANE_OBJECT);
  if (!object) return undefined;
  return decryptJson<ControlPlaneConfig>(await object.json(), encryptionKey);
}

export async function writeControlPlaneConfig(
  bucket: R2Bucket,
  cliproxyBucket: R2Bucket,
  encryptionKey: string,
  input: ControlPlaneConfigInput,
  current?: ControlPlaneConfig,
): Promise<ControlPlaneConfig> {
  const validated = validateControlPlaneInput(input);
  const config: ControlPlaneConfig = {
    ...validated,
    version: 1,
    cliproxyInferenceKey: current?.cliproxyInferenceKey ?? randomBase64Url(32),
    cliproxyManagementKey: current?.cliproxyManagementKey ?? randomBase64Url(32),
    updatedAt: new Date().toISOString(),
  };
  const encrypted = await encryptJson(config, encryptionKey);
  await bucket.put(CONTROL_PLANE_OBJECT, JSON.stringify(encrypted), {
    httpMetadata: { contentType: "application/json" },
  });
  await cliproxyBucket.put("config/config.yaml", cliProxyConfig(config), {
    httpMetadata: { contentType: "application/x-yaml" },
  });
  return config;
}

export function bootstrapManifest(
  config: ControlPlaneConfig,
  controlPlaneUrl: string,
  role: DeviceRole,
  deviceToken: string,
): DeviceBootstrapManifest {
  return {
    version: 1,
    role,
    controlPlaneUrl,
    gatewayInferenceUrl: config.gatewayInferenceUrl,
    deviceToken,
    configurationVersion: config.updatedAt,
    ...(role === "home-gateway"
      ? {
          gateway: {
            tailscaleCapability: config.tailscaleCapability,
            tailscaleAllowedLogins: config.tailscaleAllowedLogins,
            cloudflareTeamDomain: config.cloudflareTeamDomain,
            cloudflareAccessAud: config.cloudflareAccessAud,
            cloudflareAllowedEmails: config.cloudflareAllowedEmails,
            cloudflareTunnelToken: config.cloudflareTunnelToken,
            cliproxyInferenceKey: config.cliproxyInferenceKey,
            cliproxyManagementKey: config.cliproxyManagementKey,
            objectStoreEndpoint: config.objectStoreEndpoint,
            objectStoreBucket: config.objectStoreBucket,
            objectStoreAccessKey: config.objectStoreAccessKey,
            objectStoreSecretKey: config.objectStoreSecretKey,
          },
        }
      : {}),
  };
}

function yamlString(value: string): string {
  return JSON.stringify(value);
}

function cliProxyConfig(config: ControlPlaneConfig): string {
  return `host: "0.0.0.0"
port: 8317
tls:
  enable: false
remote-management:
  allow-remote: true
  secret-key: ${yamlString(config.cliproxyManagementKey)}
  disable-control-panel: false
  disable-auto-update-panel: true
api-keys:
  - ${yamlString(config.cliproxyInferenceKey)}
debug: false
logging-to-file: true
logs-max-total-size-mb: 1024
usage-statistics-enabled: true
routing:
  strategy: "round-robin"
  session-affinity: true
  session-affinity-ttl: "1h"
`;
}
