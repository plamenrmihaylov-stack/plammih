const encoder = new TextEncoder();
const MAX_CIPHERTEXT_BYTES = 64 * 1024;
const ENVELOPE_FIELDS = [
  "version",
  "policyId",
  "issuer",
  "audience",
  "signingKeyId",
  "encryptionKeyId",
  "algorithm",
  "issuedAt",
  "expiresAt",
  "nonce",
  "encryptedKey",
  "iv",
  "ciphertext",
  "signature",
];
const SIGNED_FIELDS = ENVELOPE_FIELDS.filter((field) => field !== "signature");

export const BROADCAST_POLICY_ID = "dunesub.broadcast.v1";
export const BROADCAST_AUDIENCE = "dunesub.broadcast.sink";
export const BROADCAST_ENCRYPTION = "RSA-OAEP-256+A256GCM";
export const BROADCAST_SIGNATURE = "Ed25519";

function freezeAst(node) {
  if (Array.isArray(node)) {
    node.forEach(freezeAst);
    return Object.freeze(node);
  }
  if (node && typeof node === "object") {
    Object.values(node).forEach(freezeAst);
    return Object.freeze(node);
  }
  return node;
}

export const BROADCAST_POLICY_AST = freezeAst({
  ingress: {
    op: "all",
    nodes: [
      { op: "eq", path: "request.protocol", value: "https:" },
      { op: "eq", path: "request.method", value: "POST" },
      { op: "eq", path: "request.path", value: "/api/broadcast" },
      { op: "eq", path: "request.query", value: "" },
      { op: "eq", path: "request.contentType", value: "application/json" },
      { op: "exactKeys", path: "envelope", values: ENVELOPE_FIELDS },
      { op: "eq", path: "envelope.version", value: 1 },
      { op: "eq", path: "envelope.policyId", value: BROADCAST_POLICY_ID },
      { op: "eq", path: "envelope.issuer", config: "issuer" },
      { op: "eq", path: "envelope.audience", value: BROADCAST_AUDIENCE },
      { op: "eq", path: "envelope.signingKeyId", config: "signingKeyId" },
      { op: "eq", path: "envelope.encryptionKeyId", config: "encryptionKeyId" },
      { op: "eq", path: "envelope.algorithm", value: BROADCAST_ENCRYPTION },
      { op: "timestampWindow", path: "envelope.issuedAt", skewSeconds: 30 },
      {
        op: "expiryWindow",
        issuedAtPath: "envelope.issuedAt",
        expiresAtPath: "envelope.expiresAt",
        maxLifetimeSeconds: 300,
      },
      { op: "base64urlBytes", path: "envelope.nonce", min: 16, max: 16 },
      { op: "base64urlBytes", path: "envelope.encryptedKey", min: 256, max: 512 },
      { op: "base64urlBytes", path: "envelope.iv", min: 12, max: 12 },
      { op: "base64urlBytes", path: "envelope.ciphertext", min: 16, max: MAX_CIPHERTEXT_BYTES },
      { op: "base64urlBytes", path: "envelope.signature", min: 64, max: 64 },
    ],
  },
  egress: {
    op: "all",
    nodes: [
      { op: "eq", path: "method", value: "POST" },
      { op: "eq", path: "redirect", value: "error" },
      {
        op: "httpsOrigin",
        urlPath: "sinkUrl",
        originPath: "sinkOrigin",
      },
    ],
  },
});

function readPath(value, path) {
  return path.split(".").reduce((current, key) => {
    if (!current || typeof current !== "object" || !Object.hasOwn(current, key)) {
      return undefined;
    }
    return current[key];
  }, value);
}

function encodeBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export function decodeBase64Url(value) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    !/^[A-Za-z0-9_-]+$/u.test(value) ||
    value.length % 4 === 1
  ) {
    return null;
  }

  try {
    const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
    const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return encodeBase64Url(bytes) === value ? bytes : null;
  } catch {
    return null;
  }
}

function evaluateNode(node, context) {
  switch (node.op) {
    case "all":
      return Array.isArray(node.nodes) && node.nodes.every((child) => evaluateNode(child, context));
    case "eq": {
      const actual = readPath(context, node.path);
      const expected = Object.hasOwn(node, "config")
        ? readPath(context, `config.${node.config}`)
        : node.value;
      return actual === expected;
    }
    case "exactKeys": {
      const value = readPath(context, node.path);
      if (!value || typeof value !== "object" || Array.isArray(value)) return false;
      const actual = Object.keys(value).sort();
      const expected = [...node.values].sort();
      return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
    }
    case "timestampWindow": {
      const value = readPath(context, node.path);
      return Number.isInteger(value) &&
        value >= context.nowSeconds - node.skewSeconds &&
        value <= context.nowSeconds + node.skewSeconds;
    }
    case "expiryWindow": {
      const issuedAt = readPath(context, node.issuedAtPath);
      const expiresAt = readPath(context, node.expiresAtPath);
      return Number.isInteger(issuedAt) &&
        Number.isInteger(expiresAt) &&
        expiresAt > context.nowSeconds &&
        expiresAt > issuedAt &&
        expiresAt - issuedAt <= node.maxLifetimeSeconds;
    }
    case "base64urlBytes": {
      const bytes = decodeBase64Url(readPath(context, node.path));
      return bytes !== null && bytes.byteLength >= node.min && bytes.byteLength <= node.max;
    }
    case "httpsOrigin": {
      const value = readPath(context, node.urlPath);
      const expectedOrigin = readPath(context, node.originPath);
      if (typeof value !== "string" || typeof expectedOrigin !== "string") return false;
      try {
        const url = new URL(value);
        const origin = new URL(expectedOrigin);
        return url.protocol === "https:" &&
          origin.protocol === "https:" &&
          origin.origin === expectedOrigin &&
          url.origin === expectedOrigin &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash &&
          url.href === value;
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

function evaluateEnvelope(envelope, request, config, now) {
  return evaluateNode(BROADCAST_POLICY_AST.ingress, {
    config,
    envelope,
    nowSeconds: Math.floor(now / 1000),
    request,
  });
}

export function evaluateBroadcastIngress(envelope, request, config, now = Date.now()) {
  const url = new URL(request.url);
  const contentType = request.headers.get("Content-Type") ?? "";
  return evaluateEnvelope(envelope, {
    protocol: url.protocol,
    method: request.method,
    path: url.pathname,
    query: url.search,
    contentType: contentType.split(";", 1)[0].trim().toLowerCase(),
  }, config, now);
}

export function evaluateQueuedBroadcastEnvelope(envelope, config, now = Date.now()) {
  return evaluateEnvelope(envelope, {
    protocol: "https:",
    method: "POST",
    path: "/api/broadcast",
    query: "",
    contentType: "application/json",
  }, config, now);
}

export function evaluateBroadcastEgress(sinkUrl, sinkOrigin) {
  return evaluateNode(BROADCAST_POLICY_AST.egress, {
    method: "POST",
    redirect: "error",
    sinkUrl,
    sinkOrigin,
  });
}

export function getBroadcastCryptoConfiguration(env) {
  const issuer = env?.BROADCAST_INGRESS_ISSUER;
  const signingKeyId = env?.BROADCAST_INGRESS_KEY_ID;
  const encryptionKeyId = env?.BROADCAST_SINK_KEY_ID;
  const signingPublicKey = decodeBase64Url(env?.BROADCAST_INGRESS_PUBLIC_KEY);

  if (
    typeof issuer !== "string" ||
    !/^[A-Za-z0-9._:-]{1,128}$/u.test(issuer) ||
    typeof signingKeyId !== "string" ||
    !/^[A-Za-z0-9._-]{1,64}$/u.test(signingKeyId) ||
    typeof encryptionKeyId !== "string" ||
    !/^[A-Za-z0-9._-]{1,64}$/u.test(encryptionKeyId) ||
    !signingPublicKey ||
    signingPublicKey.byteLength < 32 ||
    signingPublicKey.byteLength > 128
  ) {
    return null;
  }

  return { issuer, signingKeyId, encryptionKeyId, signingPublicKey };
}

export function canonicalBroadcastEnvelope(envelope) {
  return JSON.stringify(Object.fromEntries(SIGNED_FIELDS.map((field) => [field, envelope[field]])));
}

export function canonicalBroadcastAdditionalData(envelope) {
  return encoder.encode(JSON.stringify({
    version: envelope.version,
    policyId: envelope.policyId,
    issuer: envelope.issuer,
    audience: envelope.audience,
    signingKeyId: envelope.signingKeyId,
    encryptionKeyId: envelope.encryptionKeyId,
    algorithm: envelope.algorithm,
    issuedAt: envelope.issuedAt,
    expiresAt: envelope.expiresAt,
    nonce: envelope.nonce,
  }));
}

export function serializeBroadcastEnvelope(envelope) {
  return JSON.stringify(Object.fromEntries(ENVELOPE_FIELDS.map((field) => [field, envelope[field]])));
}

export async function verifyBroadcastEnvelopeSignature(envelope, config) {
  const key = await crypto.subtle.importKey(
    "spki",
    config.signingPublicKey,
    { name: BROADCAST_SIGNATURE },
    false,
    ["verify"],
  );
  const signature = decodeBase64Url(envelope.signature);
  if (!signature) return false;

  return crypto.subtle.verify(
    { name: BROADCAST_SIGNATURE },
    key,
    signature,
    encoder.encode(canonicalBroadcastEnvelope(envelope)),
  );
}
