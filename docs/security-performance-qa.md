# DuneSub security and performance QA report

## Review scope
Branch: `feat/dunesub-portfolio-redis-broadcast`; production deployment excluded.

## Controls implemented
- Static portfolio served from Worker Assets, with a separate health endpoint and defensive response headers.
- Broadcast requires a bearer token, JSON content type, allow-listed event type, bounded streaming request body (16 KiB) and bounded message length.
- Queue enqueue failure fails closed with HTTP 503.
- Queue consumer requires a separate sink credential, sends an idempotency key, uses a five-second timeout, acknowledges only successful delivery and retries invalid, rejected or unavailable deliveries.
- Tests cover request authorization, payload validation, enqueue failure, sink authentication, idempotency, acknowledgement and retry behavior.
- CI runs Node tests and Wrangler dry-run only; no production deploy step.
- Redis content is a methodology portfolio, not a claim of a live Redis deployment or measured benchmark.

## Validation requirements
- Automated Node tests and Wrangler dry-run must pass on the latest PR head.
- Cloudflare Preview validates homepage and enqueue behavior against a dedicated PR-only EU queue.
- Cloudflare Worker Preview cannot consume Queue messages. Live delivery validation requires a separately deployed non-production queue consumer and sink.
- Accessibility, Lighthouse, real device/browser matrix and production load testing remain separate evidence items.

## Release blockers
- Configure preview-only broadcast auth secret; configure consumer sink secret through Cloudflare secret bindings.
- Verify the PR-only queue consumer and sink delivery before claiming end-to-end broadcast readiness.
- Production queue, consumer, sink binding and production secret values are not provisioned.
- No Redis instance, Redis benchmark, production load test or end-to-end encryption proof is included.
- Confirm whether the Worker or the existing Cloudflare proxy → GKE path owns the canonical homepage before changing routes.
- Review dependency audit output and findings separately.

## Decision
**Review-only. Not approved for production deployment.** Require passing latest CI, browser/accessibility checks, non-production queue-to-sink delivery evidence, approved production dependencies, confirmed routing topology and fresh release gates.
