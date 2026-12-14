import { handleBroadcast, handleBroadcastQueue, handleWebhook } from "./broadcast-service.mjs";

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; upgrade-insecure-requests",
  "Cross-Origin-Opener-Policy": "same-origin",
  "X-Permitted-Cross-Domain-Policies": "none",
};

function textResponse(body, status, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/broadcast") {
      return handleBroadcast(request, env);
    }

    const webhookMatch = /^\/api\/webhooks\/(github|gcp|cloudflare)$/.exec(url.pathname);
    if (webhookMatch) {
      return handleWebhook(request, env, webhookMatch[1]);
    }

    if (url.pathname === "/healthz") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return textResponse("Method Not Allowed\n", 405, { Allow: "GET, HEAD" });
      }

      return textResponse(request.method === "HEAD" ? null : "ok\n", 200);
    }

    // Unknown API paths remain closed; only the authenticated broadcast route is enabled.
    if (url.pathname.startsWith("/api/")) {
      return textResponse("Not Found\n", 404);
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return textResponse("Method Not Allowed\n", 405, { Allow: "GET, HEAD" });
    }

    if (!env?.ASSETS || typeof env.ASSETS.fetch !== "function") {
      return textResponse("Static asset binding is not configured.\n", 503);
    }

    const assetResponse = await env.ASSETS.fetch(request);
    const headers = new Headers(assetResponse.headers);

    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      headers.set(name, value);
    }

    if (url.pathname === "/") {
      headers.set("Cache-Control", "public, max-age=300, stale-while-revalidate=60");
    } else if (!headers.has("Cache-Control")) {
      headers.set("Cache-Control", "public, max-age=3600");
    }

    return new Response(request.method === "HEAD" ? null : assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    });
  },

  async queue(batch, env) {
    await handleBroadcastQueue(batch, env);
  },
};
