# Platform service performance check

## Purpose and evidence boundary

The HTTP benchmark is a repeatable, synthetic check for the repository's Node.js service. It starts `server.mjs` as a child process and sends requests only to `127.0.0.1`; it cannot target a production or user-supplied host. The benchmark is not a production load test, Redis benchmark, capacity forecast, or availability SLO.

## Workload and reported measures

Run with:

```sh
npm run benchmark:http
```

The script warms up the four public read routes, then runs eight concurrent clients for three seconds. It reports completed requests, errors, requests per second, and p50/p95/p99 response latency.

CI fails if any request errors or if p95 exceeds 250 ms. This threshold is a broad local-runner regression guardrail, not a user-facing service-level objective. Runner contention and runtime version can affect results; compare results only under equivalent conditions. The check does not measure CPU, memory, network-edge behavior, cold-start performance, or downstream dependencies.

## Business policy validation

`config/business-policy.schema.json` defines a strict structural contract for policy records. Every record and rule must cite a requirement, identify an owner, and use only documented fields. The example is marked as a draft and is not an approved business policy.

Records marked `approved` must also include approver, approval reference, and timestamp fields. Those fields provide traceability metadata only; the validator cannot verify the approver's identity or independently confirm the approval.

Validate the sample with:

```sh
npm run validate:business-policy
```

Schema validation checks document shape only. It does not interpret rules, authorize deployments, or replace business-owner approval. Add policy-specific decisions only from an approved requirement and test their behavior separately.
