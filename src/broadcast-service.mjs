import {
  evaluateBroadcastEgress,
  evaluateBroadcastIngress,
  evaluateQueuedBroadcastEnvelope,
  getBroadcastCryptoConfiguration,
  serializeBroadcastEnvelope,
  verifyBroadcastEnvelopeSignature,
} from "./broadcast-policy.mjs";

const encoder = new TextEncoder();
const MAX_BODY_BYTES = 64 * 1024;
const TOKEN_HEX_LENGTH = 64;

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

  const cryptoConfig = getBroadcastCryptoConfiguration(env);
  if (!cryptoConfig) {
    return response(JSON.stringify({ error: "broadcast_policy_unavailable" }), 503);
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

  if ((request.headers.get("Content-Type") ?? "").split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return response(JSON.stringify({ error: "unsupported_media_type" }), 415);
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

  if (!evaluateBroadcastIngress(payload, request, cryptoConfig)) {
    return response(JSON.stringify({ error: "broadcast_policy_denied" }), 400);
  }

  let validSignature;
  try {
    validSignature = await verifyBroadcastEnvelopeSignature(payload, cryptoConfig);
  } catch {
    return response(JSON.stringify({ error: "broadcast_crypto_unavailable" }), 503);
  }
  if (!validSignature) {
    return response(JSON.stringify({ error: "invalid_signature" }), 401);
  }

  await env.BROADCAST_QUEUE.send(payload);

  return response(JSON.stringify({ accepted: true }), 202);
}

function consumerConfiguration(env) {
  if (isBroadcastKillSwitchActive(env)) return null;
  if (env?.BROADCAST_CONSUMER_ENABLED !== "true") return null;
  const cryptoConfig = getBroadcastCryptoConfiguration(env);
  if (!cryptoConfig) return null;
  if (typeof env?.BROADCAST_SINK_TOKEN !== "string" || env.BROADCAST_SINK_TOKEN.length < 32) {
    return null;
  }

  if (!evaluateBroadcastEgress(env.BROADCAST_SINK_URL, env.BROADCAST_SINK_ORIGIN)) {
    return null;
  }

  return {
    sinkUrl: env.BROADCAST_SINK_URL,
    sinkOrigin: env.BROADCAST_SINK_ORIGIN,
    sinkToken: env.BROADCAST_SINK_TOKEN,
    cryptoConfig,
  };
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
      if (!evaluateQueuedBroadcastEnvelope(message.body, config.cryptoConfig)) {
        message.retry();
        continue;
      }

      if (!(await verifyBroadcastEnvelopeSignature(message.body, config.cryptoConfig))) {
        message.retry();
        continue;
      }

      const result = await fetch(config.sinkUrl, {
        method: "POST",
        redirect: "error",
        headers: {
          Authorization: `Bearer ${config.sinkToken}`,
          "Content-Type": "application/json",
        },
        body: serializeBroadcastEnvelope(message.body),
      });

      if (result.ok) message.ack();
      else message.retry();
    } catch {
      message.retry();
    }
  }
}
