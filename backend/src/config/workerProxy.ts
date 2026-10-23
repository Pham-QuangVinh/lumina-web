import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

export interface WorkerProxyConfig { origin: string; secret: string; }

export function readWorkerProxyConfig(env: NodeJS.ProcessEnv = process.env): WorkerProxyConfig | undefined {
  if (!env.WORKER_ORIGIN && !env.WORKER_PROXY_SECRET) return;
  if (!env.WORKER_ORIGIN || !/^[A-Za-z0-9_-]{32,128}$/.test(env.WORKER_PROXY_SECRET || '')) {
    throw new Error('Worker proxy requires WORKER_ORIGIN and a 32–128 character WORKER_PROXY_SECRET.');
  }
  const url = new URL(env.WORKER_ORIGIN);
  if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(url.hostname) ||
      url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('WORKER_ORIGIN must be an exact HTTPS workers.dev origin.');
  }
  return Object.freeze({ origin: url.origin, secret: env.WORKER_PROXY_SECRET! });
}

// Only this authenticated proxy context may change the browser origin. Never
// trust Forwarded/X-Forwarded-Host/Origin headers on their own.
export function workerProxyContext(request: Request, config?: WorkerProxyConfig) {
  const origin = request.headers.get('x-lumina-proxy-origin');
  const secret = request.headers.get('x-lumina-proxy-secret');
  if (!origin && !secret) return;
  if (!config || origin !== config.origin || !secret || secret.length !== config.secret.length ||
      !timingSafeEqual(Buffer.from(secret), Buffer.from(config.secret))) throw new Error('Untrusted Worker proxy');
  const clientIp = request.headers.get('x-lumina-proxy-client-ip');
  return { origin: config.origin, clientIp: clientIp && isIP(clientIp) ? clientIp : undefined };
}
