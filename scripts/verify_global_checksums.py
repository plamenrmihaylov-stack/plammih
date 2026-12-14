#!/usr/bin/env python3
"""Verify the repository-wide SHA-256 inventory against tracked Git files."""

from __future__ import annotations

import hashlib
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "global_checksums.sha256"
MANIFEST_REL = MANIFEST.relative_to(ROOT).as_posix()
DIGEST_RE = re.compile(r"^[0-9a-f]{64}$")


def tracked_paths() -> list[str]:
    result = subprocess.run(
        ["git", "ls-files", "-z"],
        cwd=ROOT,
        check=True,
        stdout=subprocess.PIPE,
    )
    paths = [p.decode("utf-8", errors="strict") for p in result.stdout.split(b"\0") if p]
    return sorted(p for p in paths if p != MANIFEST_REL)


def file_bytes(path: Path) -> bytes:
    # Git stores a symlink's target text as the blob content.
    if path.is_symlink():
        return path.readlink().as_posix().encode("utf-8")
    return path.read_bytes()


def main() -> int:
    try:
        lines = MANIFEST.read_text(encoding="utf-8").splitlines()
        expected_paths = tracked_paths()
    except (OSError, UnicodeError, subprocess.CalledProcessError) as exc:
        print(f"FAIL: unable to load tracked-file inventory: {exc}", file=sys.stderr)
        return 2

    expected: dict[str, str] = {}
    errors: list[str] = []
    for line_no, raw in enumerate(lines, start=1):
        if not raw or raw.startswith("#"):
            continue
        match = re.fullmatch(r"([0-9a-f]{64})  (.+)", raw)
        if not match:
            errors.append(f"line {line_no}: malformed manifest entry")
            continue
        digest, rel = match.groups()
        if rel in expected:
            errors.append(f"line {line_no}: duplicate path {rel}")
            continue
        if rel.startswith("/") or ".." in Path(rel).parts:
            errors.append(f"line {line_no}: unsafe path {rel}")
            continue
        if rel == MANIFEST_REL:
            errors.append(f"line {line_no}: manifest must not hash itself")
            continue
        expected[rel] = digest

    actual_set = set(expected_paths)
    manifest_set = set(expected)
    for rel in sorted(actual_set - manifest_set):
        errors.append(f"missing tracked file: {rel}")
    for rel in sorted(manifest_set - actual_set):
        errors.append(f"untracked or missing manifest path: {rel}")

    checked = 0
    for rel in expected_paths:
        if rel not in expected:
            continue
        path = ROOT / rel
        try:
            actual = hashlib.sha256(file_bytes(path)).hexdigest()
        except OSError as exc:
            errors.append(f"{rel}: cannot read file: {exc}")
            continue
        checked += 1
        if actual != expected[rel]:
            errors.append(f"{rel}: SHA-256 mismatch (expected {expected[rel]}, got {actual})")

    if errors:
        print("GLOBAL CHECKSUM VERIFICATION: FAIL")
        for error in errors:
            print(f" - {error}")
        return 1

    print(f"GLOBAL CHECKSUM VERIFICATION: PASS ({checked} tracked files; manifest excluded)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
