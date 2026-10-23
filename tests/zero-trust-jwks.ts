import assert from 'node:assert/strict';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createAccessKeyResolver, verifyAccessJWT, ZeroTrustAccessError } from '../backend/src/middleware/zeroTrustAccess';

const config = { teamDomain: 'https://test-team.cloudflareaccess.com', audience: 'test-app-aud' };
const keys = await generateKeyPair('RS256');
const nextKeys = await generateKeyPair('RS256');
let publicKeys = [{ ...await exportJWK(keys.publicKey), kid: 'key-1', alg: 'RS256', use: 'sig' }];
let fetches = 0;
const resolver = createAccessKeyResolver(config, async (url, init) => {
  assert.equal(String(url), config.teamDomain + '/cdn-cgi/access/certs');
  assert.equal(init?.redirect, 'error');
  assert.ok(init?.signal, 'JWKS fetch must have a timeout signal');
  fetches++;
  return Response.json({ keys: publicKeys });
});
let checks = 0;
async function sign(overrides: Record<string, unknown> = {}, key = keys.privateKey, kid = 'key-1') {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ iss: config.teamDomain, aud: config.audience, sub: 'cf-user', email: 'staff@example.com', iat: now, exp: now + 300, ...overrides })
    .setProtectedHeader({ alg: 'RS256', kid }).sign(key);
}
const valid = await sign();
assert.equal((await verifyAccessJWT(valid, config, resolver)).email, 'staff@example.com'); checks++;
await verifyAccessJWT(valid, config, resolver);
assert.equal(fetches, 1, 'Repeated validation should reuse cached JWKS'); checks++;
for (const overrides of [
  { iss: 'https://attacker.example' }, { aud: 'other-app' }, { sub: '' },
  { exp: 1 }, { nbf: Math.floor(Date.now() / 1000) + 600 },
  { iat: Math.floor(Date.now() / 1000) + 600 }, { iat: 'bad-date' }, { exp: undefined },
  { exp: Math.floor(Date.now() / 1000) + 50, iat: Math.floor(Date.now() / 1000) + 60 }
]) {
  const token = await sign(overrides);
  await assert.rejects(() => verifyAccessJWT(token, config, resolver), ZeroTrustAccessError); checks++;
}
const forged = await sign({}, nextKeys.privateKey);
await assert.rejects(() => verifyAccessJWT(forged, config, resolver), ZeroTrustAccessError); checks++;
const symmetric = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).sign(new Uint8Array(32));
await assert.rejects(() => verifyAccessJWT(symmetric, config, resolver), ZeroTrustAccessError); checks++;
const unsigned = Buffer.from('{"alg":"none"}').toString('base64url') + '.' + Buffer.from('{}').toString('base64url') + '.';
await assert.rejects(() => verifyAccessJWT(unsigned, config, resolver), ZeroTrustAccessError); checks++;

// Exercise the same remote resolver after a published-key rotation, without a network.
publicKeys = [{ ...await exportJWK(nextKeys.publicKey), kid: 'key-2', alg: 'RS256', use: 'sig' }];
await resolver.reload();
assert.equal((await verifyAccessJWT(await sign({}, nextKeys.privateKey, 'key-2'), config, resolver)).subject, 'cf-user'); checks++;
await assert.rejects(() => verifyAccessJWT(valid, config, resolver), ZeroTrustAccessError); checks++;
for (const fetcher of [
  async () => new Response('unavailable', { status: 503 }),
  async () => { throw new TypeError('network unavailable'); }
]) {
  const unavailable = createAccessKeyResolver(config, fetcher);
  await assert.rejects(() => verifyAccessJWT(valid, config, unavailable), (e: unknown) => e instanceof ZeroTrustAccessError && e.code === 'IAP_UNAVAILABLE'); checks++;
}
console.log(`RESULT: ${checks} offline JWKS/Cloudflare JWT checks PASSED`);
