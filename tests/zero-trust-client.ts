import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
const dom = new JSDOM('', { url: 'https://lumina.test/workspace' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document });
const { api, setCsrf, setWorkspaceApi, APIError } = await import('../frontend/src/lib/client');
let checks = 0, calls = 0;
const errors: string[] = [];
window.addEventListener('lumina:access-error', (e: Event) => errors.push((e as CustomEvent).detail.code));
setCsrf('csrf-test'); setWorkspaceApi(true);
const image = '/api/media/' + 'a'.repeat(64) + '.png';
globalThis.fetch = async (url, options) => {
  calls++;
  assert.equal(url, '/workspace/api/profile');
  assert.equal(options.credentials, 'same-origin');
  assert.equal(options.redirect, 'manual');
  assert.equal(options.cache, 'no-store');
  assert.equal((options.headers as any)['X-CSRF-Token'], 'csrf-test');
  assert.equal(JSON.parse(options.body as string).avatar, image);
  return Response.json({ avatar: image });
};
assert.equal((await api('profile', 'PUT', { avatar: '/workspace' + image })).avatar, '/workspace' + image); checks++;
for (const path of ['bootstrap', 'auth/login', 'auth/logout', 'store/products']) {
  globalThis.fetch = async url => { assert.equal(url, '/api/' + path); return Response.json({ ok: true }); };
  await api(path); checks++;
}
for (const [response, code, status] of [
  [new Response('', { status: 302, headers: { Location: 'https://untrusted.example' } }), 'IAP_REQUIRED', 403],
  [new Response('<html>Cloudflare login</html>', { headers: { 'Content-Type': 'text/html' } }), 'IAP_REQUIRED', 403],
  [Response.json({ error: 'expired', code: 'IAP_TOKEN_INVALID' }, { status: 403 }), 'IAP_TOKEN_INVALID', 403],
  [Response.json({ error: 'wrong identity', code: 'IAP_IDENTITY_MISMATCH' }, { status: 403 }), 'IAP_IDENTITY_MISMATCH', 403],
  [Response.json({ error: 'no session', code: 'SESSION_EXPIRED' }, { status: 401 }), 'SESSION_EXPIRED', 401],
  [Response.json({ error: 'wrong csrf', code: 'CSRF_INVALID' }, { status: 403 }), 'CSRF_INVALID', 403],
  [Response.json({ error: 'RBAC forbidden' }, { status: 403 }), undefined, 403]
] as [Response, string | undefined, number][]) {
  globalThis.fetch = async () => { calls++; return response; };
  const before = calls, beforeEvents = errors.length;
  await assert.rejects(() => api('products', 'POST', {}), (e: unknown) => e instanceof APIError && e.code === code && e.status === status);
  assert.equal(calls, before + 1, 'Never replay writes automatically');
  assert.equal(errors.length - beforeEvents, code?.startsWith('IAP_') ? 1 : 0); checks++;
}
globalThis.fetch = async () => { throw new TypeError('network'); };
await assert.rejects(() => api('products'), (e: unknown) => e instanceof APIError && e.code === 'NETWORK_ERROR'); checks++;
let finish!: (response: Response) => void;
globalThis.fetch = async () => new Promise<Response>(resolve => { finish = resolve; });
const pending = api('products');
const beforeEvents = errors.length;
setWorkspaceApi(false);
finish(Response.json({ error: 'old failure', code: 'IAP_REQUIRED' }, { status: 403 }));
await assert.rejects(() => pending, APIError);
assert.equal(errors.length, beforeEvents, 'Old staff requests cannot affect a new session'); checks++;
for (const path of ['https://evil.example', '../profile', 'products/../../users', 'products\\users']) {
  await assert.rejects(() => api(path), APIError); checks++;
}
assert.equal(window.location.href, 'https://lumina.test/workspace', 'API client must never redirect automatically'); checks++;
dom.window.close();
console.log(`RESULT: ${checks} offline frontend API/Access checks PASSED`);
