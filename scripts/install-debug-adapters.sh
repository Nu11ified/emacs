#!/usr/bin/env bash

set -euo pipefail

REPOSITORY_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
ADAPTER_ROOT="$REPOSITORY_ROOT/var/dape/adapters"

JS_DEBUG_VERSION="1.117.0"
JS_DEBUG_SHA256="ad8d04ede9d4b75cc290fd5438a65047a06f786d04f604b6112485b36f090772"
JS_DEBUG_URL="https://github.com/microsoft/vscode-js-debug/releases/download/v${JS_DEBUG_VERSION}/js-debug-dap-v${JS_DEBUG_VERSION}.tar.gz"

LUA_DEBUG_VERSION="0.3.3"
LUA_DEBUG_SHA256="84cd428312459f5f511d98e9bed914fb9cff828cc132cb55ac0587225b2673ba"
LUA_DEBUG_URL="https://open-vsx.org/api/tomblind/local-lua-debugger-vscode/${LUA_DEBUG_VERSION}/file/tomblind.local-lua-debugger-vscode-${LUA_DEBUG_VERSION}.vsix"

checksum_file() {
    local expected="$1"
    local file="$2"

    if command -v shasum >/dev/null 2>&1; then
        printf '%s  %s\n' "$expected" "$file" | shasum -a 256 -c -
    elif command -v sha256sum >/dev/null 2>&1; then
        printf '%s  %s\n' "$expected" "$file" | sha256sum -c -
    else
        echo "A SHA-256 checksum tool is required." >&2
        exit 1
    fi
}

if ! command -v curl >/dev/null 2>&1 || ! command -v unzip >/dev/null 2>&1; then
    echo "curl and unzip are required to install debug adapters." >&2
    exit 1
fi

temporary_directory="$(mktemp -d)"
trap 'rm -rf "$temporary_directory"' EXIT

mkdir -p "$ADAPTER_ROOT"

curl --fail --location --silent --show-error "$JS_DEBUG_URL" \
    --output "$temporary_directory/js-debug.tar.gz"
checksum_file "$JS_DEBUG_SHA256" "$temporary_directory/js-debug.tar.gz"
rm -rf "$ADAPTER_ROOT/js-debug"
tar -xzf "$temporary_directory/js-debug.tar.gz" -C "$ADAPTER_ROOT"

curl --fail --location --silent --show-error "$LUA_DEBUG_URL" \
    --output "$temporary_directory/lua-debug.vsix"
checksum_file "$LUA_DEBUG_SHA256" "$temporary_directory/lua-debug.vsix"
rm -rf "$ADAPTER_ROOT/lua-local"
mkdir -p "$ADAPTER_ROOT/lua-local"
unzip -q "$temporary_directory/lua-debug.vsix" -d "$ADAPTER_ROOT/lua-local"

test -r "$ADAPTER_ROOT/js-debug/src/dapDebugServer.js"
test -r "$ADAPTER_ROOT/lua-local/extension/extension/debugAdapter.js"

echo "Pinned debug adapters installed under: $ADAPTER_ROOT"
