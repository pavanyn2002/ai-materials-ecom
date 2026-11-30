#!/usr/bin/env bash
# The batch gate (R2 plan §0.7, AGENTS.md rule 11) in one run, for a GitHub Codespace or any Linux
# machine with Docker: CI's checks, every package's tests with coverage, then the local stack with
# the smoke suite and each app's Playwright suite against production builds.
#
#   bash scripts/gate.sh                 # everything
#   GATE_STEPS="checks tests" bash scripts/gate.sh
#   GATE_STEPS="stack smoke e2e" GATE_E2E="ops web" bash scripts/gate.sh
#   GATE_STEPS="stack smoke guide" bash scripts/gate.sh   # the product guide's screenshots
#   EDITION=materials bash scripts/gate.sh                  # one product (docs/design/editions.md §7)
#
# EDITION (combined, materials or projects; default combined) picks the product the stack runs:
# db-reset writes it to every service, the apps it builds and starts drop the absent product's
# (Pro without Projects, Seller Hub without Materials, the search service without Materials), and
# the smoke, the e2e and guide specs, the screens report and the guide's collection follow it.
#
# Every step runs even when an earlier one fails (except those that need the stack), so one run
# shows every failure. Logs go to gate-logs/<step>.log; the summary lists each step's result and
# the script exits non-zero when any step failed.
set -uo pipefail

cd "$(dirname "$0")/.."

STEPS="${GATE_STEPS:-checks tests stack smoke e2e}"
EDITION="${EDITION:-materials}"
case "$EDITION" in
  combined) EDITION_APPS="ops web seller cms" ;;
  materials) EDITION_APPS="web ops seller cms" ;;
  projects) EDITION_APPS="web ops pro cms" ;;
  *)
    echo "EDITION must be combined, materials or projects, not $EDITION."
    exit 2
    ;;
esac
# Every step reads it: db-reset (EDITION), the smoke and the Playwright suites (PLATFORM_EDITION).
export EDITION PLATFORM_EDITION="$EDITION"
E2E_APPS="${GATE_E2E:-$EDITION_APPS}"
# The apps built and started: the edition's, as turbo filters.
APP_FILTERS=()
for app in web ops pro seller cms; do
  [[ " $EDITION_APPS " == *" $app "* ]] && APP_FILTERS+=("--filter=@app/$app")
done
# The search service and its OpenSearch run only with Materials (editions.md §4.3).
if [[ $EDITION == projects ]]; then
  COMPOSE_PROFILES=()
  SERVICE_FILTERS=("--filter=./services/*" "--filter=!@svc/search")
else
  COMPOSE_PROFILES=(--profile search)
  SERVICE_FILTERS=("--filter=./services/*")
fi
# Parallel test packages: each integration suite starts its own Postgres container, so two at a
# time on a 4-core, 16 GB Codespace.
TEST_CONCURRENCY="${GATE_TEST_CONCURRENCY:-2}"
LOGS=gate-logs
mkdir -p "$LOGS"

declare -a RESULTS=()
FAILED=0
STACK_UP=0

has_step() { [[ " $STEPS " == *" $1 "* ]]; }

# run <name> <command...>: runs and logs one step, recording pass or fail.
run() {
  local name=$1
  shift
  local log="$LOGS/$name.log"
  local started=$SECONDS
  echo "── $name: $*"
  if "$@" >"$log" 2>&1; then
    RESULTS+=("PASS  $name ($((SECONDS - started))s)")
  else
    RESULTS+=("FAIL  $name ($((SECONDS - started))s) — see $log")
    FAILED=1
    tail -n 30 "$log"
    return 1
  fi
}

skip() { RESULTS+=("SKIP  $1 ($2)"); }

stop_platform() {
  if [[ -n "${PLATFORM_PID:-}" ]]; then
    kill "$PLATFORM_PID" 2>/dev/null
    # turbo's children keep the ports otherwise.
    pkill -f "next start" 2>/dev/null
    pkill -f "start:local" 2>/dev/null
    # The services run as `with-env.mjs <service> tsx src/server.ts`: left running, the next gate's
    # services cannot listen and Playwright starts `pnpm dev` in their place.
    pkill -f "scripts/with-env.mjs" 2>/dev/null
    if ! command -v pkill >/dev/null; then
      # Windows (Git Bash) has no pkill: stop whatever listens on the apps' and services' ports.
      powershell.exe -NoProfile -Command "Get-NetTCPConnection -State Listen -LocalPort (3000..3004 + 4000..4010) -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id \$_.OwningProcess -Force -ErrorAction SilentlyContinue }"
    fi
  fi
}
trap stop_platform EXIT

run install pnpm install --frozen-lockfile || {
  echo "Install failed; nothing else can run."
  exit 1
}

if has_step checks; then
  run lint pnpm lint
  run typecheck pnpm turbo run typecheck
  run typecheck-scripts pnpm exec tsc -p scripts
  run contracts pnpm contracts:check
  run authz pnpm authz:coverage
fi

if has_step tests; then
  # GATE_TEST_FILTER narrows the packages, e.g. "--filter=./services/*" on a laptop whose
  # light checks ran on the VM (realestate-checks).
  # shellcheck disable=SC2086
  run tests pnpm turbo run test ${GATE_TEST_FILTER:-} --continue --concurrency="$TEST_CONCURRENCY" -- \
    --coverage.reporter=text-summary --coverage.reporter=json-summary
fi

if has_step stack; then
  # With OpenSearch (not in Projects): the storefront's search and category suites read the
  # product index.
  if run compose docker compose "${COMPOSE_PROFILES[@]}" up -d --wait &&
    run db-reset pnpm db:reset &&
    run chromium pnpm --filter @app/ops exec playwright install --with-deps chromium &&
    run build pnpm turbo run build:local "${APP_FILTERS[@]}"; then
    echo "── platform: starting (log: $LOGS/platform.log)"
    nohup pnpm turbo run start:local "${SERVICE_FILTERS[@]}" "${APP_FILTERS[@]}" --concurrency=30 \
      --log-order=stream >"$LOGS/platform.log" 2>&1 &
    PLATFORM_PID=$!
    # The pages the e2e suites start from (web's home reads the CMS, which a fresh stack lacks).
    if timeout 300 bash -c 'until curl -sf http://localhost:3003/login >/dev/null &&
        curl -sf http://localhost:3000/account/sign-in >/dev/null; do sleep 3; done'; then
      STACK_UP=1
      RESULTS+=("PASS  platform")
    else
      RESULTS+=("FAIL  platform (not up in 5 minutes) — see $LOGS/platform.log")
      FAILED=1
    fi
  fi
fi

if has_step smoke; then
  if [[ $STACK_UP == 1 ]]; then
    run smoke pnpm smoke --env=local
  else
    skip smoke "the platform is not up"
  fi
fi

if has_step e2e; then
  for app in $E2E_APPS; do
    if [[ $STACK_UP == 1 ]]; then
      # The smoke step has just readied the stack; each suite's own setup would run it again.
      E2E_SKIP_SMOKE=1 run "e2e-$app" pnpm --filter "@app/$app" test:e2e
    else
      skip "e2e-$app" "the platform is not up"
    fi
  done
  # TF-UI-50: the gallery of the screens the suites captured.
  run screens-report pnpm screens:report "$LOGS/screens"
fi

# The product guide's captures (docs/guide): each app's e2e/guide specs, then every flow's steps
# gathered in $LOGS/guide. Not part of the default steps: GATE_STEPS="stack smoke guide".
if has_step guide; then
  for app in $E2E_APPS; do
    if [[ $STACK_UP == 1 ]]; then
      if [[ -d "apps/$app/e2e/guide" ]]; then
        # LANGUAGE: Chromium on Linux draws native date fields in this language (dd/mm/yyyy).
        GUIDE=1 E2E_SKIP_SMOKE=1 LANGUAGE=en_IN run "guide-$app" pnpm --filter "@app/$app" exec playwright test e2e/guide
      fi
    else
      skip "guide-$app" "the platform is not up"
    fi
  done
  run guide-collect pnpm guide:collect "$LOGS/guide"
fi

echo
# Combined's line as before; a single product's names it.
[[ $EDITION == combined ]] && EDITION_NOTE="" || EDITION_NOTE=", edition $EDITION"
echo "Gate summary ($(git rev-parse --short HEAD)$EDITION_NOTE):"
printf '  %s\n' "${RESULTS[@]}"
exit $FAILED
