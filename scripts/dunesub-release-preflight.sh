#!/usr/bin/env bash
set -Eeuo pipefail

# Read-only release preflight. This script never deploys, applies Kubernetes
# manifests, changes DNS/routes, streams content, or writes to production.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

fail() { printf '[release-preflight] FAIL: %s\n' "$*" >&2; exit 1; }
pass() { printf '[release-preflight] PASS: %s\n' "$*"; }

for cmd in node npm npx bash; do
  command -v "$cmd" >/dev/null 2>&1 || fail "Required command missing: $cmd"
done

[[ -f package.json ]] || fail "package.json is missing"
[[ -f wrangler.toml ]] || fail "wrangler.toml is missing"

node --input-type=commonjs <<'NODE'
const fs = require('node:fs');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const cfg = fs.readFileSync('wrangler.toml', 'utf8');
if (!pkg.scripts?.test) throw new Error('package.json must define scripts.test');
if (!pkg.devDependencies?.wrangler && !pkg.dependencies?.wrangler) {
  throw new Error('Wrangler must be declared in package.json');
}
const name = cfg.match(/^name\s*=\s*"([^"]+)"\s*$/m)?.[1];
const main = cfg.match(/^main\s*=\s*"([^"]+)"\s*$/m)?.[1];
if (!name || !main) throw new Error('wrangler.toml must define name and main');
if (!fs.existsSync(main)) throw new Error(`Worker entrypoint does not exist: ${main}`);
const assets = cfg.match(/^directory\s*=\s*"([^"]+)"\s*$/m)?.[1];
if (assets && !fs.existsSync(assets)) throw new Error(`Assets directory does not exist: ${assets}`);
console.log(`[release-preflight] Worker config valid: ${name} -> ${main}`);
NODE
pass "Repository and Worker configuration validated"

# The repository currently has no package-lock.json; avoid creating or
# committing one as a side effect of this preflight.
npm install --no-package-lock --no-audit --no-fund
pass "Dependencies installed without creating a lockfile"

npm test
pass "Automated tests passed"

npx wrangler deploy --dry-run
pass "Wrangler dry-run passed"

printf '%s\n' '[release-preflight] COMPLETE: no deployment or infrastructure mutation performed.'
