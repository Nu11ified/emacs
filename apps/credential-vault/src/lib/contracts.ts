import * as Schema from "effect/Schema";

export const CredentialKindSchema = Schema.Literals([
  "cloudflare",
  "tailscale",
  "provider",
  "other",
]);

export type CredentialKind =
  | "cloudflare"
  | "tailscale"
  | "provider"
  | "other";

export const CredentialInputSchema = Schema.Struct({
  label: Schema.String,
  kind: CredentialKindSchema,
  value: Schema.String,
  notes: Schema.optional(Schema.String),
});

export interface CredentialInput {
  readonly label: string;
  readonly kind: CredentialKind;
  readonly value: string;
  readonly notes?: string;
}

export const LoginInputSchema = Schema.Struct({
  username: Schema.String,
  password: Schema.String,
});

export interface LoginInput {
  readonly username: string;
  readonly password: string;
}

export interface CredentialRecord extends CredentialInput {
  readonly id: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SessionState {
  readonly authenticated: boolean;
  readonly csrfToken?: string;
  readonly authMethod?: "password" | "passkey";
  readonly passkeyStepUp?: boolean;
  readonly passkeyCount?: number;
}

export const DeviceRoles = [
  "workstation",
  "home-gateway",
  "t3",
  "management",
] as const;

export type DeviceRole = (typeof DeviceRoles)[number];

export const DeviceRoleSchema = Schema.Literals(DeviceRoles);

export interface ControlPlaneConfigInput {
  readonly gatewayInferenceUrl: string;
  readonly gatewayManagementUrl?: string;
  readonly tailscaleCapability: string;
  readonly tailscaleAllowedLogins?: string;
  readonly cloudflareTeamDomain?: string;
  readonly cloudflareAccessAud?: string;
  readonly cloudflareAllowedEmails?: string;
  readonly cloudflareTunnelToken?: string;
  readonly objectStoreEndpoint: string;
  readonly objectStoreBucket: string;
  readonly objectStoreAccessKey: string;
  readonly objectStoreSecretKey: string;
}

export interface ControlPlaneConfig extends ControlPlaneConfigInput {
  readonly version: 1;
  readonly cliproxyInferenceKey: string;
  readonly cliproxyManagementKey: string;
  readonly updatedAt: string;
}

export interface DeviceBootstrapManifest {
  readonly version: 1;
  readonly role: DeviceRole;
  readonly controlPlaneUrl: string;
  readonly gatewayInferenceUrl: string;
  readonly deviceToken: string;
  readonly configurationVersion: string;
  readonly gateway?: {
    readonly tailscaleCapability: string;
    readonly tailscaleAllowedLogins?: string;
    readonly cloudflareTeamDomain?: string;
    readonly cloudflareAccessAud?: string;
    readonly cloudflareAllowedEmails?: string;
    readonly cloudflareTunnelToken?: string;
    readonly cliproxyInferenceKey: string;
    readonly cliproxyManagementKey: string;
    readonly objectStoreEndpoint: string;
    readonly objectStoreBucket: string;
    readonly objectStoreAccessKey: string;
    readonly objectStoreSecretKey: string;
  };
}

export interface DeviceEnvelope {
  readonly version: 1;
  readonly algorithm: "ECDH-P256+A256GCM";
  readonly serverPublicKey: JsonWebKey;
  readonly iv: string;
  readonly ciphertext: string;
}

export type EnrollmentStatus =
  | "pending"
  | "issuing"
  | "approved"
  | "active"
  | "denied"
  | "expired"
  | "revoked";

export interface EnrollmentSummary {
  readonly id: string;
  readonly name: string;
  readonly hostname: string;
  readonly platform: string;
  readonly role: DeviceRole;
  readonly fingerprint: string;
  readonly tags: ReadonlyArray<string>;
  readonly status: EnrollmentStatus;
  readonly createdAt: string;
  readonly requestExpiresAt: string;
  readonly approvedAt?: string;
  readonly enrolledAt?: string;
  readonly revokedAt?: string;
  readonly tailscaleDeviceId?: string;
}

export function validateCredentialInput(input: CredentialInput): CredentialInput {
  const label = input.label.trim();
  const value = input.value.trim();
  const notes = input.notes?.trim();

  if (label.length < 1 || label.length > 128) {
    throw new Error("Label must contain between 1 and 128 characters.");
  }
  if (value.length < 1 || value.length > 16_384) {
    throw new Error("Credential value must contain between 1 and 16384 characters.");
  }
  if (notes && notes.length > 2_000) {
    throw new Error("Notes cannot exceed 2000 characters.");
  }

  return { ...input, label, value, notes: notes || undefined };
}
