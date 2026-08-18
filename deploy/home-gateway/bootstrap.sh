#!/usr/bin/env bash

set -euo pipefail

PROFILE_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_DIR="$(cd -- "$PROFILE_DIR/../.." && pwd -P)"
STATE_DIR="${GATEWAY_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/nu11ified-ai-gateway}"
ENV_FILE="$STATE_DIR/gateway.env"
CONFIG_FILE="$STATE_DIR/config.yaml"
COMPOSE_FILE="$PROFILE_DIR/compose.yaml"
COMMAND="${1:-init}"

random_key() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -hex 32
    else
        echo "openssl is required to generate gateway keys" >&2
        exit 1
    fi
}

initialize_state() {
    mkdir -p "$STATE_DIR/auth" "$STATE_DIR/logs" "$STATE_DIR/objectstore"
    chmod 700 "$STATE_DIR" "$STATE_DIR/auth" "$STATE_DIR/logs" "$STATE_DIR/objectstore"

    if { [ -e "$ENV_FILE" ] && [ ! -e "$CONFIG_FILE" ]; } || \
       { [ ! -e "$ENV_FILE" ] && [ -e "$CONFIG_FILE" ]; }; then
        echo "Gateway state is incomplete; both files must exist or both must be absent:" >&2
        echo "  $ENV_FILE" >&2
        echo "  $CONFIG_FILE" >&2
        exit 1
    fi

    if [ ! -e "$ENV_FILE" ]; then
        inference_key="${CLIPROXY_INFERENCE_KEY:-$(random_key)}"
        management_key="${CLIPROXY_MANAGEMENT_KEY:-$(random_key)}"
        cliproxy_commit="$(git -C "$REPO_DIR/vendor/cliproxyapi" rev-parse --short=12 HEAD)"
        integration_commit="$(git -C "$REPO_DIR" rev-parse --short=12 HEAD 2>/dev/null || printf 'working-tree')"

        umask 077
        apply_state_template "$ENV_FILE" <<EOF
GATEWAY_STATE_DIR=$STATE_DIR
GATEWAY_ENV_FILE=$ENV_FILE
CLIPROXY_COMMIT=$cliproxy_commit
CLIPROXY_IMAGE_TAG=$cliproxy_commit
GATEWAY_PROXY_IMAGE_TAG=$integration_commit
CLIPROXY_INFERENCE_KEY=$inference_key
CLIPROXY_MANAGEMENT_KEY=$management_key
TAILSCALE_ALLOWED_LOGINS=${TAILSCALE_ALLOWED_LOGINS:-}
TAILSCALE_REQUIRED_CAPABILITY=${TAILSCALE_REQUIRED_CAPABILITY:-}
CLOUDFLARE_TEAM_DOMAIN=${CLOUDFLARE_TEAM_DOMAIN:-}
CLOUDFLARE_ACCESS_AUD=${CLOUDFLARE_ACCESS_AUD:-}
CLOUDFLARE_ALLOWED_EMAILS=${CLOUDFLARE_ALLOWED_EMAILS:-}
CLOUDFLARE_TUNNEL_TOKEN=${CLOUDFLARE_TUNNEL_TOKEN:-}
OBJECTSTORE_ENDPOINT=${OBJECTSTORE_ENDPOINT:-}
OBJECTSTORE_BUCKET=${OBJECTSTORE_BUCKET:-}
OBJECTSTORE_ACCESS_KEY=${OBJECTSTORE_ACCESS_KEY:-}
OBJECTSTORE_SECRET_KEY=${OBJECTSTORE_SECRET_KEY:-}
EOF

        apply_state_template "$CONFIG_FILE" <<EOF
host: "0.0.0.0"
port: 8317
tls:
  enable: false
remote-management:
  allow-remote: true
  secret-key: "$management_key"
  disable-control-panel: false
  disable-auto-update-panel: true
auth-dir: "/state/auth"
api-keys:
  - "$inference_key"
debug: false
logging-to-file: true
logs-max-total-size-mb: 1024
usage-statistics-enabled: true
routing:
  strategy: "round-robin"
  session-affinity: true
  session-affinity-ttl: "1h"
EOF
        unset inference_key management_key
        echo "Created server-only gateway state: $STATE_DIR"
    fi

    chmod 600 "$ENV_FILE" "$CONFIG_FILE"
}

# apply_patch is used for repository files. Runtime state is intentionally
# generated outside Git and atomically installed with restrictive permissions.
apply_state_template() {
    destination="$1"
    temporary="$(mktemp "$STATE_DIR/.bootstrap.XXXXXX")"
    trap 'rm -f "$temporary"' RETURN
    sed 's/\r$//' >"$temporary"
    chmod 600 "$temporary"
    mv "$temporary" "$destination"
    trap - RETURN
}

load_state() {
    initialize_state
    set -a
    # shellcheck disable=SC1090
    . "$ENV_FILE"
    set +a
    export GATEWAY_STATE_DIR="$STATE_DIR" GATEWAY_ENV_FILE="$ENV_FILE"
}

compose() {
    docker compose --env-file "$ENV_FILE" --file "$COMPOSE_FILE" "$@"
}

require_docker() {
    if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
        echo "Docker with Compose is required for the home-gateway profile." >&2
        exit 1
    fi
}

require_value() {
    name="$1"
    eval "value=\${$name:-}"
    if [ -z "$value" ]; then
        echo "$name must be set in $ENV_FILE" >&2
        exit 1
    fi
}

resolve_tailscale() {
    if [ -n "${TAILSCALE_COMMAND:-}" ]; then
        if [ ! -x "$TAILSCALE_COMMAND" ]; then
            echo "TAILSCALE_COMMAND is not executable: $TAILSCALE_COMMAND" >&2
            return 1
        fi
        printf '%s\n' "$TAILSCALE_COMMAND"
        return
    fi

    # The Mac App Store client contains the current CLI, but an older
    # Homebrew executable can appear first in PATH. Prefer the app executable
    # so Serve and app-capability support match the active GUI client.
    if [ "$(uname -s)" = "Darwin" ]; then
        for candidate in \
            "/Applications/Tailscale.app/Contents/MacOS/Tailscale" \
            "$HOME/Applications/Tailscale.app/Contents/MacOS/Tailscale"; do
            if [ -x "$candidate" ]; then
                printf '%s\n' "$candidate"
                return
            fi
        done
    fi

    command -v tailscale 2>/dev/null
}

configure_tailnet() {
    if ! tailscale_command="$(resolve_tailscale)"; then
        echo "Tailscale is required on the gateway host." >&2
        exit 1
    fi
    require_value TAILSCALE_REQUIRED_CAPABILITY
    version="$("$tailscale_command" version | head -n 1 | sed 's/[^0-9.].*$//')"
    major="${version%%.*}"
    remainder="${version#*.}"
    minor="${remainder%%.*}"
    if [ -z "$major" ] || [ -z "$minor" ] || \
       [ "$major" -lt 1 ] || { [ "$major" -eq 1 ] && [ "$minor" -lt 92 ]; }; then
        echo "Tailscale 1.92 or newer is required for app-capability forwarding (found $version)." >&2
        exit 1
    fi
    "$tailscale_command" serve --bg --yes \
        --accept-app-caps="$TAILSCALE_REQUIRED_CAPABILITY" \
        http://127.0.0.1:8318
    echo "Tailnet inference route configured with $tailscale_command"
    echo "Required capability: $TAILSCALE_REQUIRED_CAPABILITY"
}

case "$COMMAND" in
    init)
        initialize_state
        echo "Edit identity and Cloudflare values in: $ENV_FILE"
        ;;
    up)
        require_docker
        load_state
        if [ -z "${TAILSCALE_ALLOWED_LOGINS:-}" ] && [ -z "${TAILSCALE_REQUIRED_CAPABILITY:-}" ]; then
            echo "Set TAILSCALE_ALLOWED_LOGINS or TAILSCALE_REQUIRED_CAPABILITY in $ENV_FILE" >&2
            exit 1
        fi
        require_value OBJECTSTORE_ENDPOINT
        require_value OBJECTSTORE_BUCKET
        require_value OBJECTSTORE_ACCESS_KEY
        require_value OBJECTSTORE_SECRET_KEY
        compose up --detach --build cliproxyapi inference
        ;;
    cloudflare-up)
        require_docker
        load_state
        require_value CLOUDFLARE_TEAM_DOMAIN
        require_value CLOUDFLARE_ACCESS_AUD
        require_value CLOUDFLARE_ALLOWED_EMAILS
        require_value CLOUDFLARE_TUNNEL_TOKEN
        compose --profile cloudflare up --detach --build
        ;;
    tailnet)
        load_state
        configure_tailnet
        ;;
    status)
        require_docker
        load_state
        compose --profile cloudflare ps
        ;;
    down)
        require_docker
        load_state
        compose --profile cloudflare down
        ;;
    doctor)
        require_docker
        load_state
        compose config --quiet
        echo "Gateway Compose configuration is valid."
        if tailscale_command="$(resolve_tailscale)"; then
            echo "Tailscale command: $tailscale_command"
            "$tailscale_command" version | head -n 1
        else
            echo "Tailscale is not installed."
        fi
        ;;
    *)
        echo "Usage: $0 {init|up|cloudflare-up|tailnet|status|down|doctor}" >&2
        exit 2
        ;;
esac
