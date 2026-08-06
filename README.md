# Nu11ified Emacs

A reproducible, custom Emacs IDE plus pinned T3 Code and CLIProxyAPI
integration. This repository does **not** vendor or subclass
`vscode-flavored-emacs-2026`; its editing behavior is implemented locally in
`lisp/`.

## What is included

- JetBrains Mono, completion, project navigation, Treemacs/Dired, Magit,
  side-by-side windows and Ediff.
- Eglot, tree-sitter, run/test/build commands, and Dape debugging for C++, Go,
  TypeScript, Python, Emacs Lisp, Common Lisp, and Lua.
- Exact straight.el revisions, pinned grammar commits, checksummed mise
  toolchains, pinned debugger adapters, and digest-pinned gateway base images.
- Pinned upstream submodules for T3 Code, CLIProxyAPI, and its Management
  Center. Upstreams remain unmodified.
- Separate workstation and home-gateway deployment profiles.
- A tested identity-injecting gateway: Tailnet identity for inference and
  cryptographically validated Cloudflare Access JWTs for management.
- Initial custom Emacs dashboards: `M-x my-t3-dashboard` (`C-c t`) and
  `M-x my-cliproxy-dashboard` (`C-c g`).
- A TanStack Start credential vault on Cloudflare Workers, with shadcn UI,
  TanStack Query, Effect validation, Alchemy lifecycle management, and an
  AES-GCM-encrypted R2 object instead of a relational database.
- A QR/passkey enrollment broker that issues encrypted, ten-minute, one-use
  Tailscale grants for workstation, home-gateway, T3, and management roles.

## Workstation install

```bash
git clone --recurse-submodules https://github.com/Nu11ified/emacs.git
cd emacs
./bootstrap.sh workstation
```

The script discovers its own checkout location, links it to
`~/.config/emacs`, installs the locked IDE toolchain, builds the pinned T3 web
client/backend, and exposes `t3-pinned` in `~/.local/bin`.

To create a T3 Codex provider routed through the home gateway:

```bash
T3_GATEWAY_URL=https://home-gateway.your-tailnet.ts.net \
  ./bootstrap.sh workstation
```

This writes only the Tailnet URL and the inert value `tailnet-identity-only`
to the workstation. The home gateway replaces that value after authorizing
the device; it is not a provider credential and grants nothing by itself.

Start the pinned backend with:

```bash
t3-pinned serve --host 127.0.0.1 --port 3773
```

The official T3 desktop/mobile clients can pair with that backend. Emacs can
start, stop, open, and pair it from `M-x my-t3-dashboard`.

## Home gateway

```bash
./bootstrap.sh home-gateway init
```

Edit the server-only file printed by the command, then run:

```bash
./bootstrap.sh home-gateway up
./bootstrap.sh home-gateway tailnet
./bootstrap.sh home-gateway cloudflare-up
```

The core `up` profile exposes inference only on `127.0.0.1:8318` for
Tailscale Serve. The optional Cloudflare profile exposes the management proxy
only to its `cloudflared` container. CLIProxyAPI itself has no host port.

See [deployment.md](docs/deployment.md) for the required Tailscale grant and
Cloudflare Access configuration. Real provider OAuth files and API keys live
under the home server's private state directory, never in this checkout.

## Credential Vault

Initialize its local deployment inputs without storing a plaintext password:

```bash
./bootstrap.sh credential-vault init
./bootstrap.sh credential-vault test
./bootstrap.sh credential-vault plan
./bootstrap.sh credential-vault deploy
```

The first Alchemy deployment opens a Cloudflare OAuth login. Alchemy creates
the Worker and R2 bucket and binds the PBKDF2 verifier, session signing key,
and encryption key as Worker secrets. Credentials created in the UI are
stored only as one AES-256-GCM ciphertext object. No real secret or Alchemy
state is committed to Git.

See [credential-vault.md](docs/credential-vault.md) for the trust boundary,
deployment, rotation, and recovery details.

After registering a phone passkey in the deployed vault, enroll a machine
without copying any vault or provider password to it:

```bash
./bootstrap.sh enroll-device \
  --url https://vault.example.com \
  --role workstation \
  --name personal-macbook
```

Scan the terminal QR code, compare the displayed device fingerprint, and
approve on the phone. Device expiry, revocation, and re-enrollment are managed
from the same web UI.

## Verification

```bash
./tests/ide-smoke.sh
mise exec -- go test ./...        # from deploy/gateway-proxy
./bootstrap.sh home-gateway doctor
./bootstrap.sh credential-vault test
```

Normal updates remain pinned. Advance a submodule or lock deliberately, run
the tests, and commit the resulting pointer/lock change.
