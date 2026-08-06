import { createFileRoute } from "@tanstack/react-router";
import { env } from "../env";
import { DeviceRoles, type DeviceRole } from "../lib/contracts";
import {
  createEnrollment,
  enrollmentSummary,
  listEnrollments,
} from "../lib/server/broker";
import { jsonResponse, requestSession } from "../lib/server/http";

function sourceIdentity(request: Request): string {
  return request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "local-development";
}

function parseInput(value: unknown): {
  name: string;
  hostname: string;
  platform: string;
  role: DeviceRole;
  devicePublicKey: JsonWebKey;
} | undefined {
  if (!value || typeof value !== "object") return undefined;
  const input = value as Record<string, unknown>;
  if (
    typeof input.name !== "string" ||
    typeof input.hostname !== "string" ||
    typeof input.platform !== "string" ||
    typeof input.role !== "string" ||
    !DeviceRoles.includes(input.role as DeviceRole) ||
    !input.devicePublicKey ||
    typeof input.devicePublicKey !== "object"
  ) return undefined;
  return {
    name: input.name,
    hostname: input.hostname,
    platform: input.platform,
    role: input.role as DeviceRole,
    devicePublicKey: input.devicePublicKey as JsonWebKey,
  };
}

export const Route = createFileRoute("/api/enrollments")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const session = await requestSession(request, env.VAULT_SESSION_SECRET);
        if (!session) return jsonResponse({ error: "Authentication required." }, 401);
        const enrollments = await listEnrollments(env.BUCKET, env.VAULT_ENCRYPTION_KEY);
        return jsonResponse({ enrollments: enrollments.map(enrollmentSummary) });
      },
      POST: async ({ request }) => {
        const rateLimit = await env.LOGIN_RATE_LIMIT.limit({
          key: `enrollment:${sourceIdentity(request)}`,
        });
        if (!rateLimit.success) {
          return jsonResponse({ error: "Too many enrollment requests. Try again shortly." }, 429);
        }
        const input = parseInput(await request.json().catch(() => undefined));
        if (!input) return jsonResponse({ error: "Invalid enrollment request." }, 400);
        try {
          const { enrollment, pollingSecret } = await createEnrollment(
            env.BUCKET,
            env.VAULT_ENCRYPTION_KEY,
            env.VAULT_SESSION_SECRET,
            input,
          );
          return jsonResponse({
            enrollment: enrollmentSummary(enrollment),
            pollingSecret,
            approvalUrl: `${env.VAULT_ORIGIN}/?enrollment=${encodeURIComponent(enrollment.id)}`,
          }, 201);
        } catch (error) {
          return jsonResponse({ error: error instanceof Error ? error.message : "Enrollment failed." }, 400);
        }
      },
    },
  },
});
