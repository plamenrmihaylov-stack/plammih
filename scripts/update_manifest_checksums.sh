#!/usr/bin/env bash
set -euo pipefail

MANIFEST="${1:-manifest_checksums.txt}"

# Generate sorted SHA-256 checksums for all tracked files, excluding the manifest itself
tmp_manifest="$(mktemp)"
trap 'rm -f "$tmp_manifest"' EXIT

while IFS= read -r -d '' path; do
  if [[ "$path" == "$MANIFEST" || "$path" == "global_checksums.sha256" ]]; then
    continue
  fi
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -- "$path"
  else
    shasum -a 256 -- "$path"
  fi
done < <(git ls-files -z | LC_ALL=C sort -z) > "$tmp_manifest"

mv -- "$tmp_manifest" "$MANIFEST"
echo "Updated $MANIFEST ($(wc -l < "$MANIFEST") entries)"
