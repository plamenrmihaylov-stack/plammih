import { createServer } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const port = Number.parseInt(process.env.PORT ?? '3000', 10);
const publicDir = join(dirname(fileURLToPath(import.meta.url)), 'public');
const githubWebhookPath = '/webhooks/github';
const githubWebhookEnabled = process.env.GITHUB_WEBHOOK_ENABLED === 'true';
const maxWebhookBytes = 64 * 1024;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const routes = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/robots.txt', { file: 'robots.txt', type: 'text/plain; charset=utf-8' }],
  ['/sitemap.xml', { file: 'sitemap.xml', type: 'application/xml; charset=utf-8' }],
  ['/styles.css', { file: 'styles.css', type: 'text/css; charset=utf-8' }],
]);

const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
};

function webhookResponse(res, status, body) {
  res.writeHead(status, {
    ...securityHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

async function handleGithubWebhook(req, res) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    webhookResponse(res, 503, { error: 'webhook_not_configured' });
    return;
  }

  const contentType = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    webhookResponse(res, 415, { error: 'unsupported_media_type' });
    return;
  }

  const contentLength = req.headers['content-length'];
  if (!contentLength || !/^\d+$/.test(contentLength)) {
    webhookResponse(res, 411, { error: 'content_length_required' });
    return;
  }
  if (Number(contentLength) > maxWebhookBytes) {
    webhookResponse(res, 413, { error: 'payload_too_large' });
    return;
  }

  const signature = req.headers['x-hub-signature-256'] ?? '';
  const deliveryId = req.headers['x-github-delivery'] ?? '';
  const event = req.headers['x-github-event'] ?? '';
  if (!/^sha256=[0-9a-f]{64}$/i.test(signature) || !uuidPattern.test(deliveryId) || !/^[a-z][a-z0-9_]{0,63}$/i.test(event)) {
    webhookResponse(res, 400, { error: 'invalid_webhook_headers' });
    return;
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxWebhookBytes) {
      res.shouldKeepAlive = false;
      webhookResponse(res, 413, { error: 'payload_too_large' });
      res.once('finish', () => req.destroy());
      return;
    }
    chunks.push(chunk);
  }

  const rawBody = Buffer.concat(chunks);
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const provided = Buffer.from(signature.slice('sha256='.length), 'hex');
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    webhookResponse(res, 401, { error: 'invalid_signature' });
    return;
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    webhookResponse(res, 400, { error: 'invalid_json' });
    return;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    webhookResponse(res, 400, { error: 'invalid_payload' });
    return;
  }

  console.info(JSON.stringify({ message: 'GitHub webhook accepted', deliveryId, event }));
  webhookResponse(res, 202, { accepted: true });
}

const server = createServer(async (req, res) => {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', 'http://localhost');

  if (url.pathname === githubWebhookPath) {
    if (!githubWebhookEnabled) {
      webhookResponse(res, 404, { error: 'not_found' });
      return;
    }
    if (method !== 'POST') {
      res.writeHead(405, { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Allow: 'POST' });
      res.end(JSON.stringify({ error: 'method_not_allowed' }));
      return;
    }
    try {
      await handleGithubWebhook(req, res);
    } catch (error) {
      console.error('Failed to process GitHub webhook:', error);
      if (!res.headersSent) webhookResponse(res, 500, { error: 'internal_server_error' });
      else res.destroy();
    }
    return;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { ...securityHeaders, 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
    res.end(method === 'HEAD' ? undefined : 'Method Not Allowed\n');
    return;
  }

  if (url.pathname === '/healthz') {
    res.writeHead(200, {
      ...securityHeaders,
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(method === 'HEAD' ? undefined : 'ok\n');
    return;
  }

  const route = routes.get(url.pathname);
  if (!route) {
    res.writeHead(404, { ...securityHeaders, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(method === 'HEAD' ? undefined : 'Not Found\n');
    return;
  }

  try {
    const body = await readFile(join(publicDir, route.file));
    res.writeHead(200, {
      ...securityHeaders,
      'Content-Type': route.type,
      'Cache-Control': route.file === 'index.html' ? 'public, max-age=300' : 'public, max-age=3600',
    });
    res.end(method === 'HEAD' ? undefined : body);
  } catch (error) {
    console.error('Failed to serve public asset:', error);
    res.writeHead(500, { ...securityHeaders, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(method === 'HEAD' ? undefined : 'Internal Server Error\n');
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log('Listening on 0.0.0.0:' + port);
});
