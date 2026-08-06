# Architecture

## Execution boundaries

```text
Official T3 clients ─┐
                     ├── HTTPS/WSS ── T3 backend on each development machine
Emacs T3 client ─────┘                         │
                                              │ pinned Codex CLI
                                              ▼
                                Tailnet identity inference endpoint
                                              │
                                   server-held key injection
                                              ▼
                              CLIProxyAPI on the home gateway
                                              │
                              provider OAuth/API credentials

Browser management ─ Cloudflare Access OAuth ─ JWT-verifying proxy ─┘

Credential Vault browser ─ signed session + CSRF ─ TanStack Start Worker
        phone passkey ───── WebAuthn approval ───────┤
                                                    ├── encrypted vault + broker records ── R2
New machine ─ ECDH public key + QR request ─────────┤
                                                    └── scoped OAuth ── Tailscale API
                                                            │
                                        encrypted one-use auth key
                                                            ▼
                                                    requesting machine only
```

Each T3 backend remains on the machine whose files, Git worktrees, terminals,
debuggers, and agent processes it controls. The home server is the only
provider-credential authority. A phone connects to those T3 backends; it does
not execute repository work itself.

## Repository boundaries

This repository is the only custom implementation repository.

- `lisp/` is the custom Emacs IDE and UI layer.
- `deploy/gateway-proxy/` is the custom identity boundary.
- `vendor/t3code`, `vendor/cliproxyapi`, and
  `vendor/cliproxyapi-management-center` are commit-pinned, unmodified
  submodules.
- `vscode-flavored-emacs-2026` is inspiration only and is not a dependency or
  submodule.

## Identity and credentials

Inference and management are deliberately different listeners:

- Tailscale Serve forwards `Tailscale-User-Login` and/or the configured
  `Tailscale-App-Capabilities` value to the loopback inference proxy. The
  proxy authorizes it, strips all client identity/auth headers, and injects a
  server-held CLIProxyAPI inference key.
- Cloudflare Tunnel connects only to the management proxy. That proxy verifies
  the Access JWT signature using the account JWKS, plus issuer, audience,
  expiry, not-before, and email allowlist, then injects the server-held
  management key.
- CLIProxyAPI is reachable only on the internal Compose network. The
  inference listener returns 404 for management routes; the management
  listener returns 404 for inference routes.

Provider OAuth refresh tokens and upstream API keys remain in the gateway
state directory. Workstations still possess a Tailscale device identity and a
T3 scoped session—remote access cannot work with literally no client
identity—but those are not reusable AI-provider credentials.

The Credential Vault also acts as an enrollment broker. Its plaintext login
password is never stored: the Worker receives a PBKDF2 verifier through an
Alchemy-managed secret binding. Vault and broker records are encrypted with a
separate random key before R2 persistence. A new machine creates an ephemeral
P-256 key, sends only the public half, and presents an approval URL as a QR
code. A recent WebAuthn passkey assertion is mandatory for approval, denial,
expiration, and revocation.

The broker's server-only Tailscale OAuth client is limited to `auth_keys` and
`devices:core`. Approval creates a non-reusable, pre-authorized, role-tagged
auth key with a ten-minute lifetime. The Worker wraps it with ECDH-derived
AES-256-GCM encryption for the requesting machine. The CLI passes the key to
Tailscale through a mode-`0600` temporary file and deletes it immediately.
The resulting Tailscale node key is generated and retained by Tailscale on the
device; provider, Cloudflare root, Tailscale OAuth, vault login, session, and
vault encryption credentials never cross the broker boundary.

## Reproducibility

The reproducibility envelope includes:

- Git submodule commits;
- straight.el package revisions and the straight bootstrap commit;
- tree-sitter grammar release commits;
- `mise.toml` plus `mise.lock`, including Codex CLI `0.144.1`;
- T3's frozen pnpm lock and pinned Node/pnpm versions;
- debugger adapter versions and checksums;
- Docker base-image digests and a versioned cloudflared image;
- the pinned CLIProxyAPI Management Center compiled into the runtime image.

Host operating-system packages in `Brewfile` are formula names rather than
content-addressed bottles. Fully bit-identical host OS images would require a
Nix/Guix or VM-image layer; application dependency versions are locked here.

## Emacs integration status

The editor IDE, gateway deployment, pinned T3 build, provider-home generator,
and initial native dashboards are implemented. The T3 dashboard currently
controls the backend, pairing, logs, and official web client. A full native
thread client still requires the planned JSON-lines TypeScript bridge over
the pinned T3 client-runtime contracts: authentication, reconnection, thread
subscriptions, streaming messages, approvals, terminal events, diffs, and
checkpoint actions remain in that phase. It will live in this repository and
will not patch the T3 submodule.
