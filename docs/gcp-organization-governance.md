# DuneSub Google Cloud organization governance

## Authority and scope

`infra/gcp/project-inventory.json` is the repository's single source of truth for GCP project IDs, roles, regions, GKE targets, Artifact Registry location and verification status. Project IDs are exact immutable identifiers. No punctuation normalization, aliasing, implicit default project, or automatic project creation is permitted.

The inventory currently records:

| Project ID | Intended role | Region | Target | Status |
|---|---|---|---|---|
| `driven-crawler-502217f6` | Shared build/image project and organizational replica | `europe-west1` | `plammih-gke` | Documented; live verification required |
| `dune-sub-core-prod` | Primary production | `europe-west3` | `dune-sub-vpc-cluster` | Documented; live verification required |
| `driven-crawler-502217-f6` | Unverified candidate only | Unknown | None | Blocked; not an alias |
| `driven-crawler-502217-f-6` | Unverified candidate only | Unknown | None | Blocked; distinct ID and ownership unverified |

The similarly named `driven-crawler` IDs must be treated as distinct identifiers until Cloud Resource Manager proves otherwise. A project ID cannot be renamed after creation. If multiple projects exist, they remain separate inventory entries with separately verified project numbers, organization ancestry, billing, IAM and resource ownership.

## Mandatory verification before approval

An administrator with Cloud Resource Manager read access must collect, for each candidate project:

1. Exact project ID and immutable project number.
2. Lifecycle state and parent organization/folder ancestry.
3. Billing-account association and owning DuneSub organizational unit.
4. Enabled APIs, regions, GKE clusters, Artifact Registry repositories and Cloud Build configuration.
5. IAM policy, service accounts, Workload Identity Federation providers and external principals.
6. Network/VPC relationships and any Shared VPC host/service-project relationships.

Do not infer that a project belongs to a global cluster because its name resembles another project. GKE clusters are regional/zonal resources within a specific project; Shared VPC and fleet membership are separate relationships and must be verified independently.

## Release and identity boundaries

- Build/publish in the designated build project using GitHub OIDC; no service-account keys.
- Deploy to the organizational replica and primary production only through their separately scoped, explicit release paths.
- Use immutable image digests, not `latest`, for release promotion.
- Grant Artifact Registry Reader only to the identities that must pull the image.
- Grant deployment permissions only in the target project and only to the designated release identity.
- Require protected GitHub environments and human approval for production.
- No deployment to any project whose inventory status or `deploymentAllowed` is not explicitly approved.
- No project creation, deletion, migration, DNS change, or cluster mutation as part of inventory reconciliation.

## Organization Policy baseline (administrator execution required)

The actual Google Cloud Organization Policy must be applied at the verified DuneSub organization or an explicitly approved folder. This repository does not contain the organization ID and does not have authority to set live organization policies.

Recommended baseline, subject to impact review:

1. Enforce `constraints/iam.disableServiceAccountKeyCreation` at the organization/folder scope.
2. Enforce `constraints/iam.disableServiceAccountKeyUpload` at the organization/folder scope.
3. Restrict production deployment identities to workload identity federation and short-lived credentials.
4. Apply `constraints/iam.allowedPolicyMemberDomains` only after the verified Google Workspace/Cloud Identity customer ID and all required external service principals are known. Do not guess the customer ID or block required GitHub OIDC federation.
5. Apply `constraints/gcp.resourceLocations` only after a dependency review. A blanket regional restriction can break global resources, networking, logging, Artifact Registry access or other required services.
6. Review inherited policies and exceptions before enforcement; test at a non-production folder/project first.

The two key-management constraints are the preferred first hardening candidates, but even these require an impact review of existing automation and recovery procedures. Do not enforce an organization policy until the correct organization resource and policy inheritance have been verified.

## Operational guard

Run:

```bash
node scripts/validate-gcp-inventory.mjs
```

This checks exact project-ID governance and ensures unverified candidates remain fail-closed. It is a repository guard, not proof of live GCP organization membership or effective Organization Policy.

## Current enforcement status

Repository governance is being established. Live Organization Policy enforcement is **not yet verified or applied**. Required missing inputs are the DuneSub numeric organization ID, confirmed parent folder (if any), and read-only inventory evidence for both similarly named project IDs.
