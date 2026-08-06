import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { env } from "../env";
import {
  CredentialInputSchema,
  type CredentialInput,
  validateCredentialInput,
} from "../lib/contracts";
import { jsonResponse, requireMutationSession } from "../lib/server/http";
import { readVault, writeVault } from "../lib/server/vault";

export const Route = createFileRoute("/api/credentials/$id")({
  server: {
    handlers: {
      PUT: async ({ request, params }) => {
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

        const records = await readVault(env.BUCKET, env.VAULT_ENCRYPTION_KEY);
        const index = records.findIndex((record) => record.id === params.id);
        if (index < 0) return jsonResponse({ error: "Credential not found." }, 404);
        const updated = {
          ...records[index],
          ...input,
          updatedAt: new Date().toISOString(),
        };
        const next = [...records];
        next[index] = updated;
        await writeVault(env.BUCKET, env.VAULT_ENCRYPTION_KEY, next);
        return jsonResponse({ credential: updated });
      },
      DELETE: async ({ request, params }) => {
        const session = await requireMutationSession(
          request,
          env.VAULT_SESSION_SECRET,
        );
        if (!session) return jsonResponse({ error: "Invalid session or CSRF token." }, 403);

        const records = await readVault(env.BUCKET, env.VAULT_ENCRYPTION_KEY);
        const next = records.filter((record) => record.id !== params.id);
        if (next.length === records.length) {
          return jsonResponse({ error: "Credential not found." }, 404);
        }
        await writeVault(env.BUCKET, env.VAULT_ENCRYPTION_KEY, next);
        return jsonResponse({ deleted: true });
      },
    },
  },
});
