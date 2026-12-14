# A1 Platform Operations portfolio — branch and evidence reconciliation

## Purpose

This review aligns the public portfolio to an interview for the Platform Operations Engineer position at A1 Telecom Bulgaria. It is a presentation and documentation change, not a claim of employment at A1 or of independently audited telecom production operations.

## Canonical repository state

Repository: `plamenrmihaylov-stack/plammih`

Review base: `main` at `ca21be2f23a2eb8ee0a31c52fd6120149f49a09b` (observed 2026-12-14).

The `main` tree is the canonical integration baseline because it contains the merged portfolio/Worker implementation, public assets, CI workflows, tests, deployment configuration and integrity scripts. Do not merge historical branches wholesale into this review.

## Branch lineage and reconciliation decision

| Branch | Observed head | Tree assessment | Decision |
|---|---|---|---|
| `feat/dunesub-professional-identity` | `be4ebd079fd3432ed3c785ce74c1a80588788466` | Earlier identity implementation; lacks the current Worker source, portfolio stylesheet and Worker integration tests present on `main`. | Historical source only; do not merge over `main`. |
| `feat/dunesub-portfolio-redis-broadcast` | `4d1d90918349d9e3057faf22aa385ae781ebb380` | Portfolio, static assets, Worker source, broadcast service, tests and validation workflow; PR #18 is already merged. | Integrated lineage; preserve its guarded broadcast behavior and test coverage. |
| `docs/agile-business-solutions-support-ledger` | `4b873a84c1bb4f516667a5202c70170c757d3b3b` | Documentation-focused partial tree; omits newer portfolio/Worker assets and release files. | Do not merge as a replacement tree; retain relevant ledger documentation only. |
| `security/remediation-2026-12-09` | `c6c8477d04776dd5ab456d758cf98e047d47be61` | Security remediation branch with release and application files, but without the newer portfolio Worker assets. | Keep separate for its own review; do not silently combine or claim its controls are all deployed. |
| `fix/workers-preview-config-2026-12-09` | `d22dc37025d43ceb37a9547ccb8ab92e349d8afc` | Preview configuration branch based on an earlier tree; lacks the current portfolio Worker source and tests. | Historical remediation branch; retain as reference, not integration base. |
| `main` | `ca21be2f23a2eb8ee0a31c52fd6120149f49a09b` | Current integrated tree observed for this reconciliation. | Canonical base for this interview portfolio review. |

PR #18 (`DuneSub portfolio, Redis performance narrative and broadcast Worker`) is observed as merged into `main` at merge commit `8f3208c833120e24006efd8d0d8299d9dd22d31a`. It must not be described as an open draft. The broadcast producer/consumer code and queue binding remain part of the current code/configuration; consumer processing is fail-closed until its explicit runtime configuration is complete.

## Operational evidence taxonomy

- **Repository evidence:** tracked source, manifests, tests, workflows and commit history.
- **Configuration evidence:** desired Worker, Cloud Build, Kubernetes or network configuration.
- **Runtime evidence:** current deployed version, binding/route state, health response and observed telemetry.
- **End-to-end evidence:** a successful user request through the public edge to the intended origin, correlated with origin health and release identity.

These evidence classes are not interchangeable. A configured route is not proof of traffic flow; a passing unit test is not proof of a production incident recovery; a checksum entry is not valid until recomputed from the exact file bytes.

## Manifest and validation boundaries

`manifest_checksums.txt` is the authoritative SHA-256 baseline for the explicitly listed Node/GKE release files. The dedicated `scripts/verify_manifest_checksums.py` validates only those listed paths. It must not be broadened implicitly to absorb portfolio presentation assets, and its passing result must not be represented as cryptographic coverage of the entire repository.

**There is no separate portfolio checksum manifest in the current repository baseline.** This is intentional and consistent with `docs/portfolio-deployment.md`: portfolio-only files are reviewed through the pull-request diff and the portfolio CI tests/build checks, rather than silently added to the Node/GKE release manifest. Accordingly, no separate portfolio-manifest CI check is claimed or required by this review. If cryptographic asset coverage becomes a release requirement, introduce a separately named portfolio manifest and verifier in a dedicated reviewed change, with CI bound to the exact checked-out bytes.

The support-ledger validator checks document structure and integrity caveats; it does not cryptographically verify abbreviated digests. The SHA-256 CI result for `manifest_checksums.txt` applies only to its nine declared entries. A green CI result is necessary evidence, not by itself proof of a live production end-to-end request path.

## Interview positioning

The portfolio emphasizes service availability, Linux and network troubleshooting, Kubernetes operations, controlled CI/CD, security boundaries, observability, incident response and performance testing. It deliberately avoids claiming telecom-specific production tenure, unmeasured SLAs, or benchmark numbers not evidenced in the repository.
