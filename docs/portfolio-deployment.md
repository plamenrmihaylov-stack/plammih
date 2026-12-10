# DuneSub portfolio — review and deployment instructions

## Review branch

`feat/dunesub-portfolio-redis-broadcast` → `main`

The branch updates the Worker entry point and Wrangler configuration, refreshes the professional homepage, and adds a queue-backed broadcast adapter. The Node/GKE server path and Kubernetes health endpoint remain separate.

## Local validation

```bash
node --version
npm install --no-audit --no-fund
npm test
npm run build
```

`npm run build` is configured as a Wrangler dry-run. It does not publish the Worker.

## Preview

The Worker serves `public/` through the `ASSETS` binding. The preview broadcast producer targets the isolated preview queue. Configure a disposable `BROADCAST_AUTH_TOKEN` as a Worker Preview secret before testing.

The queue consumer expects a `BROADCAST_SINK` service binding. Without it, messages are retried. Do not enable a production consumer until sink authentication, idempotency and dead-letter handling are reviewed.

## Production prerequisites (not performed)

1. Confirm the Worker should serve the public homepage; known canonical topology is Cloudflare proxy → GKE application.
2. Provision and approve a dedicated production Queue; configure producer and consumer.
3. Configure `BROADCAST_AUTH_TOKEN` and authenticated `BROADCAST_SINK` through secret/service-binding controls.
4. Verify Cloudflare account/zone scope and GitHub Actions environment permissions independently.
5. Run reviewed Wrangler dry-run, then an explicitly approved deployment in a separate protected workflow.
6. Verify homepage, `/healthz`, enqueue, sink delivery, retries and rollback behavior.

## Integrity evidence

GitHub Actions records the exact branch commit SHA. The existing SHA-256 manifest covers the Node/GKE release set, not this Worker portfolio artifact; do not silently repurpose it or treat Git object IDs as artifact digests. Add a separate build artifact attestation after CI produces the exact bundle.

No production Worker upload, DNS change, GKE mutation, secret update or deployment is triggered by the validation workflow.
