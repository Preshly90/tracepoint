#!/usr/bin/env bash
# Unit tests for the TRACEPOINT analysis engine (Milestone 3).
# No test framework dependency: compiles the engine + tests with the
# project's TypeScript compiler into a temp dir, then runs node --test
# against the compiled output. Nothing is written into the repo.
set -euo pipefail
cd "$(dirname "$0")/.."

OUT="$(mktemp -d /tmp/tracepoint-tests.XXXXXX)"
trap 'rm -rf "$OUT"' EXIT

npx tsc \
  --module commonjs \
  --target es2022 \
  --moduleResolution node \
  --esModuleInterop \
  --skipLibCheck \
  --strict \
  --outDir "$OUT" \
  tests/liquidity-deterioration.test.ts \
  tests/volume-anomalies.test.ts \
  tests/price-liquidity-divergence.test.ts \
  tests/exit-impact.test.ts \
  tests/holder-authority.test.ts \
  tests/memo.test.ts \
  tests/history.test.ts \
  tests/data-source.test.ts \
  tests/fixtures.ts \
  src/lib/signals/*.ts src/lib/memo.ts src/lib/history.ts src/lib/data-source.ts

# Run only this milestone's compiled tests (other agents own the rest).
node --test "$OUT/tests/liquidity-deterioration.test.js" \
  "$OUT/tests/volume-anomalies.test.js" \
  "$OUT/tests/price-liquidity-divergence.test.js" \
  "$OUT/tests/exit-impact.test.js" \
  "$OUT/tests/holder-authority.test.js" \
  "$OUT/tests/memo.test.js" \
  "$OUT/tests/history.test.js" \
  "$OUT/tests/data-source.test.js"
