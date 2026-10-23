// Prepare ignored deployment inputs without changing .env or printing a secret.
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { parse } from 'dotenv';

const workerFile = 'cloudflare/lumina-zt-demo/.dev.vars';
const vercelFile = '.env.worker-vercel.local';
async function readOptional(file) {
  try { return await readFile(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
}
const workerText = await readOptional(workerFile);
const vercelText = await readOptional(vercelFile);
const worker = parse(workerText), vercel = parse(vercelText);
for (const env of [worker, vercel]) {
  if (env.WORKER_PROXY_SECRET && !/^[A-Za-z0-9_-]{32,128}$/.test(env.WORKER_PROXY_SECRET)) throw new Error('Existing proxy secret is invalid; resolve locally before continuing.');
}
if (worker.WORKER_PROXY_SECRET && vercel.WORKER_PROXY_SECRET && worker.WORKER_PROXY_SECRET !== vercel.WORKER_PROXY_SECRET) throw new Error('Worker/Vercel proxy secrets differ; resolve locally before continuing.');
const secret = worker.WORKER_PROXY_SECRET || vercel.WORKER_PROXY_SECRET || randomBytes(32).toString('base64url');
const local = parse(await readOptional('.env'));
if (!worker.WORKER_PROXY_SECRET) await writeFile(workerFile, workerText + (workerText && !workerText.endsWith('\n') ? '\n' : '') + `WORKER_PROXY_SECRET=${secret}\n`, { mode:0o600 });
if (!vercelText) await writeFile(vercelFile, [
  '# Import these values into Vercel Production. Keep existing DB/Storage variables.',
  'NODE_ENV=production', 'APP_ORIGIN=https://lumina-web-wine.vercel.app', 'ZERO_TRUST_ENABLED=true',
  `CF_ACCESS_TEAM_DOMAIN=${local.CF_ACCESS_TEAM_DOMAIN || 'https://lumina-zt-lab.cloudflareaccess.com'}`,
  `CF_ACCESS_AUD=${local.CF_ACCESS_AUD || ''}`,
  'WORKER_ORIGIN=https://lumina-zt-demo.phamquangvinh26122005.workers.dev',
  `WORKER_PROXY_SECRET=${secret}`, ''
].join('\n'), { mode:0o600 });
else if (!vercel.WORKER_PROXY_SECRET) await writeFile(vercelFile, vercelText + (vercelText.endsWith('\n') ? '' : '\n') + `WORKER_PROXY_SECRET=${secret}\n`, { mode:0o600 });
console.log(`Prepared ${workerFile} and ${vercelFile}. Existing secrets preserved; no secret printed. .env unchanged.`);
