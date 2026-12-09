#!/usr/bin/env bash
# Unit tests for the TRACEPOINT analysis engine.
# No test framework dependency: compiles the engine + tests with the
# project's TypeScript compiler into a temp dir, then runs node --test
# against the compiled output. Nothing is written into the repo.
#
# ALL test files are compiled and run (tests/*.test.ts and
# src/lib/*.test.ts), together with every src/lib source module they
# import. When a new test file is added, it is picked up automatically
# by the tsconfig's include globs — do not maintain a hand-written
# file list. The tsconfig (scripts/tsconfig.unit-tests.json) carries
# the @/* path mapping and JSX transform the project tsconfig has,
# because one test renders a .tsx component.
#
# The compiled output lives in /tmp, so bare package imports
# (bs58, @solana/web3.js, @solana/spl-token, react) would not resolve
# from there. NODE_PATH points the test processes at the repo's
# node_modules instead — no in-repo build artefacts needed.
set -euo pipefail
cd "$(dirname "$0")/.."

OUT="$(mktemp -d /tmp/tracepoint-tests.XXXXXX)"
trap 'rm -rf "$OUT"' EXIT

npx tsc -p scripts/tsconfig.unit-tests.json --outDir "$OUT"

# The compiled .tsx component still requires "@/..." (tsconfig paths
# are compile-time only), so point a temp node_modules/@ symlink at
# the compiled src/ tree and put it first on NODE_PATH. The repo's
# node_modules stays second for real packages (bs58, @solana/*,
# react). Everything lives under $OUT and is removed on exit.
mkdir -p "$OUT/node_modules"
ln -s "$OUT/src" "$OUT/node_modules/@"

# Run every compiled test file. (node --test does not search a bare
# directory argument reliably here, so the files are globbed.)
NODE_PATH="$OUT/node_modules:$PWD/node_modules" node --test \
  "$OUT"/tests/*.test.js \
  "$OUT"/src/lib/*.test.js
