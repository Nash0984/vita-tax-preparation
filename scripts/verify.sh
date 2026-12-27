#!/usr/bin/env bash
set -euo pipefail

# Unified local and CI verification script for Nash0984/vita-tax-preparation.
# Usage: ./scripts/verify.sh [--fast]

FAST=0
for arg in "$@"; do
  case "$arg" in
    --fast) FAST=1 ;;
    -h|--help) echo "Usage: ./scripts/verify.sh [--fast]"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 1 ;;
  esac
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if ! command -v initdb >/dev/null 2>&1; then
  pg_bin="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -n 1 || true)"
  if [[ -n "$pg_bin" && -x "$pg_bin/initdb" ]]; then
    PATH="$PATH:$pg_bin"
    export PATH
  fi
fi

pnpm run typecheck
pnpm run test:scripts
pnpm run check:test-discovery
pnpm run check:audit-exceptions

if [[ "$FAST" -eq 0 ]]; then
  pnpm run build
  pnpm run test
  pnpm audit --audit-level=high
fi

echo "==> vita-tax-preparation verification passed."
