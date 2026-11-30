#!/usr/bin/env bash
# Checks deploy-ecs.sh against a fake `aws` and `curl` (no AWS involved): the happy path, a failed
# migration (nothing updated), and a failed smoke check (every service rolled back).
# Run: docker run --rm -v "$PWD/.github/scripts:/s" alpine:3.20 sh -c 'apk add -q bash jq && bash /s/deploy-ecs.test.sh'
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
FAKE=$(mktemp -d)
export CALLS="$FAKE/calls"

cat > "$FAKE/aws" <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "$CALLS"
arg() { local want=$1; shift; while [ $# -gt 0 ]; do [ "$1" = "$want" ] && { echo "$2"; return; }; shift; done; }
case "$2" in
  describe-task-definition)
    family=$(arg --task-definition "$@")
    jq -n --arg f "$family" --arg c "${family#staging-}" '{family: $f, taskDefinitionArn: "arn:td/\($f):1",
      revision: 1, status: "ACTIVE", networkMode: "awsvpc", cpu: "256", memory: "512",
      containerDefinitions: [{name: $c, image: "old"}, {name: "adot", image: "collector"}]}' ;;
  register-task-definition)
    file=$(arg --cli-input-json "$@"); file=${file#file://}
    jq -c '{family, images: [.containerDefinitions[].image], revision, status}' "$file" >> "$CALLS"
    echo "arn:td/$(jq -r .family "$file"):2" ;;
  describe-services) echo "arn:td/staging-$(arg --services "$@"):1" ;;
  run-task) echo "arn:task/1" ;;
  describe-tasks) echo "${MIGRATE_EXIT:-0}" ;;
  update-service) arg --service "$@" ;;
  wait) exit 0 ;;
esac
EOF
cat > "$FAKE/curl" <<'EOF'
#!/usr/bin/env bash
echo "curl ${*: -1}" >> "$CALLS"
[ -z "${SMOKE_FAILS:-}" ]
EOF
chmod +x "$FAKE/aws" "$FAKE/curl"
export PATH="$FAKE:$PATH" CLUSTER=brand-staging REGISTRY=reg/brand SUBNETS=s1,s2 SECURITY_GROUP=sg1
export PUBLIC_URLS='{"identity":"https://identity.x","ops":"https://ops.x"}'

fail() { echo "FAIL: $*"; cat "$CALLS"; exit 1; }
deploy() { : > "$CALLS"; bash "$HERE/deploy-ecs.sh" staging abc123 2> "$FAKE/stderr"; }
updates() { grep -c "^ecs update-service .*--task-definition arn:td/staging-.*:$1" "$CALLS" || true; }

# Happy path.
deploy || fail "happy path exited non-zero"
grep -q '"family":"staging-identity","images":\["reg/brand/identity:abc123","collector"\],"revision":null,"status":null' "$CALLS" \
  || fail "the new image is not in the registered definition, or read-only fields were kept"
grep -q 'reg/brand/tools:abc123' "$CALLS" || fail "tools was not registered"
[ "$(grep -c '^ecs run-task' "$CALLS")" = 4 ] || fail "expected four migrations"
grep -m1 '^ecs run-task' "$CALLS" | grep -q 'staging-identity:2' || fail "Identity must migrate first"
[ "$(updates 2)" = 6 ] || fail "every service should move to the new revision"
[ "$(updates 1)" = 0 ] || fail "nothing should roll back"
grep -q 'curl https://ops.x/login' "$CALLS" || fail "Ops is checked at /login"
echo "ok: happy path"

# A failed migration stops before any service changes.
if MIGRATE_EXIT=1 deploy; then fail "a failed migration must fail the deploy"; fi
[ "$(grep -c '^ecs update-service' "$CALLS" || true)" = 0 ] || fail "services changed after a failed migration"
grep -q "exited with 1" "$FAKE/stderr" || fail "the failure is not reported"
echo "ok: failed migration"

# A failed smoke check rolls every service back.
if SMOKE_FAILS=1 deploy; then fail "a failed smoke check must fail the deploy"; fi
[ "$(updates 2)" = 6 ] && [ "$(updates 1)" = 6 ] || fail "expected six updates forward and six back"
echo "ok: failed smoke rolls back"

# A failing smoke suite (SMOKE_COMMAND) rolls back too; a passing one does not.
if SMOKE_COMMAND='exit 3' deploy; then fail "a failed smoke suite must fail the deploy"; fi
[ "$(updates 1)" = 6 ] || fail "a failed smoke suite should roll every service back"
SMOKE_COMMAND='echo suite-ran >> "$CALLS"' deploy || fail "a passing smoke suite failed the deploy"
grep -q suite-ran "$CALLS" && [ "$(updates 1)" = 0 ] || fail "the suite did not run, or rolled back"
echo "ok: smoke suite gates the deploy"
