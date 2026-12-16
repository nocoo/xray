#!/usr/bin/env bash
set -euo pipefail

echo "━━━ build @xray/shared ━━━"
bunx turbo run build --filter=@xray/shared >/dev/null

PKGS=("@xray/shared:packages/shared" "@xray/worker:packages/worker" "@xray/ui:packages/ui")
PIDS=()
LOGS=()

cleanup() { rm -f "${LOGS[@]:-}"; }
trap cleanup EXIT

for entry in "${PKGS[@]}"; do
	name="${entry%%:*}"
	dir="${entry#*:}"
	log="$(mktemp)"
	LOGS+=("$log")
	echo "━━━ $name vitest coverage (≥90/90/85/90) ━━━"
	(bun --cwd "$dir" vitest run --coverage >"$log" 2>&1) &
	PIDS+=("$!")
done

FAIL=0
for i in "${!PIDS[@]}"; do
	name="${PKGS[$i]%%:*}"
	set +e
	wait "${PIDS[$i]}"
	rc=$?
	set -e
	echo ""
	echo "━━━ $name coverage result ━━━"
	cat "${LOGS[$i]}"
	if [ "$rc" -ne 0 ]; then
		echo "❌ $name tests or coverage threshold failed (exit $rc)"
		FAIL=1
	fi
done

if [ "$FAIL" -ne 0 ]; then
	exit 1
fi
echo ""
echo "✅ All packages meet ≥90/90/85/90 coverage thresholds"
