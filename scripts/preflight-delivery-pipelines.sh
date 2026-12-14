#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PIPELINE_DIR="delivery-pipelines"
PROJECT_ID=""
REGION=""

fail() {
  printf '[pipeline-preflight] FAIL: %s\n' "$*" >&2
  exit 1
}

for arg in "$@"; do
  case "$arg" in
    --dry-run) ;;
    --project=*) PROJECT_ID="${arg#*=}" ;;
    --region=*) REGION="${arg#*=}" ;;
    *) fail "Unsupported argument: $arg" ;;
  esac
done

for cmd in node python3 find sort; do
  command -v "$cmd" >/dev/null 2>&1 || fail "Required command missing: $cmd"
done

read -r EXPECTED_PROJECT_ID EXPECTED_REGION DEPLOYMENT_ALLOWED < <(
  node --input-type=module <<'NODE'
import fs from "node:fs";

const inventory = JSON.parse(fs.readFileSync("infra/gcp/project-inventory.json", "utf8"));
const build = inventory.projects.find(
  (project) => project.role === "shared-build-and-organizational-replica"
);
if (!build?.projectId || !build?.region || typeof build.deploymentAllowed !== "boolean") {
  throw new Error("Build enclave is incomplete in the GCP project inventory.");
}
console.log(`${build.projectId} ${build.region} ${build.deploymentAllowed}`);
NODE
)

PROJECT_ID="${PROJECT_ID:-$EXPECTED_PROJECT_ID}"
REGION="${REGION:-$EXPECTED_REGION}"
[[ "$PROJECT_ID" == "$EXPECTED_PROJECT_ID" ]] || fail "Project must match the inventory: $EXPECTED_PROJECT_ID"
[[ "$REGION" == "$EXPECTED_REGION" ]] || fail "Region must match the inventory: $EXPECTED_REGION"

python3 scripts/verify_manifest_checksums.py

printf '[DRY-RUN] project=%s region=%s stage=alpha dir=%s deploymentAllowed=%s\n' \
  "$PROJECT_ID" "$REGION" "$PIPELINE_DIR" "$DEPLOYMENT_ALLOWED"

if [[ ! -d "$PIPELINE_DIR" ]]; then
  printf '[DRY-RUN] No %s directory; nothing to submit.\n' "$PIPELINE_DIR"
  exit 0
fi

mapfile -t configs < <(
  find "$PIPELINE_DIR" -maxdepth 1 -type f \( -name '*.yaml' -o -name '*.yml' \) -print | sort
)

if [[ ${#configs[@]} -eq 0 ]]; then
  printf '[DRY-RUN] No top-level YAML pipeline configs; nothing to submit.\n'
  exit 0
fi

printf '[DRY-RUN] Pipeline configs that would be considered:\n'
printf '  %s\n' "${configs[@]}"
printf '[DRY-RUN] This preflight never invokes gcloud or submits builds.\n'
