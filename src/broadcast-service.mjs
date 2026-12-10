const MAX_BODY_BYTES = 16 * 1024;
const MAX_MESSAGE_CHARS = 2000;
const EVENT_TYPES = new Set(["announcement", "release", "status", "security-advisory"]);
const SINK_TIMEOUT_MS = 5000;

function json(body, status, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });
}

function bearerMatches(request, expected) {
  const supplied = request.headers.get("authorization") || "";
  if (typeof expected !== "string" || expected.length < 32 || !supplied.startsWith("Bearer ")) return false;
  const actual = supplied.slice(7);
  if (actual.length !== expected.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ actual.charCodeAt(i);
  return difference === 0;
}

async function readLimitedBody(request) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel("payload_too_large");
        throw new RangeError("payload_too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export async function handleBroadcastRequest(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST" });
  if (!bearerMatches(request, env.BROADCAST_AUTH_TOKEN)) return json({ error: "unauthorized" }, 401);
  if (!env.BROADCAST_QUEUE || typeof env.BROADCAST_QUEUE.send !== "function") {
    return json({ error: "broadcast_unavailable" }, 503);
  }
  const contentType = request.headers.get("content-type") || "";
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) return json({ error: "unsupported_media_type" }, 415);
  const declaredLength = request.headers.get("content-length");
  if (declaredLength && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > MAX_BODY_BYTES)) {
    return json({ error: "payload_too_large" }, 413);
  }

  let raw;
  try {
    raw = await readLimitedBody(request);
  } catch (error) {
    if (error instanceof RangeError && error.message === "payload_too_large") {
      return json({ error: "payload_too_large" }, 413);
    }
    return json({ error: "invalid_body_encoding" }, 400);
  }

  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) return json({ error: "invalid_payload" }, 400);
  if (!EVENT_TYPES.has(input.type)) return json({ error: "unsupported_event_type" }, 400);
  if (typeof input.message !== "string" || input.message.trim().length < 1 || input.message.length > MAX_MESSAGE_CHARS) {
    return json({ error: "invalid_message" }, 400);
  }

  const event = {
    id: crypto.randomUUID(),
    type: input.type,
    message: input.message.trim(),
    createdAt: new Date().toISOString(),
  };
  try {
    await env.BROADCAST_QUEUE.send(event);
  } catch {
    return json({ error: "broadcast_enqueue_failed" }, 503);
  }
  return json({ accepted: true, eventId: event.id }, 202);
}

export async function handleBroadcastQueue(batch, env) {
  const messages = Array.isArray(batch?.messages) ? batch.messages : [];
  const sink = env.BROADCAST_SINK;
  const token = env.BROADCAST_SINK_TOKEN;
  if (!sink || typeof sink.fetch !== "function" || typeof token !== "string" || token.length < 32) {
    for (const message of messages) message.retry();
    return;
  }

  for (const message of messages) {
    try {
      const event = message.body;
      if (!event || typeof event.id !== "string" || !EVENT_TYPES.has(event.type)) {
        throw new Error("invalid_queued_event");
      }
      const result = await sink.fetch("https://broadcast-sink.internal/events", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
          "idempotency-key": event.id,
        },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(SINK_TIMEOUT_MS),
      });
      if (!result.ok) throw new Error("sink_rejected");
      if (result.body) await result.body.cancel();
      message.ack();
    } catch {
      message.retry();
    }
  }
}
