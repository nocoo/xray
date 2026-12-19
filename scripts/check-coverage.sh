#!/usr/bin/env bash
set -euo pipefail

echo "━━━ build @xray/shared ━━━"
bun --cwd packages/shared run build >/dev/null

PKGS=("@xray/shared:packages/shared" "@xray/worker:packages/worker" "@xray/ui:packages/ui")
PIDS=()
LOGS=()

cleanup() { rm -f "${LOGS[@]:-}"; }
trap cleanup EXIT

mkdir -p coverage
rm -f coverage/lcov.info

for entry in "${PKGS[@]}"; do
	name="${entry%%:*}"
	dir="${entry#*:}"
	log="$(mktemp)"
	LOGS+=("$log")
	echo "━━━ $name bun test --coverage ━━━"
	(cd "$dir" && bun test --coverage --coverage-reporter=text --coverage-reporter=lcov --coverage-dir=coverage src >"$log" 2>&1) &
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
		echo "❌ $name tests failed (exit $rc)"
		FAIL=1
	fi
done

if [ "$FAIL" -ne 0 ]; then
	exit 1
fi

for entry in "${PKGS[@]}"; do
	dir="${entry#*:}"
	lcov="$dir/coverage/lcov.info"
	if [ ! -f "$lcov" ]; then
		echo "❌ Missing $lcov" >&2
		exit 1
	fi
	sed "s|^SF:|SF:${dir}/|" "$lcov" >> coverage/lcov.info
done

echo ""
echo "✅ Merged aggregate LCOV into coverage/lcov.info"
