import handler, { createServerEntry } from "@tanstack/react-start/server-entry";
import { Container, getContainer } from "@cloudflare/containers";
import type { CredentialVaultEnv } from "../alchemy.run";
import { env } from "./env";
import { authorizeDeviceToken } from "./lib/server/broker";
import { readControlPlaneConfig } from "./lib/server/control-plane";

export class CliProxyContainer extends Container<CredentialVaultEnv> {
  defaultPort = 8317;
  sleepAfter = "2m";
  private readonly storage: DurableObjectStorage;

  constructor(ctx: DurableObjectState, containerEnv: CredentialVaultEnv) {
    super(ctx, containerEnv);
    this.storage = ctx.storage;
  }

  async configure(version: string, envVars: Record<string, string>): Promise<void> {
    this.envVars = envVars;
    const current = await this.storage.get<string>("configuration-version");
    if (current === version) return;
    const state = await this.getState();
    if (state.status === "running" || state.status === "healthy") {
      await this.stop();
    }
    await this.storage.put("configuration-version", version);
  }
}

const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data:",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
].join("; ");

export default createServerEntry({
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/v1" || url.pathname.startsWith("/v1/")) {
      return proxyInference(request);
    }
    const response = await handler.fetch(request);
    const secured = new Response(response.body, response);
    secured.headers.set("content-security-policy", contentSecurityPolicy);
    secured.headers.set("referrer-policy", "no-referrer");
    secured.headers.set("x-content-type-options", "nosniff");
    secured.headers.set("x-frame-options", "DENY");
    secured.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
    if (new URL(request.url).protocol === "https:") {
      secured.headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
    }
    return secured;
  },
});

async function proxyInference(request: Request): Promise<Response> {
  const authorization = request.headers.get("authorization");
  const token = authorization?.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : undefined;
  if (
    !token ||
    !(await authorizeDeviceToken(
      env.BUCKET,
      env.VAULT_ENCRYPTION_KEY,
      env.VAULT_SESSION_SECRET,
      token,
    ))
  ) {
    return new Response(JSON.stringify({ error: "Active device enrollment required." }), {
      status: 401,
      headers: {
        "cache-control": "no-store",
        "content-type": "application/json",
        "www-authenticate": "Bearer",
      },
    });
  }
  const config = await readControlPlaneConfig(env.BUCKET, env.VAULT_ENCRYPTION_KEY);
  if (!config) {
    return new Response(JSON.stringify({ error: "Control plane is not configured." }), {
      status: 503,
      headers: { "cache-control": "no-store", "content-type": "application/json" },
    });
  }
  const container = getContainer(env.CLIPROXY, "primary");
  await container.configure(config.updatedAt, {
    OBJECTSTORE_ENDPOINT: config.objectStoreEndpoint,
    OBJECTSTORE_BUCKET: config.objectStoreBucket,
    OBJECTSTORE_ACCESS_KEY: config.objectStoreAccessKey,
    OBJECTSTORE_SECRET_KEY: config.objectStoreSecretKey,
    OBJECTSTORE_LOCAL_PATH: "/state",
  });
  const headers = new Headers(request.headers);
  headers.set("authorization", `Bearer ${config.cliproxyInferenceKey}`);
  headers.delete("cookie");
  const response = await container.fetch(new Request(request, { headers }));
  const secured = new Response(response.body, response);
  secured.headers.set("cache-control", "no-store");
  return secured;
}
