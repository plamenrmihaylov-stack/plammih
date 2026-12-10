import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.mjs";

const token = "t".repeat(40);
const env = { BROADCAST_AUTH_TOKEN: token, BROADCAST_QUEUE: { sent: [], async send(value) { this.sent.push(value); } } };

test("health endpoint returns no-store 200 response", async () => {
  const response = await worker.fetch(new Request("https://example.test/healthz"), {});
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "ok\n");
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("homepage is served from static assets with defensive headers", async () => {
  const assets = { async fetch() { return new Response("<h1>DuneSub</h1>", { headers: { "content-type": "text/html" } }); } };
  const response = await worker.fetch(new Request("https://example.test/"), { ASSETS: assets });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /DuneSub/);
  assert.equal(response.headers.get("x-frame-options"), "DENY");
});

test("broadcast rejects missing authorization", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/broadcast", { method: "POST", body: JSON.stringify({ type: "release", message: "ready" }) }), env);
  assert.equal(response.status, 401);
});

test("broadcast validates event and enqueues accepted message", async () => {
  const request = new Request("https://example.test/api/broadcast", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ type: "release", message: "Review branch ready" }),
  });
  const response = await worker.fetch(request, env);
  const body = await response.json();
  assert.equal(response.status, 202);
  assert.equal(body.accepted, true);
  assert.equal(env.BROADCAST_QUEUE.sent.length, 1);
  assert.equal(env.BROADCAST_QUEUE.sent[0].type, "release");
});

test("broadcast rejects unsupported event types", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/broadcast", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ type: "arbitrary", message: "no" }),
  }), env);
  assert.equal(response.status, 400);
});

test("broadcast fails closed if queue is not bound", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/broadcast", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ type: "status", message: "check" }),
  }), { BROADCAST_AUTH_TOKEN: token });
  assert.equal(response.status, 503);
});
