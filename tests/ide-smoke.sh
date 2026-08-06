#!/usr/bin/env bash

set -euo pipefail

REPOSITORY_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$REPOSITORY_ROOT"

run_locked() {
    mise exec -- "$@"
}

echo "[C++] configure/build/test/run"
run_locked cmake -S tests/fixtures/cpp -B tests/fixtures/cpp/build \
    -G Ninja -DCMAKE_BUILD_TYPE=Debug -DCMAKE_EXPORT_COMPILE_COMMANDS=ON
run_locked cmake --build tests/fixtures/cpp/build
run_locked ctest --test-dir tests/fixtures/cpp/build --output-on-failure
tests/fixtures/cpp/build/cpp-smoke

echo "[Go] build/test/run/debugger"
(cd tests/fixtures/go && run_locked go build ./... && run_locked go test ./... && run_locked go run .)
run_locked dlv version >/dev/null

echo "[TypeScript] build/test/run"
(cd tests/fixtures/typescript && run_locked npm run build && run_locked npm test && run_locked npm start)
test -r var/dape/adapters/js-debug/src/dapDebugServer.js

echo "[Python] build/test/run/debugger"
(cd tests/fixtures/python && run_locked python3 -m compileall -q . && run_locked pytest -q && run_locked python3 main.py)
run_locked debugpy-adapter --help >/dev/null

echo "[Emacs Lisp] build/test/run"
emacs --batch -Q -f batch-byte-compile tests/fixtures/elisp/main.el
emacs --batch -Q -l tests/fixtures/elisp/main.el -f ert-run-tests-batch-and-exit
emacs --batch -Q -l tests/fixtures/elisp/main.el

echo "[Common Lisp] load/assert/run"
run_locked sbcl --script tests/fixtures/lisp/main.lisp

echo "[Lua] parse/run/debugger"
run_locked luac -p tests/fixtures/lua/main.lua
run_locked lua tests/fixtures/lua/main.lua
test -r var/dape/adapters/lua-local/extension/extension/debugAdapter.js

echo "[LSP] Eglot initialize/shutdown"
emacs --batch -Q -l early-init.el -l init.el -l tests/eglot-smoke.el

echo "IDE_SMOKE_OK"
