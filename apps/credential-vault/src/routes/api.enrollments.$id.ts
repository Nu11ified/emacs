import { createFileRoute } from "@tanstack/react-router";
import { env } from "../env";
import {
  enrollmentSummary,
  claimPendingEnrollment,
  getEnrollment,
  pollingSecretMatches,
  saveEnrollment,
} from "../lib/server/broker";
import {
  encryptForDevice,
  hasRecentPasskeyStepUp,
  opaqueIdentifier,
  randomBase64Url,
  secureEqual,
} from "../lib/server/crypto";
import {
  jsonResponse,
  requestSession,
  requireMutationSession,
} from "../lib/server/http";
import {
  createEnrollmentKey,
  expireDevice,
  removeDevice,
  revokeEnrollmentKey,
  verifyEnrolledDevice,
} from "../lib/server/tailscale";
import {
  bootstrapManifest,
  readControlPlaneConfig,
} from "../lib/server/control-plane";

function tailscaleConfig() {
  return {
    tailnet: env.TAILSCALE_TAILNET,
    clientId: env.TAILSCALE_OAUTH_CLIENT_ID,
    clientSecret: env.TAILSCALE_OAUTH_CLIENT_SECRET,
  };
}

function bearer(request: Request): string | undefined {
  const value = request.headers.get("authorization");
  return value?.startsWith("Bearer ") ? value.slice(7) : undefined;
}

async function requireStepUp(request: Request) {
  const session = await requireMutationSession(request, env.VAULT_SESSION_SECRET);
  return session && hasRecentPasskeyStepUp(session) ? session : undefined;
}

export const Route = createFileRoute("/api/enrollments/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const enrollment = await getEnrollment(env.BUCKET, env.VAULT_ENCRYPTION_KEY, params.id);
        if (!enrollment) return jsonResponse({ error: "Enrollment not found." }, 404);

        const session = await requestSession(request, env.VAULT_SESSION_SECRET);
        if (session) return jsonResponse({ enrollment: enrollmentSummary(enrollment) });

        const secret = bearer(request);
        if (!secret || !(await pollingSecretMatches(enrollment, secret, env.VAULT_SESSION_SECRET))) {
          return jsonResponse({ error: "Enrollment proof required." }, 401);
        }
        return jsonResponse({
          enrollment: enrollmentSummary(enrollment),
          ...(enrollment.status === "approved" && enrollment.envelope
            ? { envelope: enrollment.envelope, grantExpiresAt: enrollment.grantExpiresAt }
            : {}),
        });
      },
      PATCH: async ({ request, params }) => {
        const enrollment = await getEnrollment(env.BUCKET, env.VAULT_ENCRYPTION_KEY, params.id);
        if (!enrollment) return jsonResponse({ error: "Enrollment not found." }, 404);
        const body = await request.json().catch(() => ({})) as Record<string, unknown>;
        const action = body?.action;

        if (action === "complete") {
          const pollingSecret = bearer(request);
          if (
            !pollingSecret ||
            !(await pollingSecretMatches(enrollment, pollingSecret, env.VAULT_SESSION_SECRET)) ||
            enrollment.status !== "approved" ||
            typeof body.completionSecret !== "string" ||
            typeof body.tailscaleDeviceId !== "string" ||
            !enrollment.completionSecretHash ||
            !(await secureEqual(
              await opaqueIdentifier(body.completionSecret, env.VAULT_SESSION_SECRET),
              enrollment.completionSecretHash,
              env.VAULT_SESSION_SECRET,
            ))
          ) {
            return jsonResponse({ error: "Valid enrollment completion proof required." }, 401);
          }
          try {
            await verifyEnrolledDevice(tailscaleConfig(), body.tailscaleDeviceId, enrollment.tags);
            const active = {
              ...enrollment,
              status: "active" as const,
              enrolledAt: new Date().toISOString(),
              tailscaleDeviceId: body.tailscaleDeviceId,
              envelope: undefined,
              completionSecretHash: undefined,
            };
            await saveEnrollment(env.BUCKET, env.VAULT_ENCRYPTION_KEY, active);
            return jsonResponse({ enrollment: enrollmentSummary(active) });
          } catch (error) {
            return jsonResponse({ error: error instanceof Error ? error.message : "Device verification failed." }, 400);
          }
        }

        const session = await requireStepUp(request);
        if (!session) {
          return jsonResponse({ error: "A passkey check within the last five minutes is required." }, 403);
        }

        if (action === "approve") {
          if (enrollment.status !== "pending") {
            return jsonResponse({ error: `Cannot approve an enrollment in ${enrollment.status} state.` }, 409);
          }
          const claimed = await claimPendingEnrollment(
            env.BUCKET,
            env.VAULT_ENCRYPTION_KEY,
            enrollment.id,
          );
          if (!claimed) {
            return jsonResponse({ error: "This enrollment is already being processed." }, 409);
          }
          let key: Awaited<ReturnType<typeof createEnrollmentKey>> | undefined;
          try {
            const controlPlane = await readControlPlaneConfig(
              env.BUCKET,
              env.VAULT_ENCRYPTION_KEY,
            );
            if (!controlPlane) {
              throw new Error("Configure the control plane before enrolling machines.");
            }
            key = await createEnrollmentKey(tailscaleConfig(), claimed.role);
            const completionSecret = randomBase64Url(32);
            const deviceToken = `n11_${claimed.id}_${randomBase64Url(32)}`;
            const envelope = await encryptForDevice(
              {
                authKey: key.key,
                expiresAt: key.expires,
                role: claimed.role,
                tags: key.tags,
                completionSecret,
                bootstrap: bootstrapManifest(
                  controlPlane,
                  env.VAULT_ORIGIN,
                  claimed.role,
                  deviceToken,
                ),
              },
              claimed.devicePublicKey,
              claimed.id,
            );
            const approved = {
              ...claimed,
              status: "approved" as const,
              approvedAt: new Date().toISOString(),
              envelope,
              grantExpiresAt: key.expires,
              tailscaleAuthKeyId: key.id,
              completionSecretHash: await opaqueIdentifier(
                completionSecret,
                env.VAULT_SESSION_SECRET,
              ),
              deviceTokenHash: await opaqueIdentifier(
                deviceToken,
                env.VAULT_SESSION_SECRET,
              ),
            };
            await saveEnrollment(env.BUCKET, env.VAULT_ENCRYPTION_KEY, approved);
            return jsonResponse({ enrollment: enrollmentSummary(approved) });
          } catch (error) {
            if (key) await revokeEnrollmentKey(tailscaleConfig(), key.id).catch(() => undefined);
            await saveEnrollment(env.BUCKET, env.VAULT_ENCRYPTION_KEY, {
              ...claimed,
              status: "pending",
            }).catch(() => undefined);
            return jsonResponse({ error: error instanceof Error ? error.message : "Approval failed." }, 502);
          }
        }

        if (action === "deny") {
          if (enrollment.status !== "pending") {
            return jsonResponse({ error: "Only pending enrollments can be denied." }, 409);
          }
          const claimed = await claimPendingEnrollment(
            env.BUCKET,
            env.VAULT_ENCRYPTION_KEY,
            enrollment.id,
          );
          if (!claimed) {
            return jsonResponse({ error: "This enrollment is already being processed." }, 409);
          }
          const denied = { ...claimed, status: "denied" as const };
          await saveEnrollment(env.BUCKET, env.VAULT_ENCRYPTION_KEY, denied);
          return jsonResponse({ enrollment: enrollmentSummary(denied) });
        }

        if (action === "revoke") {
          try {
            if (enrollment.tailscaleDeviceId) {
              await removeDevice(tailscaleConfig(), enrollment.tailscaleDeviceId);
            } else if (enrollment.tailscaleAuthKeyId) {
              await revokeEnrollmentKey(tailscaleConfig(), enrollment.tailscaleAuthKeyId);
            }
            const revoked = {
              ...enrollment,
              status: "revoked" as const,
              revokedAt: new Date().toISOString(),
              envelope: undefined,
              completionSecretHash: undefined,
            };
            await saveEnrollment(env.BUCKET, env.VAULT_ENCRYPTION_KEY, revoked);
            return jsonResponse({ enrollment: enrollmentSummary(revoked) });
          } catch (error) {
            return jsonResponse({ error: error instanceof Error ? error.message : "Revocation failed." }, 502);
          }
        }

        if (action === "expire") {
          if (!enrollment.tailscaleDeviceId) {
            return jsonResponse({ error: "This enrollment has no active Tailscale device." }, 409);
          }
          try {
            await expireDevice(tailscaleConfig(), enrollment.tailscaleDeviceId);
            const expired = { ...enrollment, status: "expired" as const, envelope: undefined };
            await saveEnrollment(env.BUCKET, env.VAULT_ENCRYPTION_KEY, expired);
            return jsonResponse({ enrollment: enrollmentSummary(expired) });
          } catch (error) {
            return jsonResponse({ error: error instanceof Error ? error.message : "Expiration failed." }, 502);
          }
        }

        return jsonResponse({ error: "Unknown enrollment action." }, 400);
      },
    },
  },
});
