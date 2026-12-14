import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer } from "node:net";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

let child;
let baseUrl;
let output = "";
const webhookSecret = "test-github-webhook-secret-123456";
const deliveryId = "123e4567-e89b-12d3-a456-426614174000";

async function unusedPort() {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const { port } = probe.address();
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer(server, url) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error("server exited early (code " + server.exitCode + ")");
    try {
      const response = await fetch(url);
      await response.arrayBuffer();
      return;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
  throw new Error("server did not become ready");
}

before(async () => {
  const port = await unusedPort();
  baseUrl = "http://127.0.0.1:" + port;
  child = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
    env: { ...process.env, PORT: String(port), GITHUB_WEBHOOK_SECRET: webhookSecret, GITHUB_WEBHOOK_ENABLED: "true" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { output += chunk; });

  await waitForServer(child, baseUrl);
});

after(() => {
  if (child && child.exitCode === null) child.kill("SIGTERM");
});

function signedWebhookHeaders(body) {
  const signature = createHmac("sha256", webhookSecret).update(body).digest("hex");
  return {
    "content-type": "application/json",
    "x-github-delivery": deliveryId,
    "x-github-event": "push",
    "x-hub-signature-256": "sha256=" + signature,
  };
}

test("GitHub webhook API remains disabled without the explicit enable flag", async () => {
  const port = await unusedPort();
  const serverUrl = "http://127.0.0.1:" + port;
  const env = { ...process.env, PORT: String(port), GITHUB_WEBHOOK_SECRET: webhookSecret };
  delete env.GITHUB_WEBHOOK_ENABLED;
  const disabledServer = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
    env,
    stdio: "ignore",
  });

  try {
    await waitForServer(disabledServer, serverUrl);
    const body = "{}";
    const response = await fetch(serverUrl + "/webhooks/github", {
      method: "POST",
      headers: signedWebhookHeaders(body),
      body,
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "not_found" });
  } finally {
    if (disabledServer.exitCode === null) {
      const exited = new Promise(resolve => disabledServer.once("exit", resolve));
      disabledServer.kill("SIGTERM");
      await exited;
    }
  }
});

async function waitForOutput(text) {
  const deadline = Date.now() + 1000;
  while (!output.includes(text) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

test("health endpoint remains available with defensive headers", async () => {
  const response = await fetch(baseUrl + "/healthz");
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "ok\n");
  assert.equal(response.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("server"), null);

  const head = await fetch(baseUrl + "/healthz", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  const unsupported = await fetch(baseUrl + "/healthz", { method: "POST" });
  assert.equal(unsupported.status, 405);
  assert.equal(unsupported.headers.get("allow"), "GET, HEAD");
});

test("GitHub webhook accepts a signed delivery without logging its payload", async () => {
  const payload = JSON.stringify({ secret: "do-not-log-this-payload" });
  const response = await fetch(baseUrl + "/webhooks/github", {
    method: "POST",
    headers: signedWebhookHeaders(payload),
    body: payload,
  });
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { accepted: true });
  await waitForOutput(deliveryId);
  assert.doesNotMatch(output, /do-not-log-this-payload/);
  assert.match(output, new RegExp(deliveryId));
  assert.match(output, /"event":"push"/);
});

test("GitHub webhook rejects invalid signatures and oversized payloads", async () => {
  const body = JSON.stringify({ ref: "refs/heads/main" });
  const badSignature = signedWebhookHeaders(body);
  badSignature["x-hub-signature-256"] = "sha256=" + "0".repeat(64);
  const unauthorized = await fetch(baseUrl + "/webhooks/github", {
    method: "POST",
    headers: badSignature,
    body,
  });
  assert.equal(unauthorized.status, 401);
  assert.deepEqual(await unauthorized.json(), { error: "invalid_signature" });

  const oversized = await fetch(baseUrl + "/webhooks/github", {
    method: "POST",
    headers: signedWebhookHeaders("x".repeat(64 * 1024 + 1)),
    body: "x".repeat(64 * 1024 + 1),
  });
  assert.equal(oversized.status, 413);
  assert.deepEqual(await oversized.json(), { error: "payload_too_large" });
});

test("GitHub webhook rejects malformed JSON and other methods", async () => {
  const malformed = "{";
  const invalidJson = await fetch(baseUrl + "/webhooks/github", {
    method: "POST",
    headers: signedWebhookHeaders(malformed),
    body: malformed,
  });
  assert.equal(invalidJson.status, 400);
  assert.deepEqual(await invalidJson.json(), { error: "invalid_json" });

  const unsupported = await fetch(baseUrl + "/webhooks/github");
  assert.equal(unsupported.status, 405);
  assert.equal(unsupported.headers.get("allow"), "POST");
});

test("homepage serves the professional identity and structured data", async () => {
  const response = await fetch(baseUrl);
  const body = await response.text();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(body, /<title>Plamen R Mihaylov/);
  assert.match(body, /application\/ld\+json/);
  const jsonLd = body.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(jsonLd, "JSON-LD script must exist");
  const graph = JSON.parse(jsonLd);
  assert.equal(graph["@context"], "https://schema.org");
  assert.ok(graph["@graph"].some(item => item["@type"] === "Person" && item["@id"] === "https://dunesub.de/#plamen-r-mihaylov"));
  assert.ok(graph["@graph"].some(item => item["@type"] === "Organization" && item["@id"] === "https://dunesub.de/#organization"));
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
});

test("robots and sitemap are served from the canonical host", async () => {
  const robots = await fetch(baseUrl + "/robots.txt");
  const sitemap = await fetch(baseUrl + "/sitemap.xml");
  assert.equal(robots.status, 200);
  assert.match(await robots.text(), /Sitemap: https:\/\/dunesub\.de\/sitemap\.xml/);
  assert.equal(sitemap.status, 200);
  const sitemapXml = await sitemap.text();
  assert.match(sitemapXml, /https:\/\/dunesub\.de\//);
  assert.match(sitemapXml, /<urlset[^>]+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
});

test("unknown paths return 404 and unsupported methods return 405", async () => {
  const missing = await fetch(baseUrl + "/missing");
  assert.equal(missing.status, 404);
  const method = await fetch(baseUrl, { method: "POST" });
  assert.equal(method.status, 405);
  assert.equal(method.headers.get("allow"), "GET, HEAD");
});

test("static assets are present in the container build context", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /Plamen R Mihaylov/);
});
