# Deployment profiles

## Home gateway state

Initialize outside the Git checkout:

```bash
./bootstrap.sh home-gateway init
```

The default state directory is
`~/.local/state/nu11ified-ai-gateway` (or `$XDG_STATE_HOME`). Directories are
mode `0700`; `gateway.env` and `config.yaml` are mode `0600`. The bootstrap
generates independent random inference and management keys and never prints
them.

Set at least one inference identity in `gateway.env`:

```dotenv
TAILSCALE_ALLOWED_LOGINS=you@example.com
TAILSCALE_REQUIRED_CAPABILITY=your-domain.example/cap/ai-gateway
```

Use the login allowlist for user-owned devices. Use the application capability
for tagged development servers, which do not receive a user-login identity.

## Tailscale

Tailscale 1.92 or newer is required for Serve application-capability headers.
Copy the relevant grant from `tailnet-policy.example.hujson` into the tailnet
policy, replace the example capability with a domain you control, tag the
gateway and development devices, then run:

```bash
./bootstrap.sh home-gateway up
./bootstrap.sh home-gateway tailnet
```

The resulting path is Tailnet HTTPS → Tailscale Serve →
`127.0.0.1:8318` → inference identity proxy → internal CLIProxyAPI.

For broker-managed tagging, create one OAuth client with the `auth_keys` and
`devices:core` scopes and select only `tag:enrollment-broker`. The example
policy makes that broker tag owner of `tag:development`, `tag:ai-gateway`,
`tag:t3`, and `tag:management`; the OAuth secret stays in the Credential Vault
Worker binding. Do not place it in `gateway.env` or on enrolled machines.

## Cloudflare management

In Cloudflare Zero Trust:

1. Create a self-hosted Access application for the management hostname.
2. Add an OAuth identity provider and an allow policy for the intended email.
3. Copy the Application Audience (`AUD`) tag and team domain.
4. Create a dashboard-managed Tunnel whose public hostname routes to
   `http://management:8080`.
5. Put the following only in the home server's `gateway.env`:

```dotenv
CLOUDFLARE_TEAM_DOMAIN=https://your-team.cloudflareaccess.com
CLOUDFLARE_ACCESS_AUD=your-access-application-aud
CLOUDFLARE_ALLOWED_EMAILS=you@example.com
CLOUDFLARE_TUNNEL_TOKEN=your-dashboard-managed-tunnel-token
```

Start it with:

```bash
./bootstrap.sh home-gateway cloudflare-up
```

The tunnel token is an infrastructure credential and therefore remains on the
home server. Browser users authenticate through Access OAuth. The origin does
not trust header presence alone; it verifies the Access JWT against rotating
Cloudflare signing keys. The pinned upstream Management Center still renders
its own login form; enter any nonempty placeholder such as
`cloudflare-access` and leave **remember password** disabled. The proxy
discards that placeholder and injects the real management key on the server.

## T3 workstation route

On each development machine:

```bash
T3_GATEWAY_URL=https://home-gateway.your-tailnet.ts.net \
  ./bootstrap.sh workstation
```

This creates a dedicated Codex home at
`~/.config/t3code/codex-gateway` and adds the `nu11ified_gateway` provider
instance to `~/.t3/userdata/settings.json`. Stop T3 before rerunning the
generator; it refuses to edit settings for a live server.

The Codex custom provider uses the Responses API and the inert environment
variable `CLIPROXY_DUMMY_KEY`. Tailscale authenticates the actual request and
the home proxy replaces that dummy bearer value. Never put the CLIProxyAPI
inference key, management key, or provider credentials in T3 settings.

## Operations

```bash
./bootstrap.sh home-gateway doctor
./bootstrap.sh home-gateway status
./bootstrap.sh home-gateway down
```

On macOS, the gateway bootstrap automatically prefers the CLI embedded in
`/Applications/Tailscale.app` over a possibly stale `tailscale` executable in
`PATH`. Set `TAILSCALE_COMMAND` to an executable path only when an explicit
override is needed. Linux hosts continue to resolve `tailscale` from `PATH`.

Provider login/OAuth flows are intentionally performed only from the gateway
management interface. Back up the gateway state directory using encrypted
storage.
