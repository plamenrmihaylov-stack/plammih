# plammih

Ecosystem and cyberspace for forced forks to the cloud.

## Public professional identity website

The intended public request path is:

`Browser -> Cloudflare reverse proxy -> GKE external LoadBalancer Service -> plammih Pods (TCP 3000)`

The Kubernetes Service exposes port 80 and forwards to container port 3000. Cloudflare can proxy to the external IP assigned to that Service; an Ingress controller is not implied by the current manifests. The actual live Cloudflare origin target and TLS settings must be verified in the provider control planes before release.

- `/` serves the professional profile and Schema.org JSON-LD.
- `/robots.txt` publishes crawler directives and the sitemap location.
- `/sitemap.xml` publishes the canonical homepage URL.
- `/healthz` remains the Kubernetes health-check endpoint.

The Cloudflare Worker in `wrangler.toml` is a separate deployment target and is not assumed to serve the canonical website origin. See [the identity implementation notes](docs/identity-implementation.md).

## Application and HTTP headers

The HTTP server is implemented in `server.mjs`. It listens on `0.0.0.0` and uses `PORT` (default `3000`). Application responses set defensive headers including `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, a restrictive `Content-Security-Policy`, and explicit cache controls. The application does not intentionally advertise a server banner; a `Server` header observed at the public edge may be added by Cloudflare or the GKE load-balancing path.

## External webhooks

The Cloudflare Worker accepts HTTPS JSON webhooks at `/api/webhooks/github`, `/api/webhooks/gcp`, and `/api/webhooks/cloudflare`. GitHub requests are verified using `X-Hub-Signature-256` and `GITHUB_WEBHOOK_SECRET` (at least 32 characters); GCP and Cloudflare adapters use provider-specific 64-character hexadecimal bearer tokens (`GCP_WEBHOOK_TOKEN` and `CLOUDFLARE_WEBHOOK_TOKEN`) and an `X-Webhook-Event` header. Payloads are limited to 64 KiB and queued with provider, event, delivery ID, receipt time, and payload metadata.

Webhook ingress is disabled unless `EXTERNAL_WEBHOOKS_ENABLED=true` and the global `DUNESUB_BROADCAST_KILLSWITCH` is explicitly set to `false`. Queue delivery uses the existing `BROADCAST_SINK_URL` and `BROADCAST_SINK_TOKEN`; the sink must be HTTPS, redirects are rejected, and the same kill switch keeps egress closed by default. Configure secrets through the Cloudflare dashboard or `wrangler secret put`; never commit tokens. Provider subscriptions, queue-consumer bindings, and sink credentials must be provisioned separately before live delivery.

## Google Kubernetes Engine targets

The deployment topology has two distinct GKE targets:

| Role | GCP project | GKE location | Cluster |
|---|---|---|---|
| Primary production | `dune-sub-core-prod` | `europe-west3` | `dune-sub-vpc-cluster` |
| Active organizational replica | `driven-crawler-502217f6` | `europe-west1` | `plammih-gke` |

The image is built and published in the organizational project to Artifact Registry at `europe-west1-docker.pkg.dev/driven-crawler-502217f6/dunesub-artifact-repo/plammih`. The production deployment pipeline consumes that image cross-project; the production cluster/node identity must have Artifact Registry read access, and the Cloud Build identity must have least-privilege access to deploy into the production project. These IAM bindings are prerequisites, not assumed facts.

The manifests in `k8s/` define a Deployment and a `type: LoadBalancer` Service. There is no Ingress resource in this repository. The Service external IP is the expected Cloudflare origin endpoint, subject to confirmation against the live Cloudflare DNS record.

## Build and release separation

- `cloudbuild.yml` builds and pushes a uniquely tagged image in the organizational project. It does not deploy.
- `cloudbuild-deploy-production.yml` is the explicit primary-production release pipeline (`dune-sub-core-prod` / `europe-west3` / `dune-sub-vpc-cluster`).
- `cloudbuild-deploy.yml` is the explicit organizational-replica release pipeline (`driven-crawler-502217f6` / `europe-west1` / `plammih-gke`).
- Both deployment pipelines require an explicit reviewed image tag and verify the intended target before applying Kubernetes manifests.
- Pull-request CI runs tests and a Docker build only. It has no deployment credentials and cannot deploy.

Deploy primary production first, verify application health and the Cloudflare origin path, then deploy the same reviewed image tag to the organizational replica. Never point an automatic deployment trigger at an unreviewed branch. See [deployment and origin verification](docs/identity-implementation.md#operational-verification-checklist).

## Validation

Run the application tests with:

```bash
node --test tests/server.test.mjs
```
