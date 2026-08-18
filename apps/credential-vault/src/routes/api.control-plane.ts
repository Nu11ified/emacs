import { createFileRoute } from "@tanstack/react-router";
import { env } from "../env";
import type { ControlPlaneConfigInput } from "../lib/contracts";
import {
  readControlPlaneConfig,
  writeControlPlaneConfig,
} from "../lib/server/control-plane";
import {
  jsonResponse,
  requestSession,
  requireMutationSession,
} from "../lib/server/http";
import { hasRecentPasskeyStepUp } from "../lib/server/crypto";

function parseInput(value: unknown): ControlPlaneConfigInput | undefined {
  if (!value || typeof value !== "object") return undefined;
  const input = value as Record<string, unknown>;
  const required = [
    "gatewayInferenceUrl",
    "tailscaleCapability",
    "objectStoreEndpoint",
    "objectStoreBucket",
    "objectStoreAccessKey",
    "objectStoreSecretKey",
  ] as const;
  if (required.some((name) => typeof input[name] !== "string")) return undefined;
  const stringOrUndefined = (name: string) =>
    typeof input[name] === "string" ? input[name] as string : undefined;
  return {
    gatewayInferenceUrl: input.gatewayInferenceUrl as string,
    gatewayManagementUrl: stringOrUndefined("gatewayManagementUrl"),
    tailscaleCapability: input.tailscaleCapability as string,
    tailscaleAllowedLogins: stringOrUndefined("tailscaleAllowedLogins"),
    cloudflareTeamDomain: stringOrUndefined("cloudflareTeamDomain"),
    cloudflareAccessAud: stringOrUndefined("cloudflareAccessAud"),
    cloudflareAllowedEmails: stringOrUndefined("cloudflareAllowedEmails"),
    cloudflareTunnelToken: stringOrUndefined("cloudflareTunnelToken"),
    objectStoreEndpoint: input.objectStoreEndpoint as string,
    objectStoreBucket: input.objectStoreBucket as string,
    objectStoreAccessKey: input.objectStoreAccessKey as string,
    objectStoreSecretKey: input.objectStoreSecretKey as string,
  };
}

export const Route = createFileRoute("/api/control-plane")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const session = await requestSession(request, env.VAULT_SESSION_SECRET);
        if (!session) return jsonResponse({ error: "Authentication required." }, 401);
        const config = await readControlPlaneConfig(env.BUCKET, env.VAULT_ENCRYPTION_KEY);
        return jsonResponse({ config });
      },
      PUT: async ({ request }) => {
        const session = await requireMutationSession(request, env.VAULT_SESSION_SECRET);
        if (!session || !hasRecentPasskeyStepUp(session)) {
          return jsonResponse({ error: "A recent passkey check is required." }, 403);
        }
        const input = parseInput(await request.json().catch(() => undefined));
        if (!input) return jsonResponse({ error: "Invalid control-plane configuration." }, 400);
        try {
          const current = await readControlPlaneConfig(env.BUCKET, env.VAULT_ENCRYPTION_KEY);
          const config = await writeControlPlaneConfig(
            env.BUCKET,
            env.CLIPROXY_BUCKET,
            env.VAULT_ENCRYPTION_KEY,
            input,
            current,
          );
          return jsonResponse({ config });
        } catch (error) {
          return jsonResponse({ error: error instanceof Error ? error.message : "Configuration failed." }, 400);
        }
      },
    },
  },
});
