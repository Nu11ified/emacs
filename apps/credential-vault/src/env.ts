import * as cloudflare from "cloudflare:workers";
import type { CredentialVaultEnv } from "../alchemy.run";

// TanStack Start evaluates route modules outside a Worker request during dev.
// Delay every binding access until a handler actually runs.
export const env = new Proxy({} as CredentialVaultEnv, {
  get(_target, property) {
    return cloudflare.env[property as keyof typeof cloudflare.env];
  },
});
