
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { readZeroTrustConfig } from '../backend/src/config/zeroTrust.js';

import {
  checkZeroTrustGate, checkZeroTrustSession, executeAfterZeroTrustGate,
  type GateSession
} from '../backend/src/middleware/zeroTrustGate.js';

const config = {
  enabled: true,
  teamDomain: 'https://lumina-zt-lab.cloudflareaccess.com',
  audience: 'lumina-zero-trust-test-audience'
};

let passed = 0;

async function check(
  name: string,
  method: string,
  pathname: string,
  token: string | undefined,
  expected: {
    allowed: boolean;
    status?: number;
  },
  overrides: Partial<typeof config> = {}
) {
  const result = await checkZeroTrustGate(
    method,
    pathname,
    token,
    { ...config, ...overrides }
  );

  assert.equal(
    result.allowed,
    expected.allowed,
    `${name}: allowed`
  );

  if (expected.status !== undefined) {
    assert.equal(
      result.status,
      expected.status,
      `${name}: HTTP status`
    );
  }

  console.log(`PASS - ${name}`);
  passed++;
}

// GATE-01: Public storefront is accessible.
await check(
  'GATE-01 Public storefront allowed',
  'GET',
  '/api/store/products',
  undefined,
  { allowed: true }
);

// GATE-02: Customer login is not blocked by IAP.
await check(
  'GATE-02 Customer login allowed',
  'POST',
  '/api/auth/login',
  undefined,
  { allowed: true }
);

// GATE-03: Checkout is an account route.
await check(
  'GATE-03 Checkout passed to application auth',
  'POST',
  '/api/checkout',
  undefined,
  { allowed: true }
);

// GATE-04: Inventory requires IAP identity.
await check(
  'GATE-04 Inventory without JWT rejected',
  'GET',
  '/api/inventory',
  undefined,
  { allowed: false, status: 403 }
);

// GATE-05: Role management requires IAP.
await check(
  'GATE-05 Roles without JWT rejected',
  'GET',
  '/api/roles',
  undefined,
  { allowed: false, status: 403 }
);

// GATE-06: Reports require IAP.
await check(
  'GATE-06 Reports without JWT rejected',
  'GET',
  '/api/reports',
  undefined,
  { allowed: false, status: 403 }
);

// GATE-07: Invalid JWT must not grant access.
await check(
  'GATE-07 Malformed JWT rejected',
  'GET',
  '/api/users',
  'not-a-valid-jwt',
  { allowed: false, status: 403 }
);

// GATE-08: Unknown API is denied.
await check(
  'GATE-08 Unknown route denied',
  'GET',
  '/api/unknown',
  undefined,
  { allowed: false, status: 403 }
);

// GATE-09: Unapproved write method is denied.
await check(
  'GATE-09 Invalid inventory method denied',
  'DELETE',
  '/api/inventory',
  undefined,
  { allowed: false, status: 403 }
);

// GATE-10: Missing IAP configuration fails closed.
await check(
  'GATE-10 Missing team domain rejected',
  'GET',
  '/api/orders',
  undefined,
  { allowed: false, status: 503 },
  { teamDomain: undefined }
);

// GATE-11: Missing audience fails closed.
await check(
  'GATE-11 Missing audience rejected',
  'GET',
  '/api/orders',
  undefined,
  { allowed: false, status: 503 },
  { audience: undefined }
);

// GATE-12: Explicitly disabled gate follows current behavior.
await check(
  'GATE-12 Disabled gate passes request through',
  'GET',
  '/api/orders',
  undefined,
  { allowed: true },
  { enabled: false }
);

// A shared API must never silently pass through without resolving its session.
await check(
  'GATE-13 Shared dashboard requires a trusted session resolver',
  'GET',
  '/api/dashboard',
  undefined,
  { allowed: false, status: 503 }
);

// GATE-14: Internal product writes require IAP.
await check(
  'GATE-14 Product creation without JWT rejected',
  'POST',
  '/api/products',
  undefined,
  { allowed: false, status: 403 }
);

const keys = await generateKeyPair('RS256');
const keyResolver = async () => keys.publicKey;
const guest: GateSession = { id: 1, role: 'Guest', email: 'buyer@example.com' };
const employee: GateSession = { id: 2, role: 'Employee', email: 'staff@example.com' };
const admin: GateSession = { id: 3, role: 'Admin', email: 'admin@example.com' };
async function token(email?: string) {
  return new SignJWT(email ? { email } : {}).setProtectedHeader({ alg: 'RS256' })
    .setIssuer(config.teamDomain).setAudience(config.audience).setSubject('access-subject')
    .setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);
}
const staffToken = await token('STAFF@example.com');
const adminToken = await token(admin.email);
const otherToken = await token('someone@example.com');
const noEmailToken = await token();
const shared: [string, string][] = [
  ['GET', '/api/dashboard'], ['GET', '/api/products'], ['GET', '/api/products/1'],
  ['POST', '/api/upload'], ['GET', '/api/notifications'], ['GET', '/api/notifications/1'],
  ['POST', '/api/notifications/1/read'], ['GET', '/api/media/image.png'], ['GET', '/api/search']
];
for (const [method, path] of shared) {
  for (const [session, jwt, expected] of [
    [guest, undefined, 200], [employee, undefined, 403], [admin, undefined, 403],
    [null, undefined, 401], [employee, staffToken, 200], [admin, adminToken, 200],
    [employee, otherToken, 403], [employee, noEmailToken, 403],
    [guest, 'invalid-jwt', 403], [{ ...guest, role: 'Unknown' }, undefined, 403]
  ] as [GateSession | null, string | undefined, number][]) {
    const gate = await checkZeroTrustGate(method, path, jwt, config, { resolveSession: async () => session, keyResolver });
    assert.equal(gate.allowed ? 200 : gate.status, expected, `${method} ${path} ${session?.role} jwt=${Boolean(jwt)}`);
    passed++;
  }
}
for (const [session, jwt, expected] of [
  [employee, staffToken, 200], [admin, adminToken, 200], [guest, staffToken, 403], [null, staffToken, 401]
] as [GateSession | null, string, number][]) {
  const gate = await checkZeroTrustGate('GET', '/api/inventory', jwt, config, { resolveSession: async () => session, keyResolver });
  assert.equal(gate.allowed ? 200 : gate.status, expected);
  passed++;
}
const sharedGuest = await checkZeroTrustGate('GET', '/api/dashboard', undefined, config, { resolveSession: async () => guest });
for (const changed of [null, employee, { ...guest, role: 'Admin' }, { ...guest, email: 'changed@example.com' }]) {
  assert.equal(checkZeroTrustSession(sharedGuest, changed).allowed, false, 'Session changes must fail closed');
  passed++;
}
const failedLookup = await checkZeroTrustGate('GET', '/api/products', undefined, config, {
  resolveSession: async () => { throw new Error('DB unavailable'); }
});
assert.equal(failedLookup.status, 503); passed++;

// Rejecting must not invoke the application callback, even if it would throw.
for (const decision of [{ allowed: false, status: 403, error: 'denied' }, { allowed: false }]) {
  let called = 0;
  const result = await executeAfterZeroTrustGate(decision, (status, error) => ({ status, error }), () => {
    called++; throw new Error('Protected callback executed');
  });
  assert.equal(called, 0); assert.equal(result.status, 403); passed++;
}
let allowedCalls = 0;
assert.equal(await executeAfterZeroTrustGate({ allowed: true }, () => { throw new Error('Unexpected rejection'); }, async () => { allowedCalls++; return 'allowed'; }), 'allowed');
assert.equal(allowedCalls, 1); passed++;
await assert.rejects(() => executeAfterZeroTrustGate({ allowed: true }, () => '', async () => { throw new Error('callback failure'); }), /callback failure/); passed++;

for (const env of [
  { NODE_ENV: 'production' }, { NODE_ENV: 'production', ZERO_TRUST_ENABLED: 'false' },
  { VERCEL_ENV: 'production', ZERO_TRUST_ENABLED: 'false' },
  { ZERO_TRUST_ENABLED: 'TRUE' }, { ZERO_TRUST_ENABLED: '' },
  { NODE_ENV: 'production', ZERO_TRUST_ENABLED: 'true' },
  { ZERO_TRUST_ENABLED: 'true', CF_ACCESS_TEAM_DOMAIN: config.teamDomain, CF_ACCESS_AUD: '  ' },
  { ZERO_TRUST_ENABLED: 'true', CF_ACCESS_TEAM_DOMAIN: 'https://attacker.example', CF_ACCESS_AUD: config.audience }
]) { assert.throws(() => readZeroTrustConfig(env)); passed++; }
assert.equal(readZeroTrustConfig({ NODE_ENV: 'development' }).enabled, false); passed++;
assert.equal(readZeroTrustConfig({ NODE_ENV: 'production', ZERO_TRUST_ENABLED: 'true', CF_ACCESS_TEAM_DOMAIN: config.teamDomain, CF_ACCESS_AUD: config.audience }).enabled, true); passed++;
assert.equal((await checkZeroTrustGate('GET', '/api/store/products', undefined, { enabled: false, production: true })).status, 503); passed++;
console.log(`RESULT: ${passed} Zero Trust Gate checks PASSED`);
