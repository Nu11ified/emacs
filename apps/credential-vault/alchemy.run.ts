import * as Alchemy from "alchemy";
import * as Cloudflare from "alchemy/Cloudflare";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type { CliProxyContainer } from "./src/server";

export const VaultBucket = Cloudflare.R2.Bucket("CredentialVaultBucket");
export const CliProxyBucket = Cloudflare.R2.Bucket("CliProxyCredentialBucket");

export class CredentialVaultWebsite extends Cloudflare.Website.Vite<CredentialVaultWebsite>()(
  "CredentialVaultWebsite",
  Effect.gen(function* () {
    const domain = yield* Config.string("VAULT_DOMAIN").pipe(Effect.orDie);
    return {
      domain,
      workersDev: false,
      compatibility: {
        date: "2026-08-01",
        flags: ["nodejs_compat"],
      },
      env: {
        BUCKET: VaultBucket,
        CLIPROXY_BUCKET: CliProxyBucket,
        CLIPROXY: Cloudflare.Container<CliProxyContainer>("CliProxyContainer", {
          className: "CliProxyContainer",
          context: new URL("../..", import.meta.url).pathname,
          dockerfile: "deploy/home-gateway/CLIProxyAPI.Dockerfile",
          instanceType: "lite",
          instances: 0,
          maxInstances: 1,
          observability: { logs: { enabled: true } },
        }),
        LOGIN_RATE_LIMIT: Cloudflare.RateLimit("CredentialVaultLoginRateLimit", {
          namespaceId: 3471,
          simple: { limit: 5, period: 60 },
        }),
        VAULT_USERNAME: Config.redacted("VAULT_USERNAME"),
        VAULT_PASSWORD_SALT: Config.redacted("VAULT_PASSWORD_SALT"),
        VAULT_PASSWORD_HASH: Config.redacted("VAULT_PASSWORD_HASH"),
        VAULT_SESSION_SECRET: Config.redacted("VAULT_SESSION_SECRET"),
        VAULT_ENCRYPTION_KEY: Config.redacted("VAULT_ENCRYPTION_KEY"),
        VAULT_ORIGIN: Config.redacted("VAULT_ORIGIN"),
        VAULT_RP_ID: Config.redacted("VAULT_RP_ID"),
        TAILSCALE_TAILNET: Config.redacted("TAILSCALE_TAILNET"),
        TAILSCALE_OAUTH_CLIENT_ID: Config.redacted("TAILSCALE_OAUTH_CLIENT_ID"),
        TAILSCALE_OAUTH_CLIENT_SECRET: Config.redacted("TAILSCALE_OAUTH_CLIENT_SECRET"),
      },
      assets: {
        runWorkerFirst: true,
      },
      dev: {
        port: 3471,
      },
    };
  }),
) {}

export type CredentialVaultEnv = Cloudflare.InferEnv<
  typeof CredentialVaultWebsite
>;

export default Alchemy.Stack(
  "Nu11ifiedCredentialVault",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const bucket = yield* VaultBucket;
    const cliProxyBucket = yield* CliProxyBucket;
    const website = yield* CredentialVaultWebsite;

    return {
      websiteUrl: website.url.as<string>(),
      bucketName: bucket.bucketName,
      cliProxyBucketName: cliProxyBucket.bucketName,
    };
  }),
);
