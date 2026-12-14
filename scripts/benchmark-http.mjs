import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const serverPath = fileURLToPath(new URL('../server.mjs', import.meta.url));
const concurrency = 8;
const durationMs = 3000;
const maxP95Ms = 250;
const routes = ['/', '/healthz', '/robots.txt', '/sitemap.xml'];

async function unusedPort() {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const { port } = probe.address();
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer(child, baseUrl) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`HTTP server exited early with code ${child.exitCode}`);
    try {
      const response = await fetch(`${baseUrl}/healthz`, { signal: AbortSignal.timeout(1000) });
      await response.arrayBuffer();
      if (response.status === 200) return;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
  throw new Error('HTTP server did not become ready within five seconds');
}

async function stopServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.kill('SIGTERM');
  let timeout;
  await Promise.race([
    exited,
    new Promise(resolve => { timeout = setTimeout(resolve, 2000); }),
  ]);
  clearTimeout(timeout);
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
}

function percentile(sortedValues, fraction) {
  const index = Math.max(0, Math.ceil(sortedValues.length * fraction) - 1);
  return sortedValues[index];
}

async function benchmark() {
  const port = await unusedPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [serverPath], {
    env: { PORT: String(port), GITHUB_WEBHOOK_SECRET: '' },
    stdio: 'ignore',
  });

  try {
    await waitForServer(child, baseUrl);
    for (const route of routes) {
      const response = await fetch(`${baseUrl}${route}`, { signal: AbortSignal.timeout(2000) });
      await response.arrayBuffer();
      if (response.status !== 200) throw new Error(`Warm-up request to ${route} returned ${response.status}`);
    }

    const latencies = [];
    let completed = 0;
    let errors = 0;
    let requestIndex = 0;
    const startedAt = performance.now();
    const endAt = startedAt + durationMs;

    async function worker() {
      while (performance.now() < endAt) {
        const route = routes[requestIndex++ % routes.length];
        const requestStartedAt = performance.now();
        try {
          const response = await fetch(`${baseUrl}${route}`, { signal: AbortSignal.timeout(2000) });
          await response.arrayBuffer();
          if (response.status !== 200) {
            errors++;
            continue;
          }
          completed++;
          latencies.push(performance.now() - requestStartedAt);
        } catch {
          errors++;
        }
      }
    }

    await Promise.all(Array.from({ length: concurrency }, worker));
    if (latencies.length === 0) throw new Error('HTTP benchmark completed no successful requests');
    const elapsedSeconds = (performance.now() - startedAt) / 1000;
    const sortedLatencies = latencies.sort((left, right) => left - right);
    const p50Ms = percentile(sortedLatencies, 0.50);
    const p95Ms = percentile(sortedLatencies, 0.95);
    const p99Ms = percentile(sortedLatencies, 0.99);
    const requestsPerSecond = completed / elapsedSeconds;

    const result = {
      scope: 'synthetic loopback benchmark; not production telemetry',
      workload: { concurrency, durationMs, routes },
      completed,
      errors,
      requestsPerSecond: Number(requestsPerSecond.toFixed(2)),
      latencyMs: {
        p50: Number(p50Ms.toFixed(2)),
        p95: Number(p95Ms.toFixed(2)),
        p99: Number(p99Ms.toFixed(2)),
      },
      guardrails: { maxErrors: 0, maxP95Ms },
    };
    console.log(JSON.stringify(result, null, 2));

    if (errors > 0 || p95Ms > maxP95Ms) {
      throw new Error('HTTP benchmark exceeded its CI guardrails');
    }
  } finally {
    await stopServer(child);
  }
}

benchmark().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
