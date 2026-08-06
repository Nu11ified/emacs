#!/usr/bin/env bash

set -euo pipefail

# Resolve the directory containing this script so the repository can be cloned
# anywhere without changing this file.
EMACS_REPO="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
PROFILE="${1:-workstation}"
EMACS_CONFIG="$HOME/.config/emacs"
PACKAGE_LOCK="$EMACS_REPO/straight/versions/default.el"
MISE_CONFIG="$EMACS_REPO/mise.toml"
MISE_LOCK="$EMACS_REPO/mise.lock"
MISE_VERSION="2026.8.2"
MISE_INSTALLER_SHA256="6001f51cb2c459393c33bb4cc6b5d27afd69208effc3b54307b0ec609bcb13fd"

mkdir -p "$HOME/.config"

if [ ! -d "$EMACS_REPO" ]; then
    echo "Emacs repository not found: $EMACS_REPO" >&2
    exit 1
fi

if [ -d "$EMACS_REPO/.git" ]; then
    if ! command -v git >/dev/null 2>&1; then
        echo "Git is required to initialize the pinned upstream modules." >&2
        exit 1
    fi
    # Initialize only our declared upstreams.  T3 vendors reference snapshots
    # containing intentionally disabled nested gitlinks, so recursive updates
    # descend into non-runtime reference trees and fail.
    git -C "$EMACS_REPO" submodule sync
    git -C "$EMACS_REPO" submodule update --init
fi

case "$PROFILE" in
    workstation)
        ;;
    home-gateway)
        exec "$EMACS_REPO/deploy/home-gateway/bootstrap.sh" "${2:-init}"
        ;;
    credential-vault)
        exec "$EMACS_REPO/apps/credential-vault/bootstrap.sh" "${2:-init}"
        ;;
    enroll-device)
        if ! command -v mise >/dev/null 2>&1; then
            echo "mise is required. Run $EMACS_REPO/bootstrap.sh workstation first." >&2
            exit 1
        fi
        "$EMACS_REPO/apps/credential-vault/bootstrap.sh" dependencies
        exec mise exec -- node "$EMACS_REPO/apps/credential-vault/scripts/enroll-device.mjs" "${@:2}"
        ;;
    help|-h|--help)
        echo "Usage: $0 [workstation|home-gateway <action>|credential-vault <action>|enroll-device <options>]"
        echo "  home-gateway: init|up|cloudflare-up|tailnet|status|down|doctor"
        echo "  credential-vault: init|dev|plan|deploy|destroy|test|doctor"
        echo "  enroll-device: --url <broker-origin> --role <workstation|home-gateway|t3|management> [--name <name>]"
        exit 0
        ;;
    *)
        echo "Unknown deployment profile: $PROFILE" >&2
        echo "Use '$0 --help' for available profiles." >&2
        exit 2
        ;;
esac

# Legacy startup files take precedence over the XDG configuration directory.
# Preserve them so Emacs will discover ~/.config/emacs/init.el.
for legacy_path in "$HOME/.emacs" "$HOME/.emacs.el" "$HOME/.emacs.d"; do
    if [ -e "$legacy_path" ] || [ -L "$legacy_path" ]; then
        backup="$legacy_path.backup"
        if [ -e "$backup" ] || [ -L "$backup" ]; then
            backup="$backup.$(date +%Y%m%d%H%M%S)"
        fi
        mv "$legacy_path" "$backup"
        echo "Legacy Emacs path backed up to: $backup"
    fi
done

if [ -e "$EMACS_CONFIG" ] && [ ! -L "$EMACS_CONFIG" ]; then
    backup="$EMACS_CONFIG.backup"
    if [ -e "$backup" ] || [ -L "$backup" ]; then
        backup="$backup.$(date +%Y%m%d%H%M%S)"
    fi
    mv "$EMACS_CONFIG" "$backup"
    echo "Existing Emacs configuration backed up to: $backup"
fi

if [ -L "$EMACS_CONFIG" ]; then
    rm "$EMACS_CONFIG"
fi

ln -s "$EMACS_REPO" "$EMACS_CONFIG"

echo "Emacs configuration linked:"
echo "$EMACS_CONFIG -> $EMACS_REPO"

if ! command -v emacs >/dev/null 2>&1; then
    echo "Emacs is not installed; install Emacs 30 or newer, then rerun bootstrap.sh." >&2
    exit 1
fi

if [ ! -r "$PACKAGE_LOCK" ]; then
    echo "Package lock not found: $PACKAGE_LOCK" >&2
    exit 1
fi

if command -v mise >/dev/null 2>&1; then
    MISE_COMMAND="$(command -v mise)"
else
    if ! command -v curl >/dev/null 2>&1; then
        echo "curl is required to install the pinned toolchain manager." >&2
        exit 1
    fi
    mkdir -p "$HOME/.local/bin"
    mise_installer="$(mktemp)"
    curl --fail --location --silent --show-error \
        "https://github.com/jdx/mise/releases/download/v${MISE_VERSION}/install.sh" \
        --output "$mise_installer"
    if command -v shasum >/dev/null 2>&1; then
        printf '%s  %s\n' "$MISE_INSTALLER_SHA256" "$mise_installer" \
            | shasum -a 256 -c -
    elif command -v sha256sum >/dev/null 2>&1; then
        printf '%s  %s\n' "$MISE_INSTALLER_SHA256" "$mise_installer" \
            | sha256sum -c -
    else
        echo "A SHA-256 checksum tool is required." >&2
        exit 1
    fi
    MISE_INSTALL_PATH="$HOME/.local/bin/mise" \
        MISE_VERSION="v$MISE_VERSION" sh "$mise_installer"
    rm "$mise_installer"
    MISE_COMMAND="$HOME/.local/bin/mise"
fi

if [ ! -r "$MISE_CONFIG" ] || [ ! -r "$MISE_LOCK" ]; then
    echo "mise.toml and mise.lock must both be committed." >&2
    exit 1
fi

echo
echo "Installing checksummed language toolchains..."
"$MISE_COMMAND" trust --yes "$MISE_CONFIG"
"$MISE_COMMAND" install --locked
"$EMACS_REPO/scripts/install-debug-adapters.sh"
"$EMACS_REPO/scripts/install-t3.sh"

if [ -n "${T3_GATEWAY_URL:-}" ]; then
    codex_binary="$("$MISE_COMMAND" which codex)"
    "$MISE_COMMAND" exec -- node "$EMACS_REPO/scripts/configure-t3-gateway.mjs" \
        --gateway-url "$T3_GATEWAY_URL" \
        --codex-binary "$codex_binary"
else
    echo "T3 gateway routing skipped; set T3_GATEWAY_URL to your Tailnet HTTPS endpoint and rerun."
fi

echo
echo "Installing and resetting Emacs packages to the committed revisions..."
EMACS_THAW_VERSIONS=1 emacs --batch -Q \
    -l "$EMACS_REPO/early-init.el" \
    -l "$EMACS_REPO/init.el" \
    --eval '(princ "Pinned packages installed.\n")'

emacs --batch -Q \
    -l "$EMACS_REPO/early-init.el" \
    -l "$EMACS_REPO/init.el" \
    --eval '(progn (my-ide-install-tree-sitter-grammars) (princ "Pinned grammars installed.\n"))'

# The thaw happens after first-load declarations so packages missing from a
# clean machine can be discovered and cloned.  A second process proves that
# the actual next startup uses the newly reset revisions.
emacs --batch -Q \
    -l "$EMACS_REPO/early-init.el" \
    -l "$EMACS_REPO/init.el" \
    --eval '(princ "Clean Emacs startup validated.\n")'

echo
echo "Bootstrap complete. Start Emacs normally."
