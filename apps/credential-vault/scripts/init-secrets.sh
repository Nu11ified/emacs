#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
APP_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd -P)"
ENV_FILE="$APP_DIR/.env"

if [ -e "$ENV_FILE" ]; then
    echo "Refusing to overwrite existing secrets: $ENV_FILE" >&2
    exit 1
fi

read -r -p "Vault username: " username
if [[ ! "$username" =~ ^[A-Za-z0-9._@+-]{3,128}$ ]]; then
    echo "Username must be 3-128 characters using letters, numbers, . _ @ + or -." >&2
    exit 1
fi

read -r -s -p "Vault password (16+ characters): " password
echo
read -r -s -p "Confirm password: " confirmation
echo
if [ "$password" != "$confirmation" ]; then
    echo "Passwords do not match." >&2
    exit 1
fi

read -r -p "Vault public origin (for example https://vault.example.com): " vault_origin
if ! vault_rp_id="$(VAULT_ORIGIN_INPUT="$vault_origin" mise exec -- node -e '
const origin = process.env.VAULT_ORIGIN_INPUT;
const url = new URL(origin);
if (url.protocol !== "https:" || url.origin !== origin || url.username || url.password || !url.hostname.includes(".")) {
  process.exit(1);
}
process.stdout.write(url.hostname);
')"; then
    echo "Origin must be a bare HTTPS origin on a Cloudflare-managed domain." >&2
    exit 1
fi

read -r -p "Tailscale tailnet (use - for the OAuth client's tailnet): " tailscale_tailnet
read -r -p "Tailscale OAuth client ID: " tailscale_client_id
read -r -s -p "Tailscale OAuth client secret: " tailscale_client_secret
echo
if [ -z "$tailscale_tailnet" ] || [ -z "$tailscale_client_id" ] || [ -z "$tailscale_client_secret" ]; then
    echo "Tailscale tailnet and scoped OAuth client credentials are required." >&2
    exit 1
fi

derived="$(printf '%s' "$password" | mise exec -- node "$SCRIPT_DIR/derive-password.mjs")"
password_salt="$(printf '%s\n' "$derived" | sed -n '1p')"
password_hash="$(printf '%s\n' "$derived" | sed -n '2p')"
session_secret="$(openssl rand -base64 48 | tr -d '\n')"
encryption_key="$(openssl rand -base64 32 | tr -d '\n')"
unset password confirmation derived

umask 077
temporary="$(mktemp "$APP_DIR/.env.XXXXXX")"
trap 'rm -f "$temporary"' EXIT
{
    printf 'VAULT_USERNAME=%s\n' "$username"
    printf 'VAULT_PASSWORD_SALT=%s\n' "$password_salt"
    printf 'VAULT_PASSWORD_HASH=%s\n' "$password_hash"
    printf 'VAULT_SESSION_SECRET=%s\n' "$session_secret"
    printf 'VAULT_ENCRYPTION_KEY=%s\n' "$encryption_key"
    printf 'VAULT_ORIGIN=%s\n' "$vault_origin"
    printf 'VAULT_RP_ID=%s\n' "$vault_rp_id"
    printf 'VAULT_DOMAIN=%s\n' "$vault_rp_id"
    printf 'TAILSCALE_TAILNET=%s\n' "$tailscale_tailnet"
    printf 'TAILSCALE_OAUTH_CLIENT_ID=%s\n' "$tailscale_client_id"
    printf 'TAILSCALE_OAUTH_CLIENT_SECRET=%s\n' "$tailscale_client_secret"
} >"$temporary"
chmod 600 "$temporary"
mv "$temporary" "$ENV_FILE"
trap - EXIT

echo "Created encrypted deployment inputs: $ENV_FILE"
echo "The plaintext password was not stored."
