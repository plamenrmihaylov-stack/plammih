# Dune Sub Security Audit — 2026-12-09

## Scope and method

Read-only review of the public GitHub repository `plamenrmihaylov-stack/plammih`, GitHub branch metadata, open pull requests, recent Actions runs, the Cloudflare zone `dunesub.de`, and Worker metadata/settings. The dedicated review branch was created from the observed `main` commit. No production files, Worker settings, secrets, DNS records, GKE resources, or Cloud Build resources were changed.

## Verified baseline

- Repository default branch: `main`.
- Audited base commit: `78e5e1339f33187af14f27c31162d17232cec853`.
- Review branch: `security/audit-2026-12-08`.
- Repository visibility: public.
- 16 branches were returned by the GitHub branches endpoint; branch metadata reported `protected: false` for each.
- GitHub repository rulesets endpoint returned an empty list.
- Branch-protection detail endpoint returned HTTP 403 (integration permission limitation); branch metadata itself reported main as unprotected.
- One open PR was found: #4, “Harmonize Artifact Registry and harden response headers”, opened 2026-10-17. Its description explicitly says the observed live service port, health path, and server banner differ from the current repository configuration and asks for deployed image digest/rollout validation before merge/deploy.
- The 20 most recent Actions runs returned were dated 2026-11-24 or earlier. Main's latest observed validation runs on 2026-11-24 completed successfully, including Node server, identity site, Cloudflare Worker, and checksum-ledger validation. This is historical CI evidence, not a current run on the review branch.
- Cloudflare zone `dunesub.de` is active.
- Three Workers were found: `dunesub-seo-agent`, `dunesub-seo-injector`, and `plammih`.
- All three Worker settings showed `observability.redact_query_string: false`; logs are enabled and persisted. The SEO agent and plammih also have persisted traces enabled.
- Cloudflare account settings reported `enforce_twofactor: false`.
- The SEO agent has a secret binding named `API_TOKEN`; this audit did not read or expose secret values.

## Findings and remediation priorities

### Critical — GitHub branch governance

All returned branches report unprotected, and the repository rulesets endpoint is empty. The repository is public. This leaves no visible repository ruleset enforcement for required reviews/status checks on main.

**Remediation:** Configure a main-branch ruleset requiring pull requests, required CI checks, restricted force-push/deletion, and at least one independent approval (or the organization's agreed two-person approval policy). Verify the effective rules with an administrator-capable GitHub session.

### High — Cloudflare observability redaction

Query-string redaction is explicitly disabled on all three Workers while logs are enabled and persisted. Query strings can contain credentials, reset tokens, session identifiers, personal data, or sensitive search terms.

**Remediation:** Enable query-string redaction before further production rollout. Review application logging to ensure secrets and personal data are not logged in request URLs, headers, or payloads. Assess existing retained logs under the applicable retention/deletion policy.

### High — Cloudflare account MFA enforcement

The account setting reports two-factor enforcement disabled.

**Remediation:** Enforce MFA for all account members and review member access. Confirm recovery methods and least-privilege API token scopes.

### High — Existing production discrepancy remains unresolved

Open PR #4 documents a mismatch between the live service and repository assumptions (port, health path, server banner), and requests image digest and rollout verification before deployment.

**Remediation:** Reconcile the actual deployed image digest, service port, health endpoint, ingress/origin path, and response headers before merging or releasing the PR.

### High — Build/deploy image tag contract

`cloudbuild.yml` publishes an image tagged with Cloud Build `$SHORT_SHA`. The two deployment configs accept `_IMAGE_TAG` described as a reviewed commit SHA. The build/deploy tag contract must be made explicit and tested so deployment does not request an image tag that the build never published.

**Remediation:** Standardize on one immutable tag (prefer full commit SHA) for build, publish, and deploy; verify the exact artifact exists by digest before deployment.

### Medium — Runtime validation drift

The Node server validation workflow uses Node 22, while the identity validation workflow and Dockerfile use Node 24.

**Remediation:** Align CI test matrix and production runtime policy. Run tests on the actual production Node major and document supported versions.

### Medium — Mutable Kubernetes manifest tag

`k8s/deployment.yml` contains an image reference ending in `:latest`. The Cloud Build deployment pipeline overrides the image, but direct manifest use can still resolve a mutable tag.

**Remediation:** Remove mutable tags from release manifests or require a mandatory immutable image override; deploy by digest where supported.

### Medium — Deployment pipeline post-release verification

The checked-in Cloud Build deployment configurations verify target cluster identity and artifact presence, but do not visibly implement a complete post-deployment rollout/health gate with expected commit and image digest.

**Remediation:** Add rollout status, service health, expected commit, and deployed image digest verification; define automatic rollback behavior and evidence retention.

## Go-live decision

**NO-GO pending remediation and fresh verification.** The current evidence is insufficient to approve a production release. The user requested go-live, but the audit identified unresolved high-priority controls and an existing documented production/configuration discrepancy. No production deployment was initiated.

## Verification gaps

- Google Cloud Build, Artifact Registry, GKE cluster state, IAM bindings, workload identity, and deployed image digests were not accessible through the connected integrations in this session.
- The GitHub branch-protection detail endpoint was denied to the integration (HTTP 403); an administrator-capable session is required for full effective-policy verification.
- The public health endpoint could not be fetched through the available web retrieval interface; this does not establish that the endpoint itself is down.
- No live vulnerability scanner, dependency audit, container scan, DAST, or secret-value inspection was run.

## Next release gates

1. Enforce GitHub main branch protection and independent review.
2. Enable Cloudflare MFA enforcement and query-string redaction.
3. Reconcile PR #4's documented production discrepancy.
4. Standardize immutable image tagging and verify artifact digest.
5. Align Node.js validation/runtime versions.
6. Add deployment rollout and health verification.
7. Obtain read-only GCP access to verify IAM, Cloud Build, Artifact Registry, GKE production and replica state.
8. Run fresh CI and security scans against the exact release commit.
9. Only then authorize and execute production and replica deployment with rollback evidence.
