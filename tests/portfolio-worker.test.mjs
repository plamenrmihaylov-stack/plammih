import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.mjs";
import { constantTimeEqual, handleBroadcastQueue } from "../src/broadcast-service.mjs";
import {
  BROADCAST_AUDIENCE,
  BROADCAST_ENCRYPTION,
  BROADCAST_POLICY_ID,
  canonicalBroadcastAdditionalData,
  canonicalBroadcastEnvelope,
  verifyBroadcastEnvelopeSignature,
} from "../src/broadcast-policy.mjs";

const TEST_TOKEN = "0123456789abcdef".repeat(4);
const TEST_ISSUER = "test-sender";
const TEST_SIGNING_KEY_ID = "test-signing-key";
const TEST_ENCRYPTION_KEY_ID = "test-sink-key";
const TEST_SINK_URL = "https://sink.example/events";
const TEST_SINK_ORIGIN = "https://sink.example";
const encoder = new TextEncoder();

function base64Url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

const cryptoFixture = await (async () => {
  const signingKeys = await crypto.subtle.generateKey(
    { name: "Ed25519" },
    true,
    ["sign", "verify"],
  );
  const encryptionKeys = await crypto.subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["encrypt", "decrypt"],
  );
  const signingPublicKey = await crypto.subtle.exportKey("spki", signingKeys.publicKey);
  return {
    signingPrivateKey: signingKeys.privateKey,
    signingPublicKey: base64Url(signingPublicKey),
    encryptionPublicKey: encryptionKeys.publicKey,
    encryptionPrivateKey: encryptionKeys.privateKey,
  };
})();

function broadcastEnvironment(extra = {}) {
  return {
    DUNESUB_BROADCAST_KILLSWITCH: "false",
    BROADCAST_ENABLED: "true",
    BROADCAST_TOKEN: TEST_TOKEN,
    BROADCAST_INGRESS_ISSUER: TEST_ISSUER,
    BROADCAST_INGRESS_KEY_ID: TEST_SIGNING_KEY_ID,
    BROADCAST_INGRESS_PUBLIC_KEY: cryptoFixture.signingPublicKey,
    BROADCAST_SINK_KEY_ID: TEST_ENCRYPTION_KEY_ID,
    BROADCAST_QUEUE: { async send(message) { extra.sent?.push(message); } },
    ...extra,
  };
}

async function createSignedEnvelope(message = "secret broadcast") {
  const issuedAt = Math.floor(Date.now() / 1000);
  const envelope = {
    version: 1,
    policyId: BROADCAST_POLICY_ID,
    issuer: TEST_ISSUER,
    audience: BROADCAST_AUDIENCE,
    signingKeyId: TEST_SIGNING_KEY_ID,
    encryptionKeyId: TEST_ENCRYPTION_KEY_ID,
    algorithm: BROADCAST_ENCRYPTION,
    issuedAt,
    expiresAt: issuedAt + 300,
    nonce: base64Url(crypto.getRandomValues(new Uint8Array(16))),
  };
  const contentKey = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt"],
  );
  const rawContentKey = await crypto.subtle.exportKey("raw", contentKey);
  const encryptedKey = await crypto.subtle.encrypt(
    { name: "RSA-OAEP" },
    cryptoFixture.encryptionPublicKey,
    rawContentKey,
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: canonicalBroadcastAdditionalData(envelope),
      tagLength: 128,
    },
    contentKey,
    encoder.encode(message),
  );
  Object.assign(envelope, {
    encryptedKey: base64Url(encryptedKey),
    iv: base64Url(iv),
    ciphertext: base64Url(ciphertext),
  });
  const signature = await crypto.subtle.sign(
    { name: "Ed25519" },
    cryptoFixture.signingPrivateKey,
    encoder.encode(canonicalBroadcastEnvelope(envelope)),
  );
  envelope.signature = base64Url(signature);
  return envelope;
}

function sinkEnvironment(extra = {}) {
  return {
    DUNESUB_BROADCAST_KILLSWITCH: "false",
    BROADCAST_CONSUMER_ENABLED: "true",
    BROADCAST_SINK_URL: TEST_SINK_URL,
    BROADCAST_SINK_ORIGIN: TEST_SINK_ORIGIN,
    BROADCAST_SINK_TOKEN: TEST_TOKEN,
    BROADCAST_INGRESS_ISSUER: TEST_ISSUER,
    BROADCAST_INGRESS_KEY_ID: TEST_SIGNING_KEY_ID,
    BROADCAST_INGRESS_PUBLIC_KEY: cryptoFixture.signingPublicKey,
    BROADCAST_SINK_KEY_ID: TEST_ENCRYPTION_KEY_ID,
    ...extra,
  };
}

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
  const envelope = await createSignedEnvelope();
  const env = broadcastEnvironment({ sent });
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
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify(envelope),
    }),
    env,
  );
  assert.equal(accepted.status, 202);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].signature, envelope.signature);
  assert.equal(sent[0].ciphertext, envelope.ciphertext);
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
  const envelope = await createSignedEnvelope("end-to-end secret");
  let acked = false;
  let received;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    received = { url: String(url), init };
    return new Response("ok", { status: 200 });
  };
  try {
    const batch = { messages: [{ body: envelope, ack() { acked = true; }, retry() { assert.fail("unexpected retry"); } }] };
    await handleBroadcastQueue(batch, sinkEnvironment());
    assert.equal(acked, true);
    assert.equal(received.url, TEST_SINK_URL);
    assert.equal(received.init.headers.Authorization, `Bearer ${TEST_TOKEN}`);
    assert.equal(received.init.redirect, "error");
    const sentEnvelope = JSON.parse(received.init.body);
    assert.equal(
      await verifyBroadcastEnvelopeSignature(sentEnvelope, {
        signingPublicKey: Buffer.from(cryptoFixture.signingPublicKey, "base64url"),
      }),
      true,
    );
    const encryptedContentKey = await crypto.subtle.decrypt(
      { name: "RSA-OAEP" },
      cryptoFixture.encryptionPrivateKey,
      Buffer.from(sentEnvelope.encryptedKey, "base64url"),
    );
    const contentKey = await crypto.subtle.importKey(
      "raw",
      encryptedContentKey,
      { name: "AES-GCM" },
      false,
      ["decrypt"],
    );
    const plaintext = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: Buffer.from(sentEnvelope.iv, "base64url"),
        additionalData: canonicalBroadcastAdditionalData(sentEnvelope),
        tagLength: 128,
      },
      contentKey,
      Buffer.from(sentEnvelope.ciphertext, "base64url"),
    );
    assert.equal(new TextDecoder().decode(plaintext), "end-to-end secret");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("queue consumer rejects non-HTTPS sink URLs", async () => {
  const envelope = await createSignedEnvelope();
  const batch = { messages: [{ body: envelope, ack() {}, retry() {} }] };
  await assert.rejects(() => handleBroadcastQueue(batch, sinkEnvironment({
    BROADCAST_SINK_URL: "http://sink.example/events",
    BROADCAST_SINK_ORIGIN: "http://sink.example",
  })));
});

test("broadcast rejects a modified signed envelope before enqueueing", async () => {
  const sent = [];
  const envelope = await createSignedEnvelope();
  envelope.ciphertext = `${envelope.ciphertext[0] === "A" ? "B" : "A"}${envelope.ciphertext.slice(1)}`;
  const response = await worker.fetch(
    new Request("https://portfolio.example/api/broadcast", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify(envelope),
    }),
    broadcastEnvironment({ sent }),
  );

  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "invalid_signature");
  assert.equal(sent.length, 0);
});

test("broadcast ingress policy rejects query strings and non-JSON media types", async () => {
  const sent = [];
  const envelope = await createSignedEnvelope();
  const env = broadcastEnvironment({ sent });
  const queryResponse = await worker.fetch(
    new Request("https://portfolio.example/api/broadcast?override=1", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify(envelope),
    }),
    env,
  );
  const mediaResponse = await worker.fetch(
    new Request("https://portfolio.example/api/broadcast", {
      method: "POST",
      headers: {
        "content-type": "text/plain",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify(envelope),
    }),
    env,
  );

  assert.equal(queryResponse.status, 400);
  assert.equal(mediaResponse.status, 415);
  assert.equal(sent.length, 0);
});

test("broadcast egress rejects a sink outside the configured HTTPS origin", async () => {
  const envelope = await createSignedEnvelope();
  let acked = false;
  const batch = { messages: [{ body: envelope, ack() { acked = true; }, retry() {} }] };
  await assert.rejects(() => handleBroadcastQueue(batch, sinkEnvironment({
    BROADCAST_SINK_URL: "https://other.example/events",
  })));
  assert.equal(acked, false);
});

test("broadcast egress retries envelopes with invalid signatures", async () => {
  const envelope = await createSignedEnvelope();
  envelope.signature = `${envelope.signature[0] === "A" ? "B" : "A"}${envelope.signature.slice(1)}`;
  let retries = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => assert.fail("invalid envelope must not be sent");
  try {
    const batch = {
      messages: [{
        body: envelope,
        ack() { assert.fail("invalid envelope must not be acknowledged"); },
        retry() { retries += 1; },
      }],
    };
    await handleBroadcastQueue(batch, sinkEnvironment());
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(retries, 1);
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
