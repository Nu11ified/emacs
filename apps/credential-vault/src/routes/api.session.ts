import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { env } from "../env";
import { LoginInputSchema, type LoginInput } from "../lib/contracts";
import { derivePasswordHash, issueSession, secureEqual } from "../lib/server/crypto";
import {
  SESSION_COOKIE,
  jsonResponse,
  requestSession,
  requireSameOrigin,
  sessionCookie,
} from "../lib/server/http";
import {
  clearLoginFailures,
  isLoginBlocked,
  recordLoginFailure,
} from "../lib/server/vault";
import { listPasskeys } from "../lib/server/broker";
import { hasRecentPasskeyStepUp } from "../lib/server/crypto";

function loginIdentity(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "local-development"
  );
}

export const Route = createFileRoute("/api/session")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const session = await requestSession(request, env.VAULT_SESSION_SECRET);
        const passkeyCount = session
          ? (await listPasskeys(env.BUCKET, env.VAULT_ENCRYPTION_KEY)).length
          : undefined;
        return jsonResponse(
          session
            ? {
                authenticated: true,
                csrfToken: session.csrf,
                authMethod: session.authMethod,
                passkeyStepUp: hasRecentPasskeyStepUp(session),
                passkeyCount,
              }
            : { authenticated: false },
        );
      },
      POST: async ({ request }) => {
        if (!requireSameOrigin(request)) {
          return jsonResponse({ error: "Invalid request origin." }, 403);
        }

        const identity = loginIdentity(request);
        const rateLimit = await env.LOGIN_RATE_LIMIT.limit({ key: identity });
        if (!rateLimit.success) {
          return jsonResponse(
            { error: "Too many login attempts. Try again in one minute." },
            429,
          );
        }
        if (
          await isLoginBlocked(env.BUCKET, identity, env.VAULT_SESSION_SECRET)
        ) {
          return jsonResponse(
            { error: "Too many failed attempts. Try again in 15 minutes." },
            429,
          );
        }

        let input: LoginInput;
        try {
          input = await Schema.decodeUnknownPromise(LoginInputSchema)(
            await request.json(),
          );
        } catch {
          return jsonResponse({ error: "Invalid login payload." }, 400);
        }

        const candidateHash = await derivePasswordHash(
          input.password,
          env.VAULT_PASSWORD_SALT,
        );
        const [usernameMatches, passwordMatches] = await Promise.all([
          secureEqual(
            input.username,
            env.VAULT_USERNAME,
            env.VAULT_SESSION_SECRET,
          ),
          secureEqual(
            candidateHash,
            env.VAULT_PASSWORD_HASH,
            env.VAULT_SESSION_SECRET,
          ),
        ]);

        if (!usernameMatches || !passwordMatches) {
          await recordLoginFailure(
            env.BUCKET,
            identity,
            env.VAULT_SESSION_SECRET,
          );
          return jsonResponse({ error: "Invalid username or password." }, 401);
        }

        await clearLoginFailures(env.BUCKET, identity, env.VAULT_SESSION_SECRET);
        const session = await issueSession(
          env.VAULT_USERNAME,
          env.VAULT_SESSION_SECRET,
        );
        return jsonResponse(
          {
            authenticated: true,
            csrfToken: session.payload.csrf,
            authMethod: "password",
            passkeyStepUp: false,
            passkeyCount: (await listPasskeys(env.BUCKET, env.VAULT_ENCRYPTION_KEY)).length,
          },
          200,
          { "set-cookie": sessionCookie(request, session.token) },
        );
      },
      DELETE: async ({ request }) => {
        if (!requireSameOrigin(request)) {
          return jsonResponse({ error: "Invalid request origin." }, 403);
        }
        return jsonResponse(
          { authenticated: false },
          200,
          { "set-cookie": sessionCookie(request, "", 0) },
        );
      },
    },
  },
});
