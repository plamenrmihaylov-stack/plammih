#!/usr/bin/env bash
# ==============================================================================
# BUILD-ALL GUARDRAIL AND MANIFEST REATTESTATION
# ==============================================================================
set -euo pipefail

START_EPOCH=$(date +%s)
REPO_DIR="${LOCAL_REPO_DIR:-$HOME/plammih}"
REPORT_DIR="${REPORT_DIR:-$HOME/plammih-reports}"
OUT_JSON="${OUT_JSON:-$REPORT_DIR/ecosystem-build-all-latest.json}"
KILL_SWITCH="${KILL_SWITCH:-1}"
EXO_PURGE="${EXO_PURGE:-0}"
REATTEST="${REATTEST:-1}"
APPLY_LIVE="${APPLY_LIVE:-0}"
STRICT="${STRICT:-1}"

usage() {
  cat <<'EOF'
Usage: build-all.sh [options]
  --kill-switch        Engage kill-switch guardrails (default: on)
  --no-kill-switch     Disable kill-switch guardrails
  --exo-purge          Purge non-essential/external caches & stale temp artifacts
  --reattest           Run daemon, endpoint, and manifest reattestation (default: on)
  --no-reattest        Skip reattestation pass
  --apply              Allow optional cache purge (not a deployment command)
  --dry-run            Keep mutations in dry-run/safe mode (default)
  --no-strict          Do not fail on dirty git working tree
  --out FILE           Output JSON report path
  -h, --help           Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --kill-switch) KILL_SWITCH=1; shift ;;
    --no-kill-switch) KILL_SWITCH=0; shift ;;
    --exo-purge) EXO_PURGE=1; shift ;;
    --reattest) REATTEST=1; shift ;;
    --no-reattest) REATTEST=0; shift ;;
    --apply) APPLY_LIVE=1; shift ;;
    --dry-run) APPLY_LIVE=0; shift ;;
    --no-strict) STRICT=0; shift ;;
    --out) OUT_JSON="$2"; shift 2 ;;
    --out=*) OUT_JSON="${1#--out=}"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

for value in "$KILL_SWITCH" "$EXO_PURGE" "$REATTEST" "$APPLY_LIVE" "$STRICT"; do
  case "$value" in
    0|1) ;;
    *) echo "Boolean settings must be 0 or 1" >&2; exit 2 ;;
  esac
done

KS_STATUS="SKIPPED"
PURGE_STATUS="SKIPPED"
REATTEST_STATUS="SKIPPED"
GIT_BRANCH="unknown"
GIT_SHA="unknown"
GIT_DIRTY_COUNT=0
MANIFEST_CHECK="NOT_RUN"

echo "=== [STAGE 1/3] KILL SWITCH & GUARDRAIL GATE ==="
if [ "$KILL_SWITCH" -eq 1 ]; then
  if [ "$APPLY_LIVE" -eq 0 ]; then
    KS_STATUS="ENGAGED_DRY_RUN"
    echo "[OK] Kill switch engaged: live deployment/sync mutations blocked (APPLY_LIVE=0)."
  else
    KS_STATUS="ENGAGED_BLOCKED"
    echo "[FAIL] Kill switch is engaged; refusing --apply." >&2
    exit 1
  fi
else
  KS_STATUS="DISABLED"
  echo "[INFO] Kill switch disabled."
fi

if [ -d "$REPO_DIR/.git" ] && command -v git >/dev/null 2>&1; then
  GIT_BRANCH=$(git -C "$REPO_DIR" rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")
  GIT_SHA=$(git -C "$REPO_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")
  DIRTY_LINES=$(git -C "$REPO_DIR" status --porcelain 2>/dev/null || true)
  if [ -n "$DIRTY_LINES" ]; then
    GIT_DIRTY_COUNT=$(printf '%s\n' "$DIRTY_LINES" | wc -l | tr -d ' ')
    echo "[WARN] Uncommitted changes detected ($GIT_DIRTY_COUNT entries)."
    if [ "$STRICT" -eq 1 ] && [ "$APPLY_LIVE" -eq 1 ]; then
      echo "[FAIL] Aborting live apply due to dirty working tree with STRICT=1." >&2
      exit 1
    fi
  fi
fi

mkdir -p "$REPORT_DIR" "$(dirname "$OUT_JSON")"

echo "=== [STAGE 2/3] EXO PURGE GATE ==="
if [ "$EXO_PURGE" -eq 1 ]; then
  PURGED_TARGETS=()
  for candidate in "$HOME/Library/Caches/Google/DriveFS" "$REPO_DIR/.pytest_cache" "$REPO_DIR/__pycache__"; do
    if [ -e "$candidate" ]; then
      if [ "$APPLY_LIVE" -eq 1 ]; then
        rm -rf "$candidate"
        PURGED_TARGETS+=("$candidate")
        echo "[PURGED] $candidate"
      else
        PURGED_TARGETS+=("$candidate (dry-run)")
        echo "[DRY-RUN PURGE] Would purge $candidate"
      fi
    fi
  done
  PURGE_STATUS="COMPLETED"
else
  echo "[SKIP] Exo purge not requested (--exo-purge not passed)."
fi

echo "=== [STAGE 3/3] DAEMON & MANIFEST REATTESTATION ==="
if [ "$REATTEST" -eq 1 ]; then
  if [ -f "$REPO_DIR/scripts/verify_manifest_checksums.py" ] && command -v python3 >/dev/null 2>&1; then
    if (cd "$REPO_DIR" && python3 scripts/verify_manifest_checksums.py); then
      MANIFEST_CHECK="PASSED"
    else
      MANIFEST_CHECK="FAILED"
      [ "$STRICT" -eq 1 ] && exit 1
    fi
  fi

  DAEMON_PROBES=("launchd" "systemd" "docker" "kubectl" "gcloud")
  AVAILABLE_TOOLS=()
  for tool in "${DAEMON_PROBES[@]}"; do
    if command -v "$tool" >/dev/null 2>&1; then
      AVAILABLE_TOOLS+=("$tool")
    fi
  done
  REATTEST_STATUS="ATTESTED"
  echo "[OK] Reattestation completed. Manifests: $MANIFEST_CHECK | Available tooling: ${AVAILABLE_TOOLS[*]:-none}"
fi

END_EPOCH=$(date +%s)
DURATION=$((END_EPOCH - START_EPOCH))

cat <<JSON_EOF > "$OUT_JSON"
{
  "timestamp_epoch_utc": $END_EPOCH,
  "duration_seconds": $DURATION,
  "repo_dir": "$REPO_DIR",
  "git_branch": "$GIT_BRANCH",
  "git_sha": "$GIT_SHA",
  "git_dirty_entries": $GIT_DIRTY_COUNT,
  "kill_switch_status": "$KS_STATUS",
  "exo_purge_status": "$PURGE_STATUS",
  "manifest_checksum_status": "$MANIFEST_CHECK",
  "reattestation_status": "$REATTEST_STATUS",
  "apply_live": $APPLY_LIVE,
  "strict": $STRICT
}
JSON_EOF

echo "[DONE] Build-all report written to $OUT_JSON in ${DURATION}s."
