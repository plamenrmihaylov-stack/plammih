# Security baseline and release-integrity policy

## Scope

This policy governs repository-controlled source, CI/CD configuration, deployment manifests, and release evidence. It does not authorize changes to live Cloudflare, Google Cloud, Kubernetes, DNS, certificates, credentials, or host filesystems.

## Required invariants

- Changes are proposed through pull requests; the default branch is not a deployment scratchpad.
- A release candidate is identified by an immutable Git commit and, for container releases, an immutable image digest.
- The SHA-256 manifest is the source of truth for the files it explicitly lists. New security-sensitive files must be added after review.
- Missing files, malformed entries, duplicate paths, path traversal, or digest mismatches fail verification.
- Failed or unavailable checks block promotion. No fail-open fallback is permitted.
- Secrets are never committed. Rotate credentials only through the owning provider's approved secret-management process.
- Automated cleanup is dry-run by default, narrowly scoped, auditable, and must not delete production data, credentials, DNS, certificates, or infrastructure.
- No automation may grant itself root/admin privileges, disable audit logging, bypass approvals, or mutate production as a side effect of verification.

## Pull-request and branch controls

Configure GitHub rules for `main` to require pull requests, at least one approving review where feasible, dismissal of stale approvals, conversation resolution, and successful required status checks. Block force pushes and branch deletion. Do not enable bypass actors for routine automation. If repository settings cannot be verified or enforced, record that as an open control gap; do not claim the branch is protected.

## Release gate

1. Verify the commit and review the complete diff.
2. Run the checksum verifier and all repository CI checks.
3. Verify immutable image digest, deployment target, and rollback reference.
4. Confirm the target environment and change approval independently.
5. Promote only after all checks pass; retain evidence with commit SHA, image digest, workflow run, and approver.

## Incident handling

Treat alerts as unconfirmed until supported by logs or provider evidence. Preserve evidence before containment. Do not block arbitrary IPs, purge resources, rotate unrelated secrets, or infer an attacker from failed requests alone.

## Current known gap

At the baseline audit on 2026-12-14, the `main` branch protection API reported `protected=false`. Repository rules must be configured by a repository administrator and then re-read to verify. This document and its CI checks do not themselves enable GitHub branch protection.
