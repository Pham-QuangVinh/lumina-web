import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { vercelRequest } from '../backend/src/config/vercelRequest';
import { canonicalApiPath, isWorkspacePath, mapWorkspaceMedia } from '../shared/zeroTrust';
import { sessionToken } from '../backend/src/middleware/sessionToken';
import { classifyZeroTrustRequest, requiredApiPermission, requiresIap } from '../backend/src/config/zeroTrustPolicy';
import { isCanonicalHost } from '../backend/src/config/requestUrl';

let checks = 0;
const incoming = (query: string) => new Request('https://shop.example/api/index?' + query, { headers: { 'Cf-Access-Authenticated-User-Email': 'fake@example.com' } });
for (const [query, path] of [
  ['path=products', '/api/products'], ['path=workspace/api/products', '/workspace/api/products'],
  ['path=workspace/api/zero-trust/verify', '/workspace/api/zero-trust/verify'],
  ['path=reports&from=2026-01-01&to=2026-10-23', '/api/reports'],
  ['path=workspace/api/search&q=shirt', '/workspace/api/search']
]) {
  const req = vercelRequest(incoming(query));
  assert.equal(new URL(req.url).pathname, path);
  assert.ok(classifyZeroTrustRequest('GET', canonicalApiPath(path)).iap !== 'DENY');
  if (query.includes('q=shirt')) assert.equal(new URL(req.url).searchParams.get('q'), 'shirt');
  checks++;
}
for (const query of [
  '', 'path=products&path=bootstrap', 'path=workspace/api/products&path=bootstrap',
  'path=../bootstrap', 'path=workspace/api/../bootstrap', 'path=auth//login',
  'path=products/../bootstrap', 'path=workspace/api/products/../../../api/bootstrap', 'path=products/./1',
  'path=https://attacker.example', 'path=products%3Fpath=bootstrap', 'path=workspace/api/unknown',
  'path=workspace/api/users/1/extra', 'path=workspace%5Capi%5Cproducts'
]) { assert.throws(() => vercelRequest(incoming(query))); checks++; }
for (const prefix of ['/api/', '/workspace/api/']) {
  for (const resource of ['overview','events','alerts','rules']) {
    const pathname = prefix + 'security-monitoring/' + resource;
    const selector = pathname.startsWith('/workspace/') ? pathname.slice(1) : pathname.slice(5);
    for (const base of [pathname, '/api/index']) {
      const normalized = new URL(vercelRequest(new Request('https://shop.example' + base + '?path=' + selector + '&severity=HIGH&limit=10')).url);
      assert.equal(normalized.pathname, pathname);
      assert.equal(normalized.search, '?severity=HIGH&limit=10'); checks++;
    }
    const direct = new Request('https://shop.example' + pathname + '?severity=HIGH');
    assert.equal(vercelRequest(direct), direct); checks++;
    for (const query of ['path=', 'path=security-monitoring/overview', 'path=' + selector + '&path=' + selector, 'path=../bootstrap', 'path=workspace/api/../users', 'path=%252e%252e/users', 'path=//evil.test', 'path=https://evil.test', 'path=' + selector + '%3Fseverity=HIGH', 'path=' + selector + '%00']) {
      const conflicting = resource === 'overview' && query === 'path=security-monitoring/overview' ? 'path=security-monitoring/rules' : query;
      assert.throws(() => vercelRequest(new Request('https://shop.example' + pathname + '?' + conflicting))); checks++;
    }
    const duplicateFilter = new URL(vercelRequest(new Request('https://shop.example' + pathname + '?path=' + selector + '&severity=HIGH&severity=LOW')).url);
    assert.deepEqual(duplicateFilter.searchParams.getAll('severity'), ['HIGH','LOW']); checks++;
  }
}
for (const [pathname, selector] of [['/api/products','workspace/api/products'],['/workspace/api/products','products'],['/unrelated','products']]) {
  assert.throws(() => vercelRequest(new Request('https://shop.example' + pathname + '?path=' + selector))); checks++;
}
assert.equal(isWorkspacePath('/workspace-evil'), false); checks++;
assert.equal(isWorkspacePath('/workspace/products'), true); checks++;
assert.equal(canonicalApiPath('/workspace-other/api/products'), '/workspace-other/api/products'); checks++;
for (const [host, allowed] of [['shop.example',true],['SHOP.EXAMPLE:443',true],['shop.example.evil',false],['project.vercel.app',false],['shop.example@evil.test',false],['shop.example/path',false]]) {
  assert.equal(isCanonicalHost(host as string, 'https://shop.example'), allowed); checks++;
}
for (const role of ['Admin', 'Employee', 'Guest', 'Unknown', undefined]) {
  assert.equal(requiresIap(classifyZeroTrustRequest('GET', '/api/products'), role), role !== 'Guest'); checks++;
}
for (const [method, route, permission] of [
  ['GET','products','product.view'], ['POST','products','product.create'], ['PUT','products/1','product.edit'],
  ['DELETE','products/1','product.delete'], ['POST','products/1/variants','product.edit'],
  ['GET','inventory/history','inventory.view'], ['POST','inventory','inventory.edit'],
  ['GET','orders','order.view'], ['POST','orders','order.create'], ['PUT','orders/1/items','order.edit'],
  ['POST','notifications/1/read','notification.view'], ['POST','notifications','notification.manage'],
  ['GET','roles','role.manage'], ['GET','reports','report.view'], ['GET','users','user.manage'],
  ['GET','categories','category.view'], ['DELETE','employees/1','employee.manage']
]) { assert.equal(requiredApiPermission(method, '/api/' + route), permission); checks++; }
for (const route of ['products/0', 'users/abc', 'orders/2147483648', 'my-orders/1.5', 'notifications/00/read']) {
  assert.equal(classifyZeroTrustRequest('GET', '/api/' + route).iap, 'DENY'); checks++;
}
const token = 'a'.repeat(64);
for (const [cookie, expected] of [
  [`lumina_session=${token}`, token], [`other=1; lumina_session=${token}; another=2`, token],
  [`lumina_session=${token}junk`, undefined], [`lumina_session=${token}; lumina_session=${'b'.repeat(64)}`, undefined],
  [`lumina_session=${token};lumina_session=${token}`, undefined], ['lumina_session=short', undefined]
]) { assert.equal(sessionToken(new Request('https://shop.example', { headers: { Cookie: cookie } })), expected); checks++; }
const image = '/api/media/' + token + '.png';
assert.deepEqual(mapWorkspaceMedia({ image, rows: [image] }, true), { image: '/workspace' + image, rows: ['/workspace' + image] }); checks++;
assert.deepEqual(mapWorkspaceMedia({ image: '/workspace' + image }, false), { image }); checks++;
const vercel = JSON.parse(await readFile('vercel.json', 'utf8'));
assert.equal(vercel.rewrites[0].source, '/workspace/api/:path*');
assert.equal(vercel.rewrites[0].destination, '/api/index?path=workspace/api/:path*'); checks++;
assert.ok(vercel.headers.some(rule => rule.source === '/workspace/:path*' && rule.headers.some(h => h.key === 'Cache-Control' && h.value === 'no-store'))); checks++;
console.log(`RESULT: ${checks} offline routing/policy/cookie checks PASSED`);
