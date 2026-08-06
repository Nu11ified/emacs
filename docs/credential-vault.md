# Credential Vault

## Purpose

`apps/credential-vault` is a small private administration application for
Cloudflare, Tailscale, gateway, and provider material. It is implemented with
TanStack Start, shadcn-style local components, TanStack Query, Effect schemas,
and Alchemy-managed Cloudflare resources.

It does not use a relational database. Alchemy provisions one R2 bucket. The
human credential collection is one versioned AES-256-GCM ciphertext object;
passkeys, one-time WebAuthn challenges, enrollment requests, and device
records use separate encrypted R2 objects. R2 is still durable storage; a
stateful credential and enrollment service cannot safely work without some
persistent store.

## Trust boundary

- Alchemy reads `.env` only from the deploying administrator's machine and
  binds each value as a Cloudflare Worker secret.
- The initializer stores a 600,000-iteration PBKDF2-SHA256 verifier, never the
  login password.
- A separate 256-bit random key encrypts the credential array with AES-GCM.
- Login sessions are HMAC-signed, `HttpOnly`, `SameSite=Strict`, eight-hour
  cookies. Mutations additionally require a per-session CSRF token and a
  same-origin request.
- Cloudflare's native Rate Limit binding atomically limits login attempts to
  five per minute per source IP. Failed logins are additionally recorded under
  opaque HMAC identifiers in R2 and blocked for 15 minutes after five failures.
- API responses use `Cache-Control: no-store`; document responses set a
  restrictive CSP, frame denial, MIME sniffing protection, and HSTS on HTTPS.
- The first passkey can be registered only from a password-authenticated
  session. Every subsequent passkey registration and every enrollment
  approval or lifecycle action requires a passkey assertion no more than five
  minutes old.
- Enrollment grants are non-reusable Tailscale auth keys with ten-minute
  expiry and exactly one role tag. Each grant is encrypted to an ephemeral
  P-256 public key generated on the requesting device.

The public repository contains only schemas and templates. `.env`, Alchemy
local state, builds, and dependencies are ignored.

## Initialize and verify

Use the repository's pinned Node and pnpm toolchain:

```bash
./bootstrap.sh credential-vault init
./bootstrap.sh credential-vault test
./bootstrap.sh credential-vault doctor
```

The initializer prompts for a username, password of at least 16 characters,
stable HTTPS origin, and a scoped Tailscale OAuth client. It generates all
other key material and creates mode-`0600` `apps/credential-vault/.env`.

Before running it:

1. Choose the broker's final stable HTTPS hostname. WebAuthn binds passkeys to
   this RP ID; changing it requires registering new passkeys. Its DNS zone
   must already be in the deploying Cloudflare account. Alchemy attaches the
   hostname as the Worker's custom domain and disables the `workers.dev`
   endpoint.
2. Add the `tagOwners` and `grants` from
   `deploy/home-gateway/tailnet-policy.example.hujson` to the tailnet policy.
3. Create a Tailscale OAuth client with only `auth_keys` and `devices:core`,
   selecting `tag:enrollment-broker` for both scopes. The policy makes that
   tag the owner of the four assignable role tags.
4. Use the OAuth client ID and secret when `credential-vault init` prompts.

Do not use an owner API token or an OAuth client with the `all` scope.

## Deploy

Review the infrastructure plan, then deploy:

```bash
./bootstrap.sh credential-vault plan
./bootstrap.sh credential-vault deploy
```

On the first run, Alchemy opens a browser for Cloudflare OAuth or accepts a
Cloudflare API token. That Alchemy profile is an infrastructure credential;
perform deployments from the designated administration machine, not every
workstation.

Use the Workers Paid plan for this deployment. Cloudflare's Free plan allows
only 10 ms of CPU per dynamic request, while this app intentionally performs
a high-cost PBKDF2 password check and server rendering. Keep the Worker CPU
limit near the paid-plan default and monitor invocation CPU before lowering
it.

For local development backed by the Alchemy-managed cloud binding:

```bash
./bootstrap.sh credential-vault dev
```

## Rotation and recovery

Changing the login verifier or session secret requires rerunning the secret
initializer after moving the existing `.env` out of the way, then deploying.
Changing only the session secret signs out all browsers.

Do not rotate `VAULT_ENCRYPTION_KEY` until an export/re-encryption command is
implemented; replacing it makes the existing R2 ciphertext unreadable. Keep
an encrypted offline backup of `.env`. Alchemy destruction removes managed
resources and can remove the only encrypted vault copy, so export or back up
the R2 object before running:

```bash
./bootstrap.sh credential-vault destroy
```

## Machine enrollment

After deployment, sign in with the bootstrap password on the phone that will
approve requests and choose **Register passkey**. The password remains a
recovery/bootstrap factor; machines never receive it.

On a new machine cloned from this repository:

```bash
./bootstrap.sh enroll-device \
  --url https://vault.example.com \
  --role workstation \
  --name personal-macbook
```

Valid roles are `workstation`, `home-gateway`, `t3`, and `management`. The CLI
generates an ephemeral ECDH key, creates a ten-minute request, and prints a QR
code plus the key fingerprint. Scan it, compare the fingerprint and requested
role, then approve with the phone passkey. The CLI decrypts its one-use grant,
runs `tailscale up --auth-key=file:…`, erases the temporary file, and registers
the resulting Tailscale device ID with the broker.

The web UI lists pending, active, expired, denied, and revoked devices.
**Expire** tells Tailscale to expire an active node key; **Revoke** removes the
Tailscale device (or revokes an unused enrollment auth key). Both actions
require a fresh passkey assertion. Re-enrollment is a new QR request with a new
device key and one-use grant.

Role tags are identities, not secret delivery channels:

| Role | Tailscale tag | Intended access |
| --- | --- | --- |
| workstation | `tag:development` | IDE and inference client |
| home-gateway | `tag:ai-gateway` | CLIProxyAPI gateway host |
| T3 | `tag:t3` | T3 development backend/client |
| management | `tag:management` | Explicitly privileged administration |

Only use `management` for a machine you intend to trust broadly. Provider
tokens, Cloudflare account credentials, the Tailscale OAuth secret, and the
vault encryption key remain Worker/home-server material and are never placed
inside the device envelope.
