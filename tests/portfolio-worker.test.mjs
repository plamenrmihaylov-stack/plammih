import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.mjs";
import { constantTimeEqual, handleBroadcastQueue } from "../src/broadcast-service.mjs";

const TEST_TOKEN = "0123456789abcdef".repeat(4);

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
  assert.equal(await health.text(), "ok\n");
});

test("broadcast requires bearer authentication when enabled", async () => {
  const sent = [];
  const env = {
    DUNESUB_BROADCAST_KILLSWITCH: "false",
    BROADCAST_ENABLED: "true",
    BROADCAST_TOKEN: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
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
        Authorization: "Bearer 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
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

test("broadcast token comparison uses fixed-length values and rejects mismatches", () => {
  assert.equal(constantTimeEqual(TEST_TOKEN, TEST_TOKEN), true);
  assert.equal(constantTimeEqual(TEST_TOKEN, TEST_TOKEN.slice(0, -1) + "0"), false);
  assert.equal(constantTimeEqual(TEST_TOKEN, "short"), false);
});

test("queue consumer refuses incomplete configuration without acknowledging", async () => {
  let acked = false;
  const batch = { messages: [{ body: { type: "test" }, ack() { acked = true; }, retry() {} }] };
  await assert.rejects(() => handleBroadcastQueue(batch, {}));
  assert.equal(acked, false);
});

test("queue consumer delivers to HTTPS sink and acknowledges successful delivery", async () => {
  let acked = false;
  let received;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    received = { url: String(url), init };
    return new Response("ok", { status: 200 });
  };
  try {
    const batch = { messages: [{ body: { type: "test" }, ack() { acked = true; }, retry() { assert.fail("unexpected retry"); } }] };
    await handleBroadcastQueue(batch, {
      DUNESUB_BROADCAST_KILLSWITCH: "false",
      BROADCAST_CONSUMER_ENABLED: "true",
      BROADCAST_SINK_URL: "https://sink.example/events",
      BROADCAST_SINK_TOKEN: TEST_TOKEN,
    });
    assert.equal(acked, true);
    assert.equal(received.url, "https://sink.example/events");
    assert.equal(received.init.headers.Authorization, `Bearer ${TEST_TOKEN}`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("queue consumer rejects non-HTTPS sink URLs", async () => {
  const batch = { messages: [{ body: { type: "test" }, ack() {}, retry() {} }] };
  await assert.rejects(() => handleBroadcastQueue(batch, {
    DUNESUB_BROADCAST_KILLSWITCH: "false",
    BROADCAST_CONSUMER_ENABLED: "true",
    BROADCAST_SINK_URL: "http://sink.example/events",
    BROADCAST_SINK_TOKEN: TEST_TOKEN,
  }));
});


test("global broadcast kill switch overrides enabled API configuration", async () => {
  const sent = [];
  const env = {
    DUNESUB_BROADCAST_KILLSWITCH: "true",
    BROADCAST_ENABLED: "true",
    BROADCAST_TOKEN: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    BROADCAST_QUEUE: { async send(message) { sent.push(message); } },
  };
  const response = await worker.fetch(
    new Request("https://portfolio.example/api/broadcast", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: "Bearer 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      },
      body: JSON.stringify({ type: "release", message: "blocked" }),
    }),
    env,
  );
  assert.equal(response.status, 503);
  assert.equal(sent.length, 0);
});

test("global broadcast kill switch prevents queue acknowledgement", async () => {
  let acked = false;
  const batch = { messages: [{ body: { type: "test" }, ack() { acked = true; }, retry() {} }] };
  await assert.rejects(() => handleBroadcastQueue(batch, {
    DUNESUB_BROADCAST_KILLSWITCH: "true",
    BROADCAST_CONSUMER_ENABLED: "true",
    BROADCAST_SINK_URL: "https://sink.example/events",
    BROADCAST_SINK_TOKEN: TEST_TOKEN,
  }));
  assert.equal(acked, false);
});
