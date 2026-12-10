import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.mjs";

function assetEnvironment(body = "<!doctype html><h1>DuneSub</h1>", status = 200) {
  const calls = [];
  return {
    calls,
    ASSETS: {
      async fetch(request) {
        calls.push(request);
        return new Response(body, {
          status,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      },
    },
  };
}

test("GET /healthz returns a non-cacheable health response", async () => {
  const response = await worker.fetch(
    new Request("https://portfolio.example/healthz"),
    {},
  );

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "ok\n");
  assert.equal(response.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
});

test("HEAD /healthz returns headers without a response body", async () => {
  const response = await worker.fetch(
    new Request("https://portfolio.example/healthz", { method: "HEAD" }),
    {},
  );

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "");
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("GET / serves the configured static asset binding with security headers", async () => {
  const env = assetEnvironment();
  const response = await worker.fetch(
    new Request("https://portfolio.example/"),
    env,
  );

  assert.equal(response.status, 200);
  assert.match(await response.text(), /DuneSub/);
  assert.equal(env.calls.length, 1);
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("content-security-policy")?.includes("default-src 'self'"), true);
  assert.equal(
    response.headers.get("cache-control"),
    "public, max-age=300, stale-while-revalidate=60",
  );
});

test("static asset status and content type are preserved", async () => {
  const env = assetEnvironment("missing", 404);
  const response = await worker.fetch(
    new Request("https://portfolio.example/missing-page"),
    env,
  );

  assert.equal(response.status, 404);
  assert.equal(await response.text(), "missing");
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
});

test("HEAD static requests do not return a body", async () => {
  const env = assetEnvironment("<h1>DuneSub</h1>");
  const response = await worker.fetch(
    new Request("https://portfolio.example/", { method: "HEAD" }),
    env,
  );

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "");
  assert.equal(env.calls.length, 1);
});

test("broadcast is disabled by default and health remains independent", async () => {
  const env = assetEnvironment();
  const response = await worker.fetch(
    new Request("https://portfolio.example/api/broadcast", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "release", message: "must not enqueue" }),
    }),
    env,
  );

  assert.equal(response.status, 503);
  assert.equal(env.calls.length, 0);

  const health = await worker.fetch(
    new Request("https://portfolio.example/healthz"),
    env,
  );
  assert.equal(health.status, 200);
  assert.equal(await health.text(), "ok\\n");
});

test("broadcast requires bearer authentication when enabled", async () => {
  const sent = [];
  const env = {
    BROADCAST_ENABLED: "true",
    BROADCAST_TOKEN: "test-token-with-at-least-thirty-two-characters",
    BROADCAST_QUEUE: { async send(message) { sent.push(message); } },
  };
  const denied = await worker.fetch(
    new Request("https://portfolio.example/api/broadcast", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "release", message: "denied" }),
    }),
    env,
  );
  assert.equal(denied.status, 401);

  const accepted = await worker.fetch(
    new Request("https://portfolio.example/api/broadcast", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: "Bearer test-token-with-at-least-thirty-two-characters",
      },
      body: JSON.stringify({ type: "release", message: "approved" }),
    }),
    env,
  );
  assert.equal(accepted.status, 202);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].message, "approved");
});

test("non-read methods are rejected", async () => {
  const env = assetEnvironment();
  const response = await worker.fetch(
    new Request("https://portfolio.example/", { method: "POST" }),
    env,
  );

  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET, HEAD");
  assert.equal(env.calls.length, 0);
});

test("missing static asset binding fails closed", async () => {
  const response = await worker.fetch(
    new Request("https://portfolio.example/"),
    {},
  );

  assert.equal(response.status, 503);
  assert.equal(await response.text(), "Static asset binding is not configured.\n");
});
