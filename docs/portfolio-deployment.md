# DuneSub portfolio — review and deployment instructions

## Review branch
`feat/dunesub-portfolio-redis-broadcast` → `main`.

## Local validation
```bash
npm install --no-audit --no-fund
npm test
npm run build
```
`npm run build` is Wrangler dry-run; it does not publish.

## Preview
The Worker serves `public/` through `ASSETS`. Broadcast enqueue uses the isolated PR queue `dunesub-broadcast-pr18-20261210` in the EU jurisdiction. Configure a disposable `BROADCAST_AUTH_TOKEN` as a Preview secret.

**Cloudflare Worker Previews can produce Queue messages but cannot consume them.** Queue-to-sink delivery must be exercised in a separately deployed non-production consumer Worker with its own test sink. Do not configure a consumer in Preview.

The consumer requires `BROADCAST_SINK_TOKEN` (minimum 32 characters) and a `BROADCAST_SINK` service binding. It sends an `Idempotency-Key`, uses a five-second timeout, acknowledges only successful 2xx delivery, and retries on missing credentials, malformed events, timeouts or non-2xx sink responses. The sink must enforce idempotency using event ID.

## Production prerequisites (not performed)
1. Confirm whether the public homepage should be served by this Worker or remain on the canonical Cloudflare proxy → GKE path.
2. Provision a dedicated production Queue and consumer; do not reuse preview/staging queues.
3. Deploy and review the authenticated production sink; configure service binding and `BROADCAST_SINK_TOKEN`.
4. Configure `BROADCAST_AUTH_TOKEN` as a Worker secret. Never store tokens in Git.
5. Verify Cloudflare account/zone scope and GitHub Actions environment permissions independently.
6. Run a reviewed Wrangler dry-run, then an explicitly approved deployment through a protected workflow.
7. Verify homepage, health, enqueue, delivery, duplicate handling, retry/dead-letter behavior and rollback.

## Integrity evidence
Generate a separate SHA-256 attestation from the exact built Worker artifact after the final CI build. The existing checksum manifest covers the Node/GKE release set and must not be silently repurposed.

No production Worker upload, DNS change, GKE mutation, production secret update or deployment is triggered by the validation workflow.
