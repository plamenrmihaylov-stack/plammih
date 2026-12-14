#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const manifest = "manifest_checksums.txt";
const raw = await readFile(path.join(root, manifest), "utf8");
const entries = [];
const seen = new Set();

for (const [index, line] of raw.split(/\r?\n/).entries()) {
  if (!line.trim() || line.trimStart().startsWith("#")) continue;
  const match = line.match(/^([a-f0-9]{64})  ([^\s].*)$/);
  if (!match) throw new Error(`Malformed manifest entry at line ${index + 1}`);
  const [, expected, relative] = match;
  if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes(".."))
    throw new Error(`Unsafe manifest path at line ${index + 1}: ${relative}`);
  if (seen.has(relative)) throw new Error(`Duplicate manifest path: ${relative}`);
  seen.add(relative);
  const absolute = path.resolve(root, relative);
  if (!absolute.startsWith(root + path.sep)) throw new Error(`Path escapes repository: ${relative}`);
  const bytes = await readFile(absolute);
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== expected) throw new Error(`SHA-256 mismatch: ${relative}`);
  entries.push(relative);
}
if (entries.length === 0) throw new Error("Manifest contains no file entries");
console.log(`Verified ${entries.length} SHA-256 manifest entries.`);
