#!/usr/bin/env bash
# Quality gate with SonarQube in Docker (manifesto §7). Used by CI and locally:
#
#   scripts/sonar.sh          # from the repository root; needs Docker, Node.js and pnpm
#
# 1. starts SonarQube (infra/sonarqube/compose.yaml) and waits until it is up;
# 2. creates the "SideQuest" quality gate on overall code (see GATE_CONDITIONS);
# 3. runs the unit and integration tests with coverage;
# 4. analyses the code with sonar-scanner (Docker) and fails if the gate fails.
#
# The server starts empty, so the default gate, which looks only at new code,
# would always pass: the project gate checks the whole code base instead.
# The report stays at http://localhost:9000/dashboard?id=sidequest until
# `docker compose -f infra/sonarqube/compose.yaml down -v`.
set -euo pipefail

cd "$(dirname "$0")/.."

SONAR_URL="${SONAR_URL:-http://localhost:9000}"
SCANNER_IMAGE="sonarsource/sonar-scanner-cli:12.5.0.4351_8.5.0"
PROJECT_KEY="sidequest"
GATE_NAME="SideQuest"
# metric, operator, error threshold. Ratings: 1 = A ... 5 = E.
GATE_CONDITIONS=(
  "software_quality_security_rating GT 1"
  "software_quality_reliability_rating GT 1"
  "software_quality_maintainability_rating GT 1"
  "duplicated_lines_density GT 3"
  "coverage LT 60"
)
PACKAGES=(
  apps/services/identity
  apps/services/quest
  apps/services/notifications
  packages/contracts
  packages/messaging
  packages/service-kit
)

log() { printf '\n==> %s\n' "$*"; }

api() { # method path [curl args...]: authenticated call that fails on HTTP errors
  local method=$1 path=$2
  shift 2
  curl -fsS -u "$AUTH" -X "$method" "$SONAR_URL$path" "$@"
}

log "Starting SonarQube"
docker compose -f infra/sonarqube/compose.yaml up -d
for _ in $(seq 1 90); do
  status=$(curl -fsS "$SONAR_URL/api/system/status" 2>/dev/null | sed -n 's/.*"status":"\([A-Z_]*\)".*/\1/p' || true)
  [ "$status" = "UP" ] && break
  sleep 5
done
if [ "${status:-}" != "UP" ]; then
  echo "SonarQube did not start (status: ${status:-unreachable})" >&2
  docker compose -f infra/sonarqube/compose.yaml logs --tail 50 sonarqube >&2
  exit 1
fi

# A new server has admin/admin: replace it with a random password for this run.
# A server that was already set up keeps its password: pass it as SONAR_ADMIN_PASSWORD.
if [ -z "${SONAR_ADMIN_PASSWORD:-}" ]; then
  SONAR_ADMIN_PASSWORD="Sq-$(openssl rand -hex 16)-1a!"
  AUTH="admin:admin" api POST /api/users/change_password \
    --data-urlencode "login=admin" \
    --data-urlencode "previousPassword=admin" \
    --data-urlencode "password=$SONAR_ADMIN_PASSWORD" >/dev/null || {
    echo "Cannot log in as admin/admin: set SONAR_ADMIN_PASSWORD for this server" >&2
    exit 1
  }
  # In CI the server lives only for the job, but the password still stays out of the log.
  [ -n "${GITHUB_ACTIONS:-}" ] && echo "::add-mask::$SONAR_ADMIN_PASSWORD"
  echo "admin password for this server: $SONAR_ADMIN_PASSWORD"
fi
AUTH="admin:$SONAR_ADMIN_PASSWORD"

log "Quality gate \"$GATE_NAME\""
api POST /api/qualitygates/destroy --data-urlencode "name=$GATE_NAME" >/dev/null 2>&1 || true
api POST /api/qualitygates/create --data-urlencode "name=$GATE_NAME" >/dev/null
for condition in "${GATE_CONDITIONS[@]}"; do
  read -r metric op error <<<"$condition"
  echo "  fail when $metric $op $error"
  api POST /api/qualitygates/create_condition \
    --data-urlencode "gateName=$GATE_NAME" \
    --data-urlencode "metric=$metric" \
    --data-urlencode "op=$op" \
    --data-urlencode "error=$error" >/dev/null
done
api POST /api/projects/create \
  --data-urlencode "project=$PROJECT_KEY" \
  --data-urlencode "name=SideQuest" >/dev/null 2>&1 || true
api POST /api/qualitygates/select \
  --data-urlencode "gateName=$GATE_NAME" \
  --data-urlencode "projectKey=$PROJECT_KEY" >/dev/null

log "Tests with coverage"
# Unit tests, then integration tests (Testcontainers: PostgreSQL/PostGIS and NATS in
# Docker), each into its own lcov report: SonarQube adds them up. Controllers and
# repositories are covered only by the integration tests. SONAR_INTEGRATION=0 skips them.
coverage() { # package vitest-config report-dir
  local package=$1 config=$2 dir=$3
  (
    cd "$package"
    rm -rf "$dir"
    pnpm exec vitest run --config "$config" --coverage --coverage.reporter=lcov \
      --coverage.reportsDirectory="$dir" --coverage.include='src/**/*.ts' \
      --coverage.exclude='src/**/*.spec.ts' --coverage.exclude='src/generated/**'
    # Vitest writes paths relative to the package; the scanner reads them from the root.
    sed -i "s|^SF:\([^/]\)|SF:$package/\1|" "$dir/lcov.info"
  )
}
pnpm turbo run build --filter='./packages/*' >/dev/null
for package in "${PACKAGES[@]}"; do
  coverage "$package" vitest.config.ts coverage
  if [ "${SONAR_INTEGRATION:-1}" != 0 ] && [ -f "$package/vitest.config.integration.ts" ]; then
    coverage "$package" vitest.config.integration.ts coverage-integration
  fi
done

log "Analysis"
TOKEN=$(api POST /api/user_tokens/generate \
  --data-urlencode "name=scan-$(date +%s)" \
  --data-urlencode "type=PROJECT_ANALYSIS_TOKEN" \
  --data-urlencode "projectKey=$PROJECT_KEY" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
docker run --rm --network host \
  --user "$(id -u):$(id -g)" \
  -e SONAR_HOST_URL="$SONAR_URL" \
  -e SONAR_TOKEN="$TOKEN" \
  -e SONAR_USER_HOME=/usr/src/.scannerwork/cache \
  -v "$PWD:/usr/src" \
  "$SCANNER_IMAGE" \
  -Dsonar.working.directory=/usr/src/.scannerwork/work \
  -Dsonar.qualitygate.wait=true \
  -Dsonar.qualitygate.timeout=600 && passed=true || passed=false

log "Result"
api GET "/api/qualitygates/project_status?projectKey=$PROJECT_KEY" |
  node -e '
    const { projectStatus } = JSON.parse(require("fs").readFileSync(0, "utf8"));
    console.log(`Quality gate: ${projectStatus.status}`);
    for (const c of projectStatus.conditions ?? [])
      console.log(`  ${c.status.padEnd(5)} ${c.metricKey} = ${c.actualValue} (fails when ${c.comparator} ${c.errorThreshold})`);
  '

# The CI server is gone after the job: print what to fix, not only the verdict.
if [ "$passed" != true ]; then
  log "Security issues and hotspots"
  { api GET "/api/issues/search?componentKeys=$PROJECT_KEY&impactSoftwareQualities=SECURITY&issueStatuses=OPEN,CONFIRMED&ps=100" || echo '{"issues":[]}'; } |
    node -e '
      const { issues } = JSON.parse(require("fs").readFileSync(0, "utf8"));
      for (const i of issues)
        console.log(`  ${i.impacts.map((x) => x.severity).join("/")} ${i.component.split(":")[1]}:${i.line ?? "-"} [${i.rule}] ${i.message}`);
    '
  { api GET "/api/hotspots/search?project=$PROJECT_KEY&ps=100" || echo '{"hotspots":[]}'; } |
    node -e '
      const { hotspots } = JSON.parse(require("fs").readFileSync(0, "utf8"));
      for (const h of hotspots)
        console.log(`  hotspot ${h.vulnerabilityProbability} ${h.component.split(":")[1]}:${h.line ?? "-"} [${h.ruleKey}] ${h.message}`);
    '
  log "Most duplicated files"
  { api GET "/api/measures/component_tree?component=$PROJECT_KEY&metricKeys=duplicated_lines,duplicated_lines_density&qualifiers=FIL&s=metric&metricSort=duplicated_lines&asc=false&ps=15" || echo '{"components":[]}'; } |
    node -e '
      const { components } = JSON.parse(require("fs").readFileSync(0, "utf8"));
      for (const c of components) {
        const m = Object.fromEntries(c.measures.map((x) => [x.metric, x.value]));
        if (Number(m.duplicated_lines) > 0) console.log(`  ${m.duplicated_lines} lines (${m.duplicated_lines_density}%) ${c.path}`);
      }
    '
fi
echo "Report: $SONAR_URL/dashboard?id=$PROJECT_KEY"
[ "$passed" = true ]
