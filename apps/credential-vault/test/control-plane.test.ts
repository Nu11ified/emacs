import { describe, expect, it } from "vitest";
import { randomBase64 } from "../src/lib/server/crypto";
import {
  bootstrapManifest,
  readControlPlaneConfig,
  validateControlPlaneInput,
  writeControlPlaneConfig,
} from "../src/lib/server/control-plane";

class MemoryBucket {
  readonly objects = new Map<string, string>();

  async get(key: string) {
    const value = this.objects.get(key);
    if (value === undefined) return null;
    return {
      json: async () => JSON.parse(value),
      text: async () => value,
    };
  }

  async put(key: string, value: string) {
    this.objects.set(key, value);
    return {};
  }
}

const input = {
  gatewayInferenceUrl: "https://gateway.example.ts.net",
  gatewayManagementUrl: "https://ai-admin.example.com",
  tailscaleCapability: "example.com/cap/ai-gateway",
  tailscaleAllowedLogins: "owner@example.com",
  cloudflareTeamDomain: "https://team.cloudflareaccess.com",
  cloudflareAccessAud: "audience",
  cloudflareAllowedEmails: "owner@example.com",
  cloudflareTunnelToken: "tunnel-token",
  objectStoreEndpoint: "https://account.r2.cloudflarestorage.com",
  objectStoreBucket: "cliproxy-private",
  objectStoreAccessKey: "r2-access",
  objectStoreSecretKey: "r2-secret",
};

describe("control-plane configuration", () => {
  it("stores encrypted desired state and seeds CLIProxy's native object store", async () => {
    const vault = new MemoryBucket();
    const cliproxy = new MemoryBucket();
    const encryptionKey = randomBase64(32);
    const config = await writeControlPlaneConfig(
      vault as unknown as R2Bucket,
      cliproxy as unknown as R2Bucket,
      encryptionKey,
      input,
    );

    await expect(readControlPlaneConfig(
      vault as unknown as R2Bucket,
      encryptionKey,
    )).resolves.toEqual(config);
    expect(cliproxy.objects.get("config/config.yaml")).toContain(config.cliproxyInferenceKey);
    expect(cliproxy.objects.get("config/config.yaml")).toContain(config.cliproxyManagementKey);
  });

  it("issues role-minimized machine manifests", async () => {
    const vault = new MemoryBucket();
    const cliproxy = new MemoryBucket();
    const config = await writeControlPlaneConfig(
      vault as unknown as R2Bucket,
      cliproxy as unknown as R2Bucket,
      randomBase64(32),
      input,
    );
    expect(bootstrapManifest(config, "https://vault.example.com", "workstation")).not.toHaveProperty("gateway");
    expect(bootstrapManifest(config, "https://vault.example.com", "home-gateway")).toMatchObject({
      gateway: {
        objectStoreBucket: "cliproxy-private",
        cliproxyInferenceKey: config.cliproxyInferenceKey,
      },
    });
  });

  it("requires HTTPS service origins", () => {
    expect(() => validateControlPlaneInput({
      ...input,
      gatewayInferenceUrl: "http://gateway.example.com",
    })).toThrow("bare HTTPS origin");
  });
});
