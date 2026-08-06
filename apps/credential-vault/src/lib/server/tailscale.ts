import type { DeviceRole } from "../contracts";

const API_ORIGIN = "https://api.tailscale.com";

export const ROLE_TAGS: Readonly<Record<DeviceRole, ReadonlyArray<string>>> = {
  workstation: ["tag:development"],
  "home-gateway": ["tag:ai-gateway"],
  t3: ["tag:t3"],
  management: ["tag:management"],
};

interface TailscaleConfig {
  readonly tailnet: string;
  readonly clientId: string;
  readonly clientSecret: string;
}

async function accessToken(config: TailscaleConfig): Promise<string> {
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });
  const response = await fetch(`${API_ORIGIN}/api/v2/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const result = (await response.json()) as { access_token?: string; message?: string };
  if (!response.ok || !result.access_token) {
    throw new Error(result.message ?? `Tailscale OAuth failed (${response.status}).`);
  }
  return result.access_token;
}

async function authorizedFetch(
  config: TailscaleConfig,
  path: string,
  init: RequestInit,
): Promise<Response> {
  const token = await accessToken(config);
  return fetch(`${API_ORIGIN}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
  });
}

export async function createEnrollmentKey(
  config: TailscaleConfig,
  role: DeviceRole,
): Promise<{ readonly id: string; readonly key: string; readonly expires: string; readonly tags: ReadonlyArray<string> }> {
  const tags = ROLE_TAGS[role];
  const response = await authorizedFetch(
    config,
    `/api/v2/tailnet/${encodeURIComponent(config.tailnet)}/keys`,
    {
      method: "POST",
      body: JSON.stringify({
        capabilities: {
          devices: {
            create: {
              reusable: false,
              ephemeral: false,
              preauthorized: true,
              tags,
            },
          },
        },
        expirySeconds: 10 * 60,
        description: `Nu11ified ${role} device enrollment`,
      }),
    },
  );
  const result = (await response.json()) as {
    id?: string;
    key?: string;
    expires?: string;
    message?: string;
  };
  if (!response.ok || !result.id || !result.key || !result.expires) {
    throw new Error(result.message ?? `Tailscale auth-key creation failed (${response.status}).`);
  }
  return { id: result.id, key: result.key, expires: result.expires, tags };
}

export async function revokeEnrollmentKey(
  config: TailscaleConfig,
  keyId: string,
): Promise<void> {
  const response = await authorizedFetch(
    config,
    `/api/v2/tailnet/${encodeURIComponent(config.tailnet)}/keys/${encodeURIComponent(keyId)}`,
    { method: "DELETE" },
  );
  if (!response.ok && response.status !== 404) {
    throw new Error(`Tailscale auth-key revocation failed (${response.status}).`);
  }
}

export async function removeDevice(
  config: TailscaleConfig,
  deviceId: string,
): Promise<void> {
  const response = await authorizedFetch(
    config,
    `/api/v2/device/${encodeURIComponent(deviceId)}`,
    { method: "DELETE" },
  );
  if (!response.ok && response.status !== 404) {
    throw new Error(`Tailscale device removal failed (${response.status}).`);
  }
}

export async function expireDevice(
  config: TailscaleConfig,
  deviceId: string,
): Promise<void> {
  const response = await authorizedFetch(
    config,
    `/api/v2/device/${encodeURIComponent(deviceId)}/expire`,
    { method: "POST" },
  );
  if (!response.ok && response.status !== 404) {
    throw new Error(`Tailscale device expiration failed (${response.status}).`);
  }
}

export async function verifyEnrolledDevice(
  config: TailscaleConfig,
  deviceId: string,
  requiredTags: ReadonlyArray<string>,
): Promise<void> {
  const response = await authorizedFetch(
    config,
    `/api/v2/device/${encodeURIComponent(deviceId)}`,
    { method: "GET" },
  );
  const result = (await response.json()) as { tags?: ReadonlyArray<string>; message?: string };
  if (!response.ok) {
    throw new Error(result.message ?? `Tailscale device verification failed (${response.status}).`);
  }
  if (!requiredTags.every((tag) => result.tags?.includes(tag))) {
    throw new Error("The enrolled Tailscale device does not have the approved role tags.");
  }
}
