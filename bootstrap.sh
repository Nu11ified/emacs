#!/usr/bin/env bash

set -euo pipefail

# Resolve the directory containing this script so the repository can be cloned
# anywhere without changing this file.
EMACS_REPO="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
EMACS_CONFIG="$HOME/.config/emacs"

mkdir -p "$HOME/.config"

if [ ! -d "$EMACS_REPO" ]; then
    echo "Emacs repository not found: $EMACS_REPO" >&2
    exit 1
fi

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
