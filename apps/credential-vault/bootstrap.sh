#!/usr/bin/env bash

set -euo pipefail

APP_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_DIR="$(cd -- "$APP_DIR/../.." && pwd -P)"
ACTION="${1:-init}"
ENV_FILE="$APP_DIR/.env"

if ! command -v mise >/dev/null 2>&1; then
    echo "mise is required. Run $REPO_DIR/bootstrap.sh workstation first." >&2
    exit 1
fi

pnpm() {
    mise exec -- pnpm "$@"
}

install_dependencies() {
    pnpm --dir "$APP_DIR" install --frozen-lockfile
}

require_secrets() {
    if [ ! -r "$ENV_FILE" ]; then
        echo "Credential Vault secrets are missing. Run:" >&2
        echo "  $REPO_DIR/bootstrap.sh credential-vault init" >&2
        exit 1
    fi
}

case "$ACTION" in
    dependencies)
        install_dependencies
        ;;
    init)
        install_dependencies
        if [ -e "$ENV_FILE" ]; then
            echo "Credential Vault secrets already exist: $ENV_FILE"
        else
            "$APP_DIR/scripts/init-secrets.sh"
        fi
        ;;
    dev|plan|deploy|destroy)
        require_secrets
        install_dependencies
        cd "$APP_DIR"
        exec mise exec -- pnpm alchemy "$ACTION"
        ;;
    test)
        install_dependencies
        cd "$APP_DIR"
        pnpm test
        pnpm build
        ;;
    doctor)
        install_dependencies
        cd "$APP_DIR"
        pnpm alchemy --help >/dev/null
        pnpm list alchemy --depth 0
        if [ -r "$ENV_FILE" ]; then
            echo "Secret input file present with mode: $(stat -f '%Sp' "$ENV_FILE" 2>/dev/null || stat -c '%A' "$ENV_FILE")"
        else
            echo "Secret input file not initialized."
        fi
        echo "Credential Vault dependency lock is valid."
        ;;
    help|-h|--help)
        echo "Usage: $0 {init|dependencies|dev|plan|deploy|destroy|test|doctor}"
        ;;
    *)
        echo "Unknown Credential Vault action: $ACTION" >&2
        echo "Use '$0 --help' for available actions." >&2
        exit 2
        ;;
esac
