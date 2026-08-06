import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticatorTransportFuture,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { createFileRoute } from "@tanstack/react-router";
import { env } from "../env";
import {
  consumeChallenge,
  createChallenge,
  getPasskey,
  listPasskeys,
  publicKeyBytes,
  savePasskey,
  storedPublicKey,
} from "../lib/server/broker";
import { hasRecentPasskeyStepUp, issueSession } from "../lib/server/crypto";
import {
  jsonResponse,
  requestSession,
  requireMutationSession,
  requireSameOrigin,
  sessionCookie,
} from "../lib/server/http";

type PasskeyAction =
  | { readonly action: "registration-options" }
  | { readonly action: "register"; readonly flowId: string; readonly name: string; readonly response: RegistrationResponseJSON }
  | { readonly action: "authentication-options" }
  | { readonly action: "authenticate"; readonly flowId: string; readonly response: AuthenticationResponseJSON };

function parseAction(value: unknown): PasskeyAction | undefined {
  if (!value || typeof value !== "object" || !("action" in value)) return undefined;
  return value as PasskeyAction;
}

function transports(value: ReadonlyArray<string> | undefined): Array<AuthenticatorTransportFuture> | undefined {
  return value as Array<AuthenticatorTransportFuture> | undefined;
}

function sourceIdentity(request: Request): string {
  return request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "local-development";
}

export const Route = createFileRoute("/api/passkeys")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const session = await requestSession(request, env.VAULT_SESSION_SECRET);
        if (!session) return jsonResponse({ error: "Authentication required." }, 401);
        const passkeys = await listPasskeys(env.BUCKET, env.VAULT_ENCRYPTION_KEY);
        return jsonResponse({
          passkeys: passkeys.map(({ id, name, createdAt, lastUsedAt }) => ({
            id,
            name,
            createdAt,
            lastUsedAt,
          })),
        });
      },
      POST: async ({ request }) => {
        if (!requireSameOrigin(request)) {
          return jsonResponse({ error: "Invalid request origin." }, 403);
        }
        const action = parseAction(await request.json().catch(() => undefined));
        if (!action) return jsonResponse({ error: "Invalid passkey request." }, 400);

        if (action.action === "authentication-options") {
          const passkeys = await listPasskeys(env.BUCKET, env.VAULT_ENCRYPTION_KEY);
          if (passkeys.length === 0) {
            return jsonResponse({ error: "No passkey has been registered yet." }, 409);
          }
          const options = await generateAuthenticationOptions({
            rpID: env.VAULT_RP_ID,
            userVerification: "required",
            allowCredentials: passkeys.map((passkey) => ({
              id: passkey.id,
              transports: transports(passkey.transports),
            })),
          });
          const flowId = await createChallenge(
            env.BUCKET,
            env.VAULT_ENCRYPTION_KEY,
            "authentication",
            options.challenge,
          );
          return jsonResponse({ flowId, options });
        }

        if (action.action === "authenticate") {
          const rateLimit = await env.LOGIN_RATE_LIMIT.limit({
            key: `passkey:${sourceIdentity(request)}`,
          });
          if (!rateLimit.success) {
            return jsonResponse({ error: "Too many passkey attempts. Try again shortly." }, 429);
          }
          const challenge = await consumeChallenge(
            env.BUCKET,
            env.VAULT_ENCRYPTION_KEY,
            action.flowId,
            "authentication",
          );
          if (!challenge) return jsonResponse({ error: "Passkey challenge expired." }, 400);
          const passkey = await getPasskey(
            env.BUCKET,
            env.VAULT_ENCRYPTION_KEY,
            action.response.id,
          );
          if (!passkey) return jsonResponse({ error: "Unknown passkey." }, 401);
          const verification = await verifyAuthenticationResponse({
            response: action.response,
            expectedChallenge: challenge.challenge,
            expectedOrigin: env.VAULT_ORIGIN,
            expectedRPID: env.VAULT_RP_ID,
            requireUserVerification: true,
            credential: {
              id: passkey.id,
              publicKey: publicKeyBytes(passkey),
              counter: passkey.counter,
              transports: transports(passkey.transports),
            },
          }).catch(() => undefined);
          if (!verification) return jsonResponse({ error: "Passkey verification failed." }, 401);
          if (!verification.verified) return jsonResponse({ error: "Passkey verification failed." }, 401);
          await savePasskey(env.BUCKET, env.VAULT_ENCRYPTION_KEY, {
            ...passkey,
            counter: verification.authenticationInfo.newCounter,
            lastUsedAt: new Date().toISOString(),
          });
          const session = await issueSession(
            env.VAULT_USERNAME,
            env.VAULT_SESSION_SECRET,
            Date.now(),
            "passkey",
          );
          return jsonResponse(
            {
              authenticated: true,
              csrfToken: session.payload.csrf,
              authMethod: "passkey",
              passkeyStepUp: true,
            },
            200,
            { "set-cookie": sessionCookie(request, session.token) },
          );
        }

        const session = await requireMutationSession(request, env.VAULT_SESSION_SECRET);
        if (!session) return jsonResponse({ error: "Authentication and CSRF proof required." }, 401);
        const existing = await listPasskeys(env.BUCKET, env.VAULT_ENCRYPTION_KEY);
        if (existing.length > 0 && !hasRecentPasskeyStepUp(session)) {
          return jsonResponse({ error: "A recent passkey check is required to add another passkey." }, 403);
        }

        if (action.action === "registration-options") {
          const options = await generateRegistrationOptions({
            rpName: "Nu11ified Enrollment Broker",
            rpID: env.VAULT_RP_ID,
            userName: env.VAULT_USERNAME,
            userDisplayName: env.VAULT_USERNAME,
            userID: new TextEncoder().encode(env.VAULT_USERNAME),
            attestationType: "none",
            authenticatorSelection: {
              residentKey: "required",
              userVerification: "required",
            },
            excludeCredentials: existing.map((passkey) => ({
              id: passkey.id,
              transports: transports(passkey.transports),
            })),
          });
          const flowId = await createChallenge(
            env.BUCKET,
            env.VAULT_ENCRYPTION_KEY,
            "registration",
            options.challenge,
          );
          return jsonResponse({ flowId, options });
        }

        const challenge = await consumeChallenge(
          env.BUCKET,
          env.VAULT_ENCRYPTION_KEY,
          action.flowId,
          "registration",
        );
        if (!challenge) return jsonResponse({ error: "Passkey challenge expired." }, 400);
        const verification = await verifyRegistrationResponse({
          response: action.response,
          expectedChallenge: challenge.challenge,
          expectedOrigin: env.VAULT_ORIGIN,
          expectedRPID: env.VAULT_RP_ID,
          requireUserVerification: true,
        }).catch(() => undefined);
        if (!verification) return jsonResponse({ error: "Passkey registration failed." }, 400);
        if (!verification.verified || !verification.registrationInfo) {
          return jsonResponse({ error: "Passkey registration failed." }, 400);
        }
        const credential = verification.registrationInfo.credential;
        await savePasskey(env.BUCKET, env.VAULT_ENCRYPTION_KEY, {
          id: credential.id,
          publicKey: storedPublicKey(credential.publicKey),
          counter: credential.counter,
          transports: action.response.response.transports,
          name: action.name.trim().slice(0, 128) || "Passkey",
          createdAt: new Date().toISOString(),
        });
        return jsonResponse({ registered: true, id: credential.id });
      },
    },
  },
});
