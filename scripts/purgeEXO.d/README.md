# purgeEXO daemon policy

This directory defines the repository-side safety contract for the cleanup loop. It is **not** an installation or privilege grant.

## Current execution state

- Default mode: dry-run.
- Default decision: deny.
- No root access, systemd unit, host timer, sudoers rule, or daemon process is created by this commit.
- The policy deliberately grants no destructive purge permission to either actor until a host owner verifies identity, resource ownership, quarantine and audit plumbing.

## Required loop contract

1. Inventory targets without mutation.
2. Resolve canonical resource identity, owner, environment and resource class.
3. Reject unknown, production, persistent, credential, DNS and certificate resources.
4. Require a signed, expiring manifest and SHA-256 evidence for each candidate.
5. Quarantine approved temporary artifacts before any deletion.
6. Write an append-only audit record containing actor, target, reason, manifest digest, decision and outcome.
7. Check the global kill switch immediately before every mutation; fail closed if unavailable or enabled.
8. Enforce a bounded batch size and a maximum runtime. Never restart-loop after a non-healable upstream fault.

## Promotion gate

Destructive purge may be enabled only after a separately reviewed host-side change supplies:
- dedicated service identities (no shared root credentials);
- command-scoped sudo policy, never unrestricted `NOPASSWD: ALL`;
- verified quarantine and immutable audit destinations;
- tested kill-switch enforcement;
- integration tests against disposable fixtures;
- explicit operator approval and rollback procedure.

The Global Daemon must not modify its own policy, grant itself privileges, or disable the kill switch.

## Validation

Review the JSON policy with a strict schema validator before consuming it. This repository artifact does not prove that any running host has loaded the policy.
