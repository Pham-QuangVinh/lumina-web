// Security helpers are exercised without connecting to PostgreSQL.
import assert from 'node:assert/strict';
process.env.DOTENV_CONFIG_PATH = '.lumina-offline-no-env';
process.env.NODE_ENV = 'test'; delete process.env.VERCEL_ENV;
process.env.ZERO_TRUST_ENABLED = 'false';
process.env.DATABASE_URL = 'postgresql://offline:offline@127.0.0.1:1/offline';
process.env.DATABASE_SSL = 'false';
process.env.APP_ORIGIN = 'https://lumina.test';
const { assertRequestAccess, authorize, csrf, AppError } = await import('../backend/src/middleware/security');
const { pool } = await import('../backend/src/models/database');
let connects = 0, checks = 0;
pool.connect = (() => { connects++; throw new Error('Offline test must not connect to DB'); }) as typeof pool.connect;
const employee = { id: 2, email: 'staff@example.com', role: 'Employee', csrf: 'csrf-token', permissions: ['product.view', 'inventory.view'] };
const gate = { allowed: true, enforced: true, policy: { scope: 'SHARED' as const, iap: 'CONDITIONAL' as const },
  session: employee, identity: { issuer: 'https://team.cloudflareaccess.com', subject: 'cf-user', audience: 'app', email: employee.email } };
const req = (route: string, method = 'GET', headers = {}) => new Request('https://lumina.test/api/' + route, { method, headers });
assertRequestAccess(req('products'), employee, gate); checks++;
for (const user of [null, { ...employee, id: 3 }, { ...employee, email: 'other@example.com' }, { ...employee, role: 'Admin' }]) {
  assert.throws(() => assertRequestAccess(req('products'), user, gate), AppError); checks++;
}
assert.throws(() => assertRequestAccess(req('products'), employee, { ...gate, identity: undefined }), AppError); checks++;
assert.throws(() => assertRequestAccess(req('reports'), employee, gate), (e: unknown) => e instanceof AppError && e.status === 403); checks++;
for (const [user, permission] of [
  [{ ...employee, role: 'Unknown' }, 'product.view'], [{ ...employee, role: 'Guest', permissions: ['inventory.view'] }, 'inventory.view'],
  [{ ...employee, permissions: ['role.manage'] }, 'role.manage']
] as const) { assert.throws(() => authorize(user, permission), AppError); checks++; }
csrf(req('profile', 'PUT', { Origin: 'https://lumina.test', 'X-CSRF-Token': employee.csrf }), employee); checks++;
for (const headers of [{ Origin: 'https://evil.example', 'X-CSRF-Token': employee.csrf }, { 'X-CSRF-Token': 'wrong' }, {}]) {
  assert.throws(() => csrf(req('profile', 'PUT', headers), employee), AppError); checks++;
}
assert.equal(connects, 0); checks++;
await pool.end();
console.log(`RESULT: ${checks} offline IAP/session/RBAC/CSRF checks PASSED`);
