// Reproducible, local evidence. Never reads .env or contacts Cloudflare/cloud DB.
import { spawn } from 'node:child_process';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const evidenceDir = path.resolve('docs/zero-trust/evidence/2026-10-23');
await mkdir(evidenceDir, { recursive: true });
const manifest = { startedAt: new Date().toISOString(), timeZone: 'Asia/Saigon', node: process.version, platform: process.platform,
  scope: 'Local code, mock JWKS and disposable PGlite. No live Cloudflare/Vercel verification.', checks: [], sha256: {} };
const unitTests = ['access','policy','gate','jwks','routing','security','client','worker'];
const commands = [
  ['typecheck', ['node_modules/typescript/bin/tsc', '--noEmit']],
  ['build', ['node_modules/vite/bin/vite.js', 'build', '--config', 'frontend/vite.config.ts']],
  ...unitTests.map(name => ['zero-trust-' + name, ['--import', 'tsx', `tests/zero-trust-${name}.ts`]]),
  ['zero-trust-ui', ['--import', 'tsx', 'tests/zero-trust-ui.tsx']],
  ['embedded', ['--import', 'tsx', 'tests/embedded.ts']],
  ...['shopping','storefront','navigation'].map(name => [name, ['--import', 'tsx', `tests/${name}.tsx`]]),
  ['request-url', ['--import', 'tsx', 'tests/request-url.ts']]
];
for (const [name, args] of commands) {
  const startedAt = new Date().toISOString();
  const env = { ...process.env, DOTENV_CONFIG_PATH: '.lumina-offline-no-env', NODE_ENV: 'test', ZERO_TRUST_ENABLED: 'false' };
  delete env.VERCEL_ENV;
  const child = spawn(process.execPath, args, { env, stdio: ['ignore','pipe','pipe'], windowsHide: true });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const exitCode = await new Promise(resolve => {
    child.on('error', error => { output += String(error); resolve(1); });
    child.on('exit', code => resolve(code ?? 1));
  });
  const log = name + '.txt';
  await writeFile(path.join(evidenceDir, log), output, 'utf8');
  manifest.checks.push({ name, command: ['node', ...args], startedAt, finishedAt: new Date().toISOString(), exitCode, log });
  console.log(`${name}: ${exitCode === 0 ? 'PASS' : 'FAIL'}${exitCode ? '\n' + output.slice(-4000) : ''}`);
  if (exitCode) { process.exitCode = 1; break; }
}
const sources = ['package.json','package-lock.json','tsconfig.json','vercel.json','api/index.ts','shared/zeroTrust.ts',
  'backend/src/config/workerProxy.ts','cloudflare/lumina-zt-demo/worker.mjs','cloudflare/lumina-zt-demo/wrangler.jsonc','scripts/setup-worker-proxy.mjs',
  'backend/src/config/zeroTrust.ts','backend/src/config/zeroTrustPolicy.ts','backend/src/config/runtime.ts','backend/src/config/apiPath.ts',
  'backend/src/config/vercelRequest.ts','backend/src/config/requestUrl.ts','backend/src/middleware/zeroTrustAccess.ts',
  'backend/src/middleware/zeroTrustGate.ts','backend/src/middleware/security.ts','backend/src/middleware/sessionToken.ts',
  'backend/src/models/zeroTrustModel.ts','backend/src/controllers/apiController.ts','backend/src/app.ts','backend/src/server.ts',
  'frontend/src/App.tsx','frontend/src/lib/client.ts','frontend/vite.config.ts','scripts/zero-trust-evidence.mjs',
  ...(await readdir('tests')).filter(file => /^zero-trust-.*\.tsx?$/.test(file)).map(file => 'tests/' + file)];
for (const file of sources) manifest.sha256[file] = createHash('sha256').update(await readFile(file)).digest('hex');
manifest.finishedAt = new Date().toISOString();
manifest.passed = manifest.checks.length === commands.length && manifest.checks.every(check => check.exitCode === 0);
await writeFile(path.join(evidenceDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
