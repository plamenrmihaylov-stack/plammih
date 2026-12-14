import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");

test("A1 Platform Operations portfolio has interview-specific metadata", () => {
  assert.match(html, /A1 TELECOM BULGARIA/);
  assert.match(html, /Platform Operations Architect & Performance Engineer/);
  assert.match(html, /Platform Operations Architect and Performance Engineer/);
  assert.match(html, /PLATFORM OPERATIONS ARCHITECT/);
});

test("primary navigation targets exist in the document", () => {
  const links = [...html.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]);
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
  for (const target of links) assert.ok(ids.has(target), `missing navigation target: ${target}`);
});

test("operational capabilities and evidence boundaries are explicit", () => {
  for (const term of ["Linux", "networking", "Kubernetes", "CI/CD", "incident response", "LoadRunner Enterprise", "Evidence boundary", "loopback benchmark", "production SLO"]) {
    assert.ok(html.toLowerCase().includes(term.toLowerCase()), `missing portfolio topic: ${term}`);
  }
  assert.match(html, /not claims of independently audited telecom production service levels/);
});
