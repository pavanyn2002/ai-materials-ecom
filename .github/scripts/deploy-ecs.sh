#!/usr/bin/env bash
# deploy-ecs.sh <environment> <image tag> (R0-12, ADR-0019). Called by .github/workflows/deploy.yml.
#  1. Registers a new revision of each task definition with the new image. It starts from the
#     latest revision, so environment changes Terraform registered since the last deploy carry over.
#  2. Runs migrations as one-off tasks, Identity first. A failure stops here; nothing is updated.
#  3. Updates every service and waits. ECS's circuit breaker rolls back tasks that fail health checks.
#  4. Runs the smoke check. If it fails, every service goes back to its previous revision.
# Migrations are not rolled back: they must stay compatible with the previous release (ADR-0003).
# Needs: CLUSTER, REGISTRY (<registry>/brand), SUBNETS (comma-separated), SECURITY_GROUP, PUBLIC_URLS (JSON).
set -euo pipefail

ENVIRONMENT=$1
TAG=$2
: "${CLUSTER:?}" "${REGISTRY:?}" "${SUBNETS:?}" "${SECURITY_GROUP:?}" "${PUBLIC_URLS:?}"
SERVICES=(identity core-api comms payments workers ops)
MIGRATED=(identity core-api comms payments)
NETWORK="awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SECURITY_GROUP],assignPublicIp=DISABLED}"
WORK=$(mktemp -d)
declare -A previous next

log() { echo "deploy: $*" >&2; }

# register <name>: a new revision of <environment>-<name> running <name>:<tag>; prints its ARN.
register() {
  aws ecs describe-task-definition --task-definition "$ENVIRONMENT-$1" --query taskDefinition \
    > "$WORK/$1.json"
  jq --arg image "$REGISTRY/$1:$TAG" --arg name "$1" '
    .containerDefinitions |= map(if .name == $name then .image = $image else . end)
    | {family, taskRoleArn, executionRoleArn, networkMode, containerDefinitions, volumes,
       requiresCompatibilities, cpu, memory, runtimePlatform}
    | with_entries(select(.value != null))' "$WORK/$1.json" > "$WORK/$1.new.json"
  aws ecs register-task-definition --cli-input-json "file://$WORK/$1.new.json" \
    --query taskDefinition.taskDefinitionArn --output text
}

# run_task <task definition ARN> <container> <command...>: a one-off task; fails unless it exits 0.
run_task() {
  local definition=$1 container=$2
  shift 2
  local overrides arn code
  # One argument per line on stdin: jq would read arguments like --silent as its own options.
  overrides=$(printf '%s\n' "$@" | jq -Rnc --arg name "$container" '{containerOverrides: [{name: $name, command: [inputs]}]}')
  arn=$(aws ecs run-task --cluster "$CLUSTER" --launch-type FARGATE --task-definition "$definition" \
    --network-configuration "$NETWORK" --overrides "$overrides" --query 'tasks[0].taskArn' --output text)
  aws ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$arn"
  code=$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$arn" \
    --query 'tasks[0].containers[0].exitCode' --output text)
  [ "$code" = "0" ] || { log "$container: '$*' exited with $code (logs: /ecs/$ENVIRONMENT/$container)"; return 1; }
}

# roll_out <name=ARN ...>: points each service at a task definition and waits for all of them.
roll_out() {
  local pair
  for pair in "$@"; do
    aws ecs update-service --cluster "$CLUSTER" --service "${pair%%=*}" \
      --task-definition "${pair#*=}" --query 'service.serviceName' --output text > /dev/null
  done
  aws ecs wait services-stable --cluster "$CLUSTER" --services "${SERVICES[@]}"
}

# Health and sign-in pages everywhere; then SMOKE_COMMAND when set (staging runs the R0-16 smoke
# suite; prod has no test hooks, so it stops at health).
smoke() {
  local name url
  for name in $(jq -r 'keys[]' <<< "$PUBLIC_URLS"); do
    url=$(jq -r --arg n "$name" '.[$n]' <<< "$PUBLIC_URLS")
    if [ "$name" = ops ]; then url="$url/login"; else url="$url/v1/health"; fi
    curl -fsS --retry 5 --retry-all-errors --retry-delay 5 --max-time 10 -o /dev/null "$url" \
      || { log "smoke: $url failed"; return 1; }
  done
  if [ -n "${SMOKE_COMMAND:-}" ]; then
    bash -c "$SMOKE_COMMAND" || { log "smoke suite failed"; return 1; }
  fi
}

rollback() {
  local pairs=() name
  for name in "${SERVICES[@]}"; do pairs+=("$name=${previous[$name]}"); done
  log "rolling back to the previous task definitions"
  roll_out "${pairs[@]}"
}

for name in "${SERVICES[@]}"; do
  previous[$name]=$(aws ecs describe-services --cluster "$CLUSTER" --services "$name" \
    --query 'services[0].taskDefinition' --output text)
  next[$name]=$(register "$name")
  log "$name: ${next[$name]}"
done
register tools > /dev/null

for name in "${MIGRATED[@]}"; do
  log "$name: migrating"
  run_task "${next[$name]}" "$name" node dist/migrate.js
done

pairs=()
for name in "${SERVICES[@]}"; do pairs+=("$name=${next[$name]}"); done
if ! roll_out "${pairs[@]}"; then
  log "services did not stabilise"
  rollback
  exit 1
fi

if ! smoke; then
  rollback
  exit 1
fi
log "$ENVIRONMENT is on $TAG"
