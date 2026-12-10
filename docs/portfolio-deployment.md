# DuneSub portfolio — review and validation

## Review branch

\`feat/dunesub-portfolio-redis-broadcast\` → \`main\`.

This branch is a review artefact. Keep it as a draft until the content, tests, and CI evidence have been reviewed.

## Local validation

Run the following commands from the repository root:

\`\`\`bash
npm install --no-audit --no-fund
npm test
npm run build
\`\`\`

The test suite imports the configured Worker entry point at \`src/index.mjs\`. The build command runs Wrangler with \`--dry-run\`; it does not publish a Worker.

## Portfolio Worker scope

The Worker serves the static portfolio from \`public/\` through the \`ASSETS\` binding.

- \`GET /\` serves the portfolio homepage.
- \`GET /healthz\` returns a minimal health response.
- \`HEAD\` is supported for read-only resources.
- Other HTTP methods are rejected.
- The former \`/api/broadcast\` endpoint is closed with HTTP 404.
- No Queue producer or consumer, broadcast credential, service binding, or write API is configured.

## Production isolation

This PR does not change the canonical production request path, Cloudflare routes or DNS, production Worker settings, production secrets, Google Cloud Build triggers, GKE resources, Kubernetes manifests, or production application source.

The existing Cloudflare proxy → GKE path remains outside this portfolio review. The portfolio validation workflow has read-only repository permissions and runs tests plus a Wrangler dry-run only. It has no publishing or deployment step.

## Integrity evidence

The existing \`manifest_checksums.txt\` remains the baseline for the Node/GKE release files. The checksum verifier must pass without rewriting production-file digests as part of this portfolio work. Portfolio-only files are reviewed through their PR diff and CI tests; they are not silently added to the production release manifest.

**Decision:** review-only. No preview publication, production Worker upload, DNS change, GKE mutation, production secret update, Cloud Build release, or deployment is authorized by this document.
