#!/usr/bin/env python3
"""Generate and verify a SHA-256 inventory of every Git-tracked repository file."""

from __future__ import annotations

import argparse
import hashlib
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST_REL = "global_checksums.sha256"
DIGEST_RE = re.compile(r"^[0-9a-f]{64}$")


def tracked_paths() -> list[str]:
    result = subprocess.run(
        ["git", "ls-files", "-z"], cwd=ROOT, check=True,
        stdout=subprocess.PIPE,
    )
    paths = [p.decode("utf-8", errors="strict") for p in result.stdout.split(b"\0") if p]
    return sorted(p for p in paths if p != MANIFEST_REL)


def bytes_for(path: Path) -> bytes:
    return path.readlink().as_posix().encode("utf-8") if path.is_symlink() else path.read_bytes()


def generate(output: Path) -> int:
    try:
        entries = []
        for rel in tracked_paths():
            digest = hashlib.sha256(bytes_for(ROOT / rel)).hexdigest()
            entries.append(f"{digest}  {rel}")
        content = (
            "# Repository-wide SHA-256 inventory\n"
            "# Generated from all Git-tracked files at the checked-out commit.\n"
            "# The manifest excludes itself; binary files and symlink targets are included.\n"
            + "\n".join(entries) + "\n"
        )
        output.write_text(content, encoding="utf-8")
        print(f"Generated {len(entries)} entries at {output}")
        return 0
    except (OSError, UnicodeError, subprocess.CalledProcessError) as exc:
        print(f"FAIL: unable to generate inventory: {exc}", file=sys.stderr)
        return 2


def verify() -> int:
    manifest = ROOT / MANIFEST_REL
    try:
        lines = manifest.read_text(encoding="utf-8").splitlines()
        paths = tracked_paths()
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
        if rel.startswith("/") or ".." in Path(rel).parts or rel == MANIFEST_REL:
            errors.append(f"line {line_no}: unsafe or self-referencing path {rel}")
            continue
        expected[rel] = digest

    actual_set, manifest_set = set(paths), set(expected)
    errors.extend(f"missing tracked file: {p}" for p in sorted(actual_set - manifest_set))
    errors.extend(f"untracked or missing manifest path: {p}" for p in sorted(manifest_set - actual_set))

    checked = 0
    for rel in paths:
        if rel not in expected:
            continue
        try:
            actual = hashlib.sha256(bytes_for(ROOT / rel)).hexdigest()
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


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--generate-output", type=Path, help="write a candidate manifest to this path")
    args = parser.parse_args()
    return generate(args.generate_output) if args.generate_output else verify()


if __name__ == "__main__":
    raise SystemExit(main())
