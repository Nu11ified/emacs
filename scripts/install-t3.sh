#!/usr/bin/env bash

set -euo pipefail

REPO_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
T3_DIR="$REPO_DIR/vendor/t3code"

if [ ! -f "$T3_DIR/pnpm-lock.yaml" ]; then
    echo "Pinned T3 submodule is missing: $T3_DIR" >&2
    exit 1
fi

echo "Installing the pinned T3 dependency graph..."
mise exec -- pnpm --dir "$T3_DIR" install --frozen-lockfile

echo "Building the pinned T3 web client..."
mise exec -- pnpm --dir "$T3_DIR" --filter @t3tools/web build

echo "Building the pinned T3 server..."
mise exec -- pnpm --dir "$T3_DIR" --filter t3 build:bundle

mkdir -p "$HOME/.local/bin"
ln -sfn "$REPO_DIR/bin/t3-pinned" "$HOME/.local/bin/t3-pinned"
"$REPO_DIR/bin/t3-pinned" --version
