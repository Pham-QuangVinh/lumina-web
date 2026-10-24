// Only loaded by the disposable PGlite harness; never uses .env/cloud services.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPair, SignJWT } from 'jose';
import sharp from 'sharp';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
if (!process.env.TEST_DATABASE_URL || !/^lumina_test(?:_[a-z0-9]+)?$/.test(new URL(process.env.TEST_DATABASE_URL).pathname.slice(1))) throw new Error('Disposable test database required');
process.env.ZERO_TRUST_ENABLED = 'true';
process.env.CF_ACCESS_TEAM_DOMAIN = 'https://lumina-zt-lab.cloudflareaccess.com';
process.env.CF_ACCESS_AUD = 'lumina-zero-trust-test-audience';
process.env.WORKER_ORIGIN = 'https://lumina-zt-demo.phamquangvinh26122005.workers.dev';
process.env.WORKER_PROXY_SECRET = 'offline-worker-secret-'.repeat(3);
process.env.DEMO_MODE = 'true';
process.env.DEMO_PASSWORD = 'ZeroTrust-Test!12345';
const uploadDir = await mkdtemp(path.join(tmpdir(), 'lumina-zero-trust-'));
process.env.UPLOADS_DIR = uploadDir;
const { pool, run, one, requestTransaction } = await import('../backend/src/models/database');
const { migrate } = await import('../backend/src/models/migrate');
const { initialize } = await import('../backend/src/services/initializeService');
const { createDispatcher } = await import('../backend/src/app');
const { handle } = await import('../backend/src/routes/apiRoutes');
const { zeroTrustSession } = await import('../backend/src/models/zeroTrustModel');
const keys = await generateKeyPair('RS256');
const attacker = await generateKeyPair('RS256');
let transactionCalls = 0, controllerCalls = 0, passed = 0;
const queries: string[] = [];
const observed = new WeakSet();
pool.on('acquire', client => {
  if (observed.has(client)) return;
  observed.add(client);
  const query = client.query.bind(client);
  client.query = ((...args: any[]) => {
    queries.push(typeof args[0] === 'string' ? args[0] : args[0].text);
    return query(...args);
  }) as typeof client.query;
});
const dispatch = createDispatcher({
  keyResolver: async () => keys.publicKey,
  transaction: async (req, callback) => { transactionCalls++; return requestTransaction(req, callback); },
  handler: async (req, gate) => { controllerCalls++; return handle(req, gate); }
});
type Session = { cookie: string; csrf: string; id: number; email: string };
async function jwt(email?: string, privateKey = keys.privateKey) {
  return new SignJWT(email ? { email } : {}).setProtectedHeader({ alg: 'RS256' })
    .setIssuer(process.env.CF_ACCESS_TEAM_DOMAIN).setAudience(process.env.CF_ACCESS_AUD)
    .setSubject('test-access-user').setIssuedAt().setExpirationTime('5m').sign(privateKey);
}
function request(route: string, session?: Session, token?: string, method = 'GET', data?: unknown, extra: Record<string, string> = {}) {
  const form = data instanceof FormData;
  return new Request('http://localhost:3000/api/' + route, {
    method, headers: { ...(form ? {} : { 'Content-Type': 'application/json' }),
      ...(session ? { Cookie: session.cookie, 'X-CSRF-Token': session.csrf } : {}),
      ...(token ? { 'Cf-Access-Jwt-Assertion': token } : {}), ...extra },
    ...(data === undefined ? {} : { body: form ? data : JSON.stringify(data) })
  });
}
async function call(req: Request, expected = 200) {
  const response = await dispatch(req, 'zero-trust-test');
  assert.equal(response.status, expected, req.url + ': ' + await response.clone().text());
  assert.ok(response.headers.get('X-Request-ID'));
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  passed++;
  return response;
}
async function blocked(req: Request, status = 403, noLookup = false) {
  const before = [transactionCalls, controllerCalls];
  queries.length = 0;
  await call(req, status);
  assert.deepEqual([transactionCalls, controllerCalls], before, 'Rejected request must not enter transaction/controller');
  // Match SQL verbs, not column names such as deleted_at inside a SELECT.
  assert.ok(!queries.some(q => /^\s*(?:BEGIN|INSERT|UPDATE|DELETE)\b/i.test(q)), 'Rejected request must not begin a transaction or write');
  if (noLookup) assert.equal(queries.length, 0, 'Missing/invalid JWT must fail before any DB query');
  assert.equal(req.bodyUsed, false, 'Rejected request must not consume its body');
}
async function login(name: string): Promise<Session> {
  const response = await call(request('auth/login', undefined, undefined, 'POST', { login: name, password: process.env.DEMO_PASSWORD }));
  const cookie = response.headers.get('Set-Cookie')!.split(';')[0];
  const boot = await call(new Request('http://localhost:3000/api/bootstrap', { headers: { Cookie: cookie } }));
  const { user } = await boot.json();
  return { cookie, csrf: user.csrf, id: user.id, email: user.email };
}
try {
  await migrate(); await initialize();
  const admin = await login('admin'), employee = await login('employee01'), guest = await login('guest01'), other = await login('guest02');
  const adminJWT = await jwt(admin.email), employeeJWT = await jwt(employee.email);
  const wrongJWT = await jwt('other@example.com'), noEmailJWT = await jwt();
  const badSignature = await jwt(admin.email, attacker.privateKey);
  const { createWorkerProxy } = await import('../cloudflare/lumina-zt-demo/worker.mjs');
  const workerEnv = { PUBLIC_ORIGIN:process.env.WORKER_ORIGIN, VERCEL_ORIGIN:'https://lumina-web-wine.vercel.app', WORKER_PROXY_SECRET:process.env.WORKER_PROXY_SECRET };
  const proxy = createWorkerProxy(async (target: string, init: RequestInit) => {
    const transport = new URL(target); transport.protocol='http:'; transport.host='localhost:3000';
    return dispatch(new Request(transport,init),'worker-edge-ip');
  });
  const throughWorker = async (route: string, method='GET', body?:unknown, session?:Session, token=adminJWT, extra={}) => {
    return proxy.fetch(new Request(workerEnv.PUBLIC_ORIGIN + route,{method,
      headers:{Origin:workerEnv.PUBLIC_ORIGIN,'Cf-Access-Jwt-Assertion':token,'CF-Connecting-IP':'203.0.113.5','Content-Type':'application/json',
        ...(session?{Cookie:session.cookie,'X-CSRF-Token':session.csrf}:{}),...extra},
      ...(body===undefined?{}:{body:JSON.stringify(body)})}),workerEnv);
  };
  const workerLogin = await throughWorker('/api/auth/login','POST',{login:'admin',password:process.env.DEMO_PASSWORD});
  assert.equal(workerLogin.status,200); passed++;
  const cookie = workerLogin.headers.get('Set-Cookie')!;
  assert.ok(cookie.includes('Secure')); assert.ok(cookie.includes('HttpOnly')); assert.ok(!cookie.includes('Domain='));
  const workerAdmin = {...admin,cookie:cookie.split(';')[0]};
  const workerBootstrap = await throughWorker('/api/bootstrap','GET',undefined,workerAdmin);
  assert.equal(workerBootstrap.status,200); workerAdmin.csrf=(await workerBootstrap.json()).user.csrf; passed++;
  const workerVerified = await throughWorker('/workspace/api/zero-trust/verify','GET',undefined,workerAdmin);
  assert.equal(workerVerified.status,200); assert.equal((await workerVerified.json()).authenticated,true); passed++;
  const workerUpdate = await throughWorker('/workspace/api/profile','PUT',{name:'Proxy Admin',phone:'0901234567',email:admin.email},workerAdmin);
  assert.equal(workerUpdate.status,200,await workerUpdate.clone().text()); passed++;
  assert.equal((await one("SELECT ip FROM activity_logs WHERE user_id=? AND action='UPDATE_PROFILE' ORDER BY id DESC LIMIT 1",admin.id)).ip,'203.0.113.5');
  assert.equal((await throughWorker('/workspace/api/profile','PUT',{name:'Proxy Admin',phone:'0901234567',email:admin.email},workerAdmin,adminJWT,{Origin:'https://evil.test'})).status,403); passed++;
  assert.equal((await throughWorker('/workspace/api/profile','PUT',{name:'Proxy Admin',phone:'0901234567',email:admin.email},workerAdmin,adminJWT,{'X-CSRF-Token':'wrong'})).status,403); passed++;
  const beforeProxyDeny=[transactionCalls,controllerCalls]; queries.length=0;
  assert.equal((await throughWorker('/workspace/api/inventory','GET',undefined,workerAdmin,'invalid-jwt')).status,403); passed++;
  assert.deepEqual([transactionCalls,controllerCalls],beforeProxyDeny); assert.equal(queries.length,0);
  for (const secret of ['wrong','']) await blocked(request('bootstrap',undefined,undefined,'GET',undefined,{
    'X-Lumina-Proxy-Origin':workerEnv.PUBLIC_ORIGIN,'X-Lumina-Proxy-Secret':secret
  }),403,true);
  const workspaceRequest = (route: string, session?: Session, token?: string) => {
    const req = request(route, session, token);
    return new Request(req.url.replace('/api/', '/workspace/api/'), req);
  };
  for (const route of ['bootstrap', 'profile', 'dashboard', 'products', 'zero-trust/verify']) {
    await blocked(workspaceRequest(route, admin), 403, true);
    await blocked(workspaceRequest(route, guest, adminJWT));
    await call(workspaceRequest(route, admin, adminJWT));
  }
  await blocked(request('zero-trust/verify', admin), 403, true);
  const verified = await (await call(workspaceRequest('zero-trust/verify', employee, employeeJWT))).json();
  assert.equal(verified.authenticated, true);
  assert.equal(verified.role, 'Employee');
  assert.equal(verified.email, undefined);
  await call(request('store/products'));
  for (const route of ['inventory', 'orders', 'roles', 'reports', 'users']) {
    await blocked(request(route, admin), 403, true);
    await blocked(request(route, admin, 'invalid-jwt'), 403, true);
  }
  await blocked(request('users', admin, badSignature), 403, true);
  await blocked(request('unknown'), 403, true);
  await blocked(request('users', admin, undefined, 'DELETE', {}), 403, true);
  await blocked(request('inventory', admin, undefined, 'POST', {}), 403, true);
  for (const [route, method] of [
    ['dashboard', 'GET'], ['products', 'GET'], ['products/1', 'GET'], ['upload', 'POST'],
    ['notifications', 'GET'], ['notifications/1/read', 'POST'], ['search', 'GET'], ['media/' + 'a'.repeat(64) + '.png', 'GET']
  ]) {
    await blocked(request(route, employee, undefined, method, method === 'POST' ? {} : undefined));
    await blocked(request(route, admin, undefined, method, method === 'POST' ? {} : undefined));
    await blocked(request(route, undefined, undefined, method), 401, true);
  }
  await blocked(request('dashboard', admin, undefined, 'GET', undefined, {
    'Cf-Access-Authenticated-User-Email': admin.email, 'X-Role': 'Guest', 'X-Lumina-Client-IP': 'trusted'
  }));
  await blocked(request('inventory', admin, wrongJWT));
  await blocked(request('inventory', admin, noEmailJWT));
  await blocked(request('inventory', guest, adminJWT));
  await blocked(request('inventory', undefined, adminJWT), 401, true);
  await blocked(request('dashboard', employee, wrongJWT));
  await blocked(request('dashboard', guest, 'invalid-jwt'), 403, true);
  await call(request('inventory', admin, adminJWT));
  await call(request('inventory', employee, employeeJWT));
  await call(request('reports', employee, employeeJWT), 403); // IAP never replaces RBAC.
  await call(request('inventory', admin, adminJWT, 'POST', {}), 422); // CSRF passed; validation still runs.
  await call(request('inventory', admin, adminJWT, 'POST', {}, { 'X-CSRF-Token': 'wrong' }), 403);
  await call(request('dashboard', guest));
  await call(request('dashboard', employee, employeeJWT));
  const products = await (await call(request('products', guest))).json();
  assert.ok(products.length);
  assert.ok(products.every(p => p.status === 'Active' && p.cost === undefined && p.supplier_id === undefined && p.stock === undefined));
  const internalProducts = await (await call(request('products', admin, adminJWT))).json();
  assert.ok(internalProducts.some(p => p.cost !== undefined));

  const own = await run("INSERT INTO notifications(title,message,audience,target_user_id) VALUES('Own','private','Guest',?)", guest.id);
  const theirs = await run("INSERT INTO notifications(title,message,audience,target_user_id) VALUES('Other','private','Guest',?)", other.id);
  const ownId = own.meta.last_row_id, otherId = theirs.meta.last_row_id;
  const notices = await (await call(request('notifications', guest))).json();
  assert.ok(notices.some(n => n.id === ownId)); assert.ok(!notices.some(n => n.id === otherId));
  await call(request(`notifications/${ownId}/read`, guest, undefined, 'POST', {}));
  await call(request(`notifications/${otherId}/read`, guest, undefined, 'POST', {}), 404);
  await blocked(request('notifications', guest, undefined, 'POST', { title: 'unauthorized' }), 403, true);

  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer();
  const form = new FormData(); form.append('file', new File([png], 'test.png', { type: 'image/png' }));
  const upload = await (await call(request('upload', guest, undefined, 'POST', form))).json();
  await call(request(upload.url.slice(5), guest));
  await call(request(upload.url.slice(5), other), 404);
  await blocked(request('upload', employee, undefined, 'POST', form));
  await call(request('upload', employee, employeeJWT, 'POST', form));

  // Every lookup must reflect expiration, revocation, status and role changes.
  await run('UPDATE sessions SET expires_at=0 WHERE user_id=?', other.id);
  await blocked(request('products', other), 401);
  await run("UPDATE users SET status='Disabled' WHERE id=?", guest.id);
  await blocked(request('products', guest), 401);
  await run("UPDATE users SET status='Active' WHERE id=?", guest.id);
  await run('INSERT INTO user_roles(user_id,role_id) VALUES(?,2)', guest.id);
  await blocked(request('products', guest), 401);
  await run('DELETE FROM user_roles WHERE user_id=? AND role_id=2', guest.id);

  // Revoke/promote a session after preflight, immediately before the real BEGIN.
  const raceDispatch = createDispatcher({
    transaction: async (req, callback) => {
      await run('UPDATE user_roles SET role_id=2 WHERE user_id=?', guest.id);
      return requestTransaction(req, callback);
    }
  });
  const raced = await raceDispatch(request('products', guest), 'race-test');
  assert.equal(raced.status, 403); passed++;
  await run('UPDATE user_roles SET role_id=3 WHERE user_id=?', guest.id);
  assert.equal((await zeroTrustSession(request('products', guest))).role, 'Guest');

  // Deleting through the protected admin API revokes both gate and controller access.
  await call(request('users/' + guest.id, admin, adminJWT, 'DELETE'));
  await blocked(request('products', guest), 401);
  await call(request('profile', guest), 401);
  assert.equal(await zeroTrustSession(request('products', guest)), null);

  // Verify actual runtime startup, with an isolated env and no network connection.
  for (const enabled of [undefined, 'false', 'TRUE', 'true']) {
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production', DEMO_MODE: 'false', DATABASE_SSL: 'true',
      APP_ORIGIN: 'https://lumina.test', SUPABASE_URL: 'https://example.supabase.co', SUPABASE_STORAGE_KEY: 'unused-test' };
    if (enabled === undefined) delete env.ZERO_TRUST_ENABLED;
    else env.ZERO_TRUST_ENABLED = enabled;
    const startup = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', "await import('./backend/src/config/runtime.ts')"], { env, encoding: 'utf8' });
    assert.ifError(startup.error);
    assert.equal(startup.status === 0, enabled === 'true', startup.stderr);
    if (enabled !== 'true') assert.match(startup.stderr, /ZERO_TRUST_ENABLED/);
    passed++;
  }
  assert.equal((await one('SELECT COUNT(*) n FROM uploaded_media')).n, 2);
  console.log(`RESULT: ${passed} Zero Trust dispatch/integration checks PASSED`);
} finally {
  await pool.end();
  assert.equal(path.dirname(path.resolve(uploadDir)), path.resolve(tmpdir()));
  assert.ok(path.basename(uploadDir).startsWith('lumina-zero-trust-'));
  await rm(uploadDir, { recursive: true, force: true });
}
