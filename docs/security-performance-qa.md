# DuneSub security and performance QA report

## Review scope

Branch: `feat/dunesub-portfolio-redis-broadcast`  
Base: `main`  
Production deployment: excluded.

## Implemented controls

- Worker routes `/healthz`, `/` and `/api/broadcast` separately.
- Static homepage uses the Cloudflare Assets binding.
- Defensive headers; no-store API and health responses.
- Broadcast requires a configured bearer secret, allow-listed event types and a 16 KiB request-body limit.
- Broadcast returns 503 when its queue binding is absent.
- Queue consumer retries failed sink deliveries and acknowledges successful deliveries.
- CI tests Worker/broadcast behavior and runs a Wrangler dry-run; no deployment credentials or deploy step.
- Redis portfolio content describes methods without claiming Redis is installed or benchmarked.

## Required CI / Preview checks

1. `npm test`: Worker and broadcast integration tests.
2. `npm run build`: Wrangler dry-run bundle.
3. Inspect homepage at the Cloudflare Preview URL.
4. Test broadcast using an isolated preview queue and disposable secret.
5. Run HTML/accessibility checks and Lighthouse against Preview.
6. Verify consumer retry/ack behavior against a test sink.

## Release blockers

- Production Queue resource and `BROADCAST_QUEUE` binding are intentionally not declared.
- Configure `BROADCAST_AUTH_TOKEN` as a Worker secret; never commit it.
- Configure an authenticated `BROADCAST_SINK` service binding before enabling the queue consumer.
- No Redis instance, Redis client, Redis benchmark, production load test or end-to-end encryption proof is included.
- Cloudflare Worker Preview and GKE canonical-site serving are separate deployment targets; confirm routing before changing production.
- Run dependency audit and review findings separately.

## Decision

**Review-only. Not approved for production deployment.** Require passing CI, preview verification, approved queue/sink dependencies, confirmed deployment topology and fresh GKE/Cloudflare release gates.
