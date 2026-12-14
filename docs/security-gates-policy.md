# DuneSub Security and Release Gates

**Status:** Proposed control baseline — pending independent review and platform enforcement  
**Scope:** `plamenrmihaylov-stack/plammih`, DuneSub Cloudflare Workers, and release/deployment workflows  
**Effective state:** This document does not itself configure GitHub rulesets, Cloudflare account settings, IAM, or production infrastructure.

## 1. Fail-closed release principle

A change is not production-ready merely because it builds. Production promotion is blocked until every applicable gate below has passed against the exact immutable commit and artifact digest.

- No direct commits to `main` for application, infrastructure, security-policy, or deployment changes.
- No production deploy from a branch, mutable tag, unreviewed workflow, or manually uploaded Worker bundle.
- No force-push or branch deletion on protected release branches.
- A failed, missing, skipped, stale, or unverifiable gate is a **NO-GO**.
- A preview or review deployment must use isolated resources and must not mutate production routes, DNS, secrets, queues, databases, or bindings.
- Preserve existing SEO Workers and routes unless a separately reviewed change explicitly alters them.

## 2. GitHub repository gates

Apply these controls to `main` through a repository ruleset or equivalent branch protection:

1. Require pull requests; prohibit direct pushes.
2. Require **two independent approvals** before merge (four-eyes review). The author cannot approve their own pull request.
3. Dismiss stale approvals when new commits are pushed.
4. Require approval from designated code owners for security, workflow, infrastructure, deployment, and policy paths. Add real, verified GitHub usernames or teams to `CODEOWNERS` before enabling this requirement; do not invent owners.
5. Require all applicable CI checks to pass on the latest commit. At minimum, include the repository's existing PR validation, Worker tests/build, and fail-closed release preflight where their path filters apply.
6. Require all review conversations to be resolved.
7. Block force pushes and deletion; restrict bypass to a documented emergency role with an auditable reason.
8. Do not grant routine bypass to administrators or bots. Any emergency bypass requires a recorded incident/change ticket and retrospective independent review.
9. Require the branch to be up to date with its base before merge.
10. Verify the effective ruleset through an administrator-capable session after configuration; a successful API write alone is not proof of enforcement.

**Activation condition:** Do not enable a two-approval rule until at least two eligible, independent reviewers and the required code-owner identities are provisioned. If they are unavailable, keep production promotion blocked rather than weakening the rule.

## 3. CI and artifact integrity gates

- Run tests and build validation on the proposed merge commit.
- Pin production deployment inputs to a full commit SHA and immutable image digest; do not use `latest` or an unverified mutable tag.
- Verify that the exact image digest was produced by the trusted build for the reviewed source commit.
- Keep build and deploy identity separate; use short-lived workload identity federation where supported and grant only the required repository, project, and deployment permissions.
- Never expose tokens, private keys, service-account keys, or secret values in logs, artifacts, PR comments, or chat.
- Use read-only permissions by default in GitHub Actions. Grant write or deployment permissions only to the specific job that requires them and only on trusted refs.
- Require shell syntax checks, application tests, manifest/checksum validation, and deployment preflight before promotion.
- Record commit SHA, image digest, environment, approval identities, workflow run, rollout result, health result, and rollback evidence.

## 4. Cloudflare account and Worker gates

Before any production Worker or account mutation:

- Confirm the connected Cloudflare identity is the intended account owner/admin and that the target zone belongs to that account.
- Enforce multi-factor authentication for all members; review membership and remove stale or unnecessary access.
- Use scoped API tokens, not Global API Keys. Separate read-only audit access from deployment access.
- Enable query-string redaction for Workers whose logs are enabled, and review application logs for secrets or personal data in URLs, headers, and payloads.
- Do not read, print, export, or commit secret values. Audit only secret binding names and access paths.
- Require review of Worker routes, domains, bindings, queues, KV/D1/R2 resources, observability settings, and deployment source before a production change.
- Keep preview resources isolated from production. Never use a preview deployment as proof that production has been changed or verified.
- Verify the deployed version, route mapping, health behavior, and relevant observability after any approved deployment.

## 5. Production release gates

A production release is **GO** only when all are true:

- Two independent approvals are recorded.
- Required CI checks pass on the exact merge commit.
- Source and artifact provenance are verified; deployment uses the expected immutable digest.
- Security, configuration, and dependency checks have no unresolved release-blocking findings.
- Production and replica targets are explicitly identified and reconciled to the approved inventory.
- Pre-deployment health and configuration checks pass.
- Rollout completes within the defined timeout.
- Post-deployment health returns the expected status, commit identity, and image digest.
- Rollback procedure and evidence capture are available.
- A separate operator records the final release decision.

Any mismatch in project identity, region, cluster, namespace, Worker, route, commit, image digest, health endpoint, or owner is a **NO-GO** until reconciled.

## 6. Broadcast ingress and egress cryptographic policy

When the optional broadcast plane is enabled, `src/broadcast-policy.mjs` is the executable policy AST for both ingress and egress. The Worker fails closed unless the request is HTTPS `POST /api/broadcast` with JSON, no query string, the configured bearer credential, and a valid signed envelope. The AST binds the issuer, audience, sender signing-key ID, sink encryption-key ID, algorithm, timestamp window, expiry, envelope shape, and encoded field sizes.

The envelope protocol is:

- Encrypt the message with a fresh 256-bit AES-GCM key and 12-byte IV.
- Wrap that content key for the sink with RSA-OAEP using SHA-256 and the default empty OAEP label. Set `algorithm` to `RSA-OAEP-256+A256GCM`.
- Use the UTF-8 bytes of the following JSON, with keys in this order, as AES-GCM additional authenticated data: `version`, `policyId`, `issuer`, `audience`, `signingKeyId`, `encryptionKeyId`, `algorithm`, `issuedAt`, `expiresAt`, `nonce`.
- Sign the UTF-8 bytes of `JSON.stringify` over the envelope fields in this order, excluding `signature`: `version`, `policyId`, `issuer`, `audience`, `signingKeyId`, `encryptionKeyId`, `algorithm`, `issuedAt`, `expiresAt`, `nonce`, `encryptedKey`, `iv`, `ciphertext`. Encode binary values as unpadded base64url. The signature algorithm is Ed25519.
- Use a 16-byte nonce, current Unix `issuedAt` (±30 seconds), and `expiresAt` no more than 300 seconds after issuance. The sink must verify the Ed25519 signature, decrypt the wrapped key and AES-GCM ciphertext using the same additional authenticated data, and deduplicate the nonce. The queue is at-least-once; the Worker does not persist nonce history.

The Worker verifies the signature on ingress and again before egress, then forwards the signed ciphertext without decrypting or changing its fields. Egress is permitted only to the configured HTTPS URL whose origin exactly matches `BROADCAST_SINK_ORIGIN`; userinfo, query strings, fragments, and redirects are denied. The bearer token to the sink is a separate transport credential, not a substitute for envelope verification.

Required runtime settings are `BROADCAST_INGRESS_ISSUER`, `BROADCAST_INGRESS_KEY_ID`, `BROADCAST_INGRESS_PUBLIC_KEY` (base64url DER/SPKI Ed25519 public key), `BROADCAST_SINK_KEY_ID`, `BROADCAST_SINK_URL`, `BROADCAST_SINK_ORIGIN`, and `BROADCAST_SINK_TOKEN`, in addition to the existing broadcast enablement, bearer-token, and queue settings. The private signing key belongs only to the sender; the sink's RSA private key belongs only to the sink. Do not place either private key in Worker bindings. Key rotation must update the configured IDs and corresponding public key in a reviewed change.

This code change does not enable broadcast, provision keys, configure the sink, or deploy a Worker. `BROADCAST_ENABLED` and the existing global kill switch remain authoritative; incomplete configuration remains fail-closed. The Wrangler configuration currently has no queue-consumer binding, so no egress runs until that separately reviewed runtime configuration is provisioned. The Worker authenticates the signed ciphertext but cannot independently prove that an external sender encrypted its contents correctly. Confidentiality depends on the sender following this protocol and the sink verifying the signature and successfully decrypting the envelope; it does not prove that the configured sink is operational or trustworthy.

## 7. Intellectual property and ownership controls

Technical repository administration is not proof of legal intellectual-property ownership.

- Maintain an asset register for source code, documentation, designs, domains, trademarks, datasets, and deployment artifacts.
- Record each contributor, employer/contractor relationship, creation date, applicable agreement, assignment or licence, and evidence location.
- Obtain valid written assignments or licences from every relevant contributor before representing an asset as owned by a company or principal.
- Preserve third-party and open-source licence obligations; do not claim exclusive ownership of third-party material.
- Limit repository administration and release authority to named, authorized principals; review access periodically.
- Resolve missing or conflicting chain-of-title evidence with legal review before commercial licensing, transfer, or exclusivity claims.

## 8. Evidence and exceptions

For each release, retain:

- PR URL and two approval identities;
- ruleset/branch-protection verification;
- CI workflow run URLs and commit SHA;
- artifact digest and provenance;
- security scan results;
- deployment and health-check output;
- rollback readiness and final GO/NO-GO decision.

Exceptions must be time-bound, scoped to one change, approved by two independent principals, recorded with a reason and compensating controls, and reviewed after execution. No exception may authorize disclosure of secrets or bypass legal ownership requirements.

## 9. Current enforcement gaps to close

The prior read-only audit observed unprotected branches and no repository rulesets in `plammih`; it also observed Cloudflare two-factor enforcement disabled and Worker query-string redaction disabled on the audited Workers. These are findings from that audit, not a claim about their current state.

The connected GitHub session can write to `plammih`, but the `emptyncrypt-hue/Ecosystem` repository is read-only in this session. The connected Cloudflare identity must be confirmed as the intended owner before account-level or production changes. Until those access and identity gates are resolved and effective controls are verified, production promotion remains **NO-GO**.
