const encoder = new TextEncoder();
const MAX_BODY_BYTES = 64 * 1024;
const TOKEN_HEX_LENGTH = 64;
const WEBHOOK_PROVIDERS = new Set(["github", "gcp", "cloudflare"]);

// The broadcast plane is disabled unless an operator explicitly sets this
// switch to the literal string "false". Missing or malformed values fail closed.
export function isBroadcastKillSwitchActive(env) {
  return env?.DUNESUB_BROADCAST_KILLSWITCH !== "false";
}

function response(body, status, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

// Compare the full byte sequences without an early exit. Include the length
// difference in the accumulator so unequal-length values never match.
export function constantTimeEqual(left, right) {
  const a = encoder.encode(String(left));
  const b = encoder.encode(String(right));
  // Tokens are 32 random bytes represented as exactly 64 hexadecimal chars.
  // Always execute the same 64 comparison iterations for every input.
  let difference = (a.length ^ TOKEN_HEX_LENGTH) | (b.length ^ TOKEN_HEX_LENGTH);

  for (let i = 0; i < TOKEN_HEX_LENGTH; i += 1) {
    difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }

  return difference === 0;
}

export async function handleBroadcast(request, env) {
  if (isBroadcastKillSwitchActive(env) || env?.BROADCAST_ENABLED !== "true") {
    return response(JSON.stringify({ error: "broadcast_unavailable" }), 503);
  }

  const expectedToken = env?.BROADCAST_TOKEN;
  if (typeof expectedToken !== "string" || !/^[a-f0-9]{64}$/i.test(expectedToken)) {
    return response(JSON.stringify({ error: "broadcast_not_configured" }), 503);
  }

  const authorization = request.headers.get("Authorization") ?? "";
  const match = /^Bearer ([^\s]+)$/i.exec(authorization);
  if (!match || !constantTimeEqual(match[1], expectedToken)) {
    return response(JSON.stringify({ error: "unauthorized" }), 401, {
      "WWW-Authenticate": "Bearer",
    });
  }

  if (request.method !== "POST") {
    return response(JSON.stringify({ error: "method_not_allowed" }), 405, {
      Allow: "POST",
    });
  }

  if (!env?.BROADCAST_QUEUE || typeof env.BROADCAST_QUEUE.send !== "function") {
    return response(JSON.stringify({ error: "broadcast_queue_unavailable" }), 503);
  }

  const declaredLength = Number(request.headers.get("Content-Length") ?? 0);
  if (declaredLength > MAX_BODY_BYTES) {
    return response(JSON.stringify({ error: "payload_too_large" }), 413);
  }

  let payload;
  try {
    const raw = await request.text();
    if (encoder.encode(raw).byteLength > MAX_BODY_BYTES) {
      return response(JSON.stringify({ error: "payload_too_large" }), 413);
    }
    payload = JSON.parse(raw);
  } catch {
    return response(JSON.stringify({ error: "invalid_json" }), 400);
  }

  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    typeof payload.type !== "string" ||
    payload.type.length < 1 ||
    payload.type.length > 80 ||
    typeof payload.message !== "string" ||
    payload.message.length < 1 ||
    payload.message.length > 5000
  ) {
    return response(JSON.stringify({ error: "invalid_payload" }), 400);
  }

  await env.BROADCAST_QUEUE.send({
    type: payload.type,
    message: payload.message,
    createdAt: new Date().toISOString(),
  });

  return response(JSON.stringify({ accepted: true }), 202);
}

function bytesFromHex(value) {
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function authenticateWebhook(request, env, provider, rawBody) {
  if (provider === "github") {
    const secret = env?.GITHUB_WEBHOOK_SECRET;
    const signature = request.headers.get("X-Hub-Signature-256") ?? "";
    const match = /^sha256=([a-f0-9]{64})$/i.exec(signature);
    if (typeof secret !== "string" || secret.length < 32) return "not_configured";
    if (!match) return "unauthorized";

    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const verified = await crypto.subtle.verify(
      "HMAC",
      key,
      bytesFromHex(match[1]),
      encoder.encode(rawBody),
    );
    return verified ? "authorized" : "unauthorized";
  }

  const tokenName = provider === "gcp" ? "GCP_WEBHOOK_TOKEN" : "CLOUDFLARE_WEBHOOK_TOKEN";
  const expectedToken = env?.[tokenName];
  if (typeof expectedToken !== "string" || !/^[a-f0-9]{64}$/i.test(expectedToken)) {
    return "not_configured";
  }

  const authorization = request.headers.get("Authorization") ?? "";
  const match = /^Bearer ([^\s]+)$/i.exec(authorization);
  return match && constantTimeEqual(match[1], expectedToken) ? "authorized" : "unauthorized";
}

export async function handleWebhook(request, env, provider) {
  if (!WEBHOOK_PROVIDERS.has(provider)) {
    return response(JSON.stringify({ error: "webhook_provider_not_supported" }), 404);
  }

  if (isBroadcastKillSwitchActive(env) || env?.EXTERNAL_WEBHOOKS_ENABLED !== "true") {
    return response(JSON.stringify({ error: "webhooks_unavailable" }), 503);
  }

  if (new URL(request.url).protocol !== "https:") {
    return response(JSON.stringify({ error: "https_required" }), 400);
  }

  if (request.method !== "POST") {
    return response(JSON.stringify({ error: "method_not_allowed" }), 405, {
      Allow: "POST",
    });
  }

  if ((request.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json") {
    return response(JSON.stringify({ error: "json_required" }), 415);
  }

  const declaredLength = Number(request.headers.get("Content-Length") ?? 0);
  if (declaredLength > MAX_BODY_BYTES) {
    return response(JSON.stringify({ error: "payload_too_large" }), 413);
  }

  const rawBody = await request.text();
  if (encoder.encode(rawBody).byteLength > MAX_BODY_BYTES) {
    return response(JSON.stringify({ error: "payload_too_large" }), 413);
  }

  const authentication = await authenticateWebhook(request, env, provider, rawBody);
  if (authentication === "not_configured") {
    return response(JSON.stringify({ error: "webhook_not_configured" }), 503);
  }
  if (authentication !== "authorized") {
    return response(
      JSON.stringify({ error: "unauthorized" }),
      401,
      provider === "github" ? {} : { "WWW-Authenticate": "Bearer" },
    );
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return response(JSON.stringify({ error: "invalid_json" }), 400);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return response(JSON.stringify({ error: "invalid_payload" }), 400);
  }

  const eventHeader = provider === "github" ? "X-GitHub-Event" : "X-Webhook-Event";
  const event = request.headers.get(eventHeader) ?? "";
  if (!event || event.length > 100) {
    return response(JSON.stringify({ error: "invalid_event" }), 400);
  }

  if (!env?.BROADCAST_QUEUE || typeof env.BROADCAST_QUEUE.send !== "function") {
    return response(JSON.stringify({ error: "webhook_queue_unavailable" }), 503);
  }

  await env.BROADCAST_QUEUE.send({
    provider,
    event,
    deliveryId: request.headers.get(provider === "github" ? "X-GitHub-Delivery" : "X-Webhook-Delivery")?.slice(0, 128) ?? null,
    receivedAt: new Date().toISOString(),
    payload,
  });

  return response(JSON.stringify({ accepted: true }), 202);
}

function consumerConfiguration(env) {
  if (isBroadcastKillSwitchActive(env)) return null;
  if (env?.BROADCAST_CONSUMER_ENABLED !== "true") return null;
  if (typeof env?.BROADCAST_SINK_TOKEN !== "string" || env.BROADCAST_SINK_TOKEN.length < 32) {
    return null;
  }

  let sink;
  try {
    sink = new URL(env.BROADCAST_SINK_URL);
  } catch {
    return null;
  }

  if (sink.protocol !== "https:" || !sink.hostname || sink.username || sink.password) {
    return null;
  }

  return { sinkUrl: sink.toString(), sinkToken: env.BROADCAST_SINK_TOKEN };
}

export async function handleBroadcastQueue(batch, env) {
  const config = consumerConfiguration(env);
  if (!config) {
    // Throwing causes Cloudflare Queues to retry; no message is acknowledged
    // while the consumer is disabled, killed, or incompletely configured.
    throw new Error("Broadcast consumer disabled or sink configuration invalid");
  }

  for (const message of batch.messages) {
    try {
      const result = await fetch(config.sinkUrl, {
        method: "POST",
        redirect: "error",
        headers: {
          Authorization: `Bearer ${config.sinkToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(message.body),
      });

      if (result.ok) message.ack();
      else message.retry();
    } catch {
      message.retry();
    }
  }
}
