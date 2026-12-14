# GCP release enclaves and organization gates

## Release boundary

This repository uses `infra/gcp/project-inventory.json` as the sole source of truth. The two projects are separate security enclaves; a similar project ID is never an alias and a GKE cluster is never inferred to span projects.

| Enclave | Exact project | Region | Permitted purpose |
|---|---|---|---|
| Build | `driven-crawler-502217f6` | `europe-west1` | GitHub OIDC, Cloud Build, immutable Artifact Registry image |
| Production | `dune-sub-core-prod` | `europe-west3` | Protected GKE release to `dune-sub-vpc-cluster` |
| Unverified candidate | `driven-crawler-502217-f6` | Unknown | Deny all deployment and IAM trust until separately verified |
| Unverified candidate | `driven-crawler-502217-f-6` | Unknown | Deny all deployment and IAM trust; exact project and owner unverified |

The build and production identities must be different service accounts, with separate Workload Identity Federation providers or separately scoped provider bindings. Do not create or upload service-account keys. The production identity receives only the permissions needed to obtain credentials for the named production cluster and update the named deployment; it must not build or publish images. The build identity must not have production GKE deployment permissions. Grant Artifact Registry Reader to the production image-pull identity only, at repository scope where supported.

## Workflow enforcement

The GCP workflow now:

- Publishes only from `refs/heads/main`; pull requests run validation only and manual dispatch from any other ref cannot build or release.
- Checks the build project ID, region and full Artifact Registry image path against the inventory.
- Requires distinct build and production service-account identities.
- Requires the production job to use the GitHub `production` environment and a manual dispatch with `release_production=true`.
- Runs `scripts/assert-gcp-release-eligibility.mjs` before production authentication or cluster access. It requires a verified numeric organization ID, project numbers, matching organization ancestry, administrator evidence references and timestamps, explicit `deploymentAllowed: true`, and exact production target variables.
- Deploys an immutable image digest, verifies rollout and health, and attempts rollback on failure.

The current inventory intentionally lacks organization/project verification evidence and keeps `deploymentAllowed: false`. Therefore the production gate is expected to fail closed. Do not fabricate evidence or flip the flag to make the workflow pass.

## GitHub organization and environment controls (administrator action)

Configure these in GitHub repository settings; a workflow reference to an environment does not create its protection rules.

1. Create/protect environment `production`.
2. Require at least two independent reviewers where the plan and repository settings support it; prevent self-review; restrict deployment branches to `main` only. If only one eligible reviewer is available, retain the release block rather than weakening approval.
3. Do not store long-lived GCP keys or credentials in GitHub secrets. Use repository/environment variables only for non-secret resource names and fully qualified WIF/service-account identifiers.
4. Require pull requests for `main`, dismiss stale approvals, require CODEOWNERS review for `.github/workflows/**`, `infra/gcp/**`, and `scripts/**`, require the relevant validation checks, and block force pushes/deletion.
5. Apply an organization ruleset or branch protection rule with an explicit administrator-owned bypass policy. Keep workflow and infrastructure policy changes under four-eyes review.
6. Treat a missing environment, missing reviewer gate, unprotected main branch, missing required checks, or an unknown bypass principal as a release-blocking condition.

The connected GitHub integration cannot read or configure repository administration settings in this session. The branch-protection endpoint returned 403 (integration lacks access), and the accessible repository ruleset list was empty. This is not proof that no branch protection exists. An administrator must capture and review the effective settings before release.

## Google Cloud administrator evidence required

Before setting any inventory status to `verified` or allowing production deployment, an administrator must verify and record:

- DuneSub organization numeric ID and verified ownership/parent ancestry for both projects.
- Exact project IDs, immutable project numbers, lifecycle state, billing association and parent folder/organization.
- Separate build and production service accounts and WIF providers. Restrict provider attribute conditions to this exact repository and trusted branch/ref; do not trust arbitrary repository refs or pull-request code for production.
- Least-privilege IAM: Cloud Build submit/build permissions only in the build enclave; Artifact Registry write only in the build repository; Artifact Registry read for the production image-pull identity; narrowly scoped GKE deployment permissions only in production.
- GKE cluster identity, namespace/deployment/container, network access, workload identity and rollback behavior.
- Effective inherited Organization Policy and any exceptions. Evaluate key-creation restrictions and allowed-member-domain/resource-location constraints before enforcement; never guess the customer ID or numeric organization ID.

Record evidence in `infra/gcp/project-inventory.json` using `organizationId`, `status: "verified"`, `verifiedAt`, project `projectNumber`, `parentOrganizationId`, and `verificationEvidence.reference`. Keep evidence references non-secret (for example, an administrator-approved audit record ID). Only a separate reviewed PR may change production `deploymentAllowed` to true after all gates pass.

## Current release posture

**Blocked by design.** PR #21's workflow is a deployment mechanism, not proof that external GCP prerequisites or GitHub protection settings exist. No GCP IAM, Organization Policy, GitHub environment, branch protection, DNS, Cloudflare or production GKE resource is changed by this repository-side implementation.

`scripts/preflight-delivery-pipelines.sh` is a read-only inventory and checksum preflight. It may list pipeline YAML files, but it never invokes `gcloud` or submits builds. It does not enable deployment or replace the organization, project, IAM, and approval gates above.
