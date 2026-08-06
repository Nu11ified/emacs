import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { env } from "../env";
import {
  CredentialInputSchema,
  type CredentialInput,
  type CredentialRecord,
  validateCredentialInput,
} from "../lib/contracts";
import {
  jsonResponse,
  requestSession,
  requireMutationSession,
} from "../lib/server/http";
import { readVault, writeVault } from "../lib/server/vault";

export const Route = createFileRoute("/api/credentials")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const session = await requestSession(request, env.VAULT_SESSION_SECRET);
        if (!session) return jsonResponse({ error: "Authentication required." }, 401);

        const records = await readVault(env.BUCKET, env.VAULT_ENCRYPTION_KEY);
        return jsonResponse({ credentials: records });
      },
      POST: async ({ request }) => {
        const session = await requireMutationSession(
          request,
          env.VAULT_SESSION_SECRET,
        );
        if (!session) return jsonResponse({ error: "Invalid session or CSRF token." }, 403);

        let input: CredentialInput;
        try {
          input = validateCredentialInput(
            await Schema.decodeUnknownPromise(CredentialInputSchema)(
              await request.json(),
            ),
          );
        } catch (error) {
          return jsonResponse(
            { error: error instanceof Error ? error.message : "Invalid credential." },
            400,
          );
        }

        const now = new Date().toISOString();
        const record: CredentialRecord = {
          ...input,
          id: crypto.randomUUID(),
          createdAt: now,
          updatedAt: now,
        };
        const records = await readVault(env.BUCKET, env.VAULT_ENCRYPTION_KEY);
        await writeVault(env.BUCKET, env.VAULT_ENCRYPTION_KEY, [...records, record]);
        return jsonResponse({ credential: record }, 201);
      },
    },
  },
});
