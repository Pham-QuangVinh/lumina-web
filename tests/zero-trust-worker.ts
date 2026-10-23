import assert from 'node:assert/strict';
import { createWorkerProxy } from '../cloudflare/lumina-zt-demo/worker.mjs';
import { readWorkerProxyConfig, workerProxyContext } from '../backend/src/config/workerProxy';
import { workspaceEntry } from '../shared/zeroTrust';

const env = { VERCEL_ORIGIN:'https://lumina-web-wine.vercel.app',
  PUBLIC_ORIGIN:'https://lumina-zt-demo.phamquangvinh26122005.workers.dev', WORKER_PROXY_SECRET:'w'.repeat(64) };
const config = readWorkerProxyConfig({ WORKER_ORIGIN:env.PUBLIC_ORIGIN, WORKER_PROXY_SECRET:env.WORKER_PROXY_SECRET })!;
let checks = 0, fetches = 0;
let sent: Request;
let upstream = () => new Response('app', { headers:{ 'Content-Type':'text/html', 'Content-Security-Policy':"default-src 'self'" } });
const proxy = createWorkerProxy(async (url: string, init: RequestInit) => {
  fetches++; sent = new Request(url, init); return upstream();
});
function request(path: string, method='GET', headers: Record<string,string>={}, body?:string) {
  return new Request(env.PUBLIC_ORIGIN + path, { method,
    headers:{ 'Cf-Access-Jwt-Assertion':'access-jwt', ...headers }, ...(body === undefined ? {} : {body}) });
}
for (const route of ['/workspace','/workspace/','/workspace/api/zero-trust/verify','/api/bootstrap','/api/store/products','/assets/app.js','/favicon.svg']) {
  const response = await proxy.fetch(request(route), env);
  assert.equal(response.status, 200);
  assert.equal(new URL(sent.url).origin, env.VERCEL_ORIGIN);

  const expectedPath =
    route === '/workspace' || route === '/workspace/'
      ? '/'
      : route;

  assert.equal(new URL(sent.url).pathname, expectedPath);

    assert.equal(response.headers.get('Cache-Control'),'no-store'); checks++;
  }
await proxy.fetch(request('/workspace/api/search?q=shirt&from=2026-01-01', 'GET', {
  Origin:env.PUBLIC_ORIGIN, Cookie:'CF_Authorization=private-access-cookie; lumina_session='+'a'.repeat(64)+'; unrelated=secret',
  'X-Lumina-Proxy-Secret':'attacker', 'X-Lumina-Proxy-Origin':'https://evil.test', 'X-Forwarded-Host':'evil.test',
  'X-Lumina-Proxy-Client-IP':'10.0.0.1', 'CF-Connecting-IP':'203.0.113.5'
}), env);
assert.equal(new URL(sent.url).searchParams.get('q'),'shirt');
assert.equal(sent.headers.get('Origin'),env.PUBLIC_ORIGIN);
assert.equal(sent.headers.get('cookie'),'lumina_session='+'a'.repeat(64));
assert.equal(sent.headers.get('X-Forwarded-Host'),null);
assert.equal(sent.headers.get('X-Lumina-Proxy-Secret'),env.WORKER_PROXY_SECRET);
assert.equal(sent.headers.get('X-Lumina-Proxy-Origin'),env.PUBLIC_ORIGIN);
assert.equal(sent.headers.get('Cf-Access-Jwt-Assertion'),'access-jwt');
assert.deepEqual(workerProxyContext(sent,config),{origin:env.PUBLIC_ORIGIN, clientIp:'203.0.113.5'}); checks++;

const body = JSON.stringify({name:'staff',avatar:'/api/media/image.png'});
await proxy.fetch(request('/workspace/api/profile','PUT',{'Content-Type':'application/json',Origin:env.PUBLIC_ORIGIN,'X-CSRF-Token':'csrf'},body),env);
assert.equal(sent.method,'PUT'); assert.equal(sent.headers.get('X-CSRF-Token'),'csrf');
assert.equal(await sent.text(),body); checks++;
const boundary = 'multipart-demo';
await proxy.fetch(request('/workspace/api/upload','POST',{'Content-Type':`multipart/form-data; boundary=${boundary}`,Origin:env.PUBLIC_ORIGIN},'binary form'),env);
assert.equal(sent.headers.get('Content-Type'),`multipart/form-data; boundary=${boundary}`);
assert.equal(await sent.text(),'binary form'); checks++;
const before = fetches;
for (const [req, expected] of [
  [request('/workspace','OPTIONS'),405], [request('/unknown'),404],
  [request('/workspace','GET',{'Cf-Access-Jwt-Assertion':''}),403],
  [request('/workspace/api/profile','PUT',{Origin:'https://evil.test'},body),403],
  [request('/workspace/api/profile','PUT',{'Sec-Fetch-Site':'cross-site'},body),403],
  [request('/workspace','GET',{Upgrade:'websocket'}),400],
  [new Request('https://evil.workers.dev/workspace'),403]
] as [Request,number][]) { assert.equal((await proxy.fetch(req,env)).status,expected); checks++; }
assert.equal(fetches,before); checks++;
for (const settings of [
  {...env,VERCEL_ORIGIN:'https://evil.test'}, {...env,VERCEL_ORIGIN:env.VERCEL_ORIGIN+'/path'},
  {...env,VERCEL_ORIGIN:'https://lumina-web-wine.vercel.app@evil.test'},
  {...env,PUBLIC_ORIGIN:'https://lumina-zt-demo.other.workers.dev/path'}, {...env,WORKER_PROXY_SECRET:''}
]) { assert.equal((await proxy.fetch(request('/workspace'),settings)).status,503); checks++; }
const entry = await proxy.fetch(request('/?reset=example'),env);
assert.equal(entry.status,302); assert.equal(entry.headers.get('Location'),env.PUBLIC_ORIGIN+'/workspace?reset=example'); checks++;
upstream = () => new Response(null,{status:302, headers:{Location:env.VERCEL_ORIGIN+'/workspace?next=1'}});
assert.equal((await proxy.fetch(request('/workspace'),env)).headers.get('Location'),env.PUBLIC_ORIGIN+'/workspace?next=1'); checks++;
upstream = () => new Response(null,{status:302, headers:{Location:'https://evil.test/collect'}});
const redirects = fetches;
assert.equal((await proxy.fetch(request('/workspace'),env)).status,502);
assert.equal(fetches,redirects+1,'Proxy must not follow redirects or resend credentials'); checks++;
upstream = () => {
  const headers = new Headers();
  headers.append('Set-Cookie','lumina_session='+'a'.repeat(64)+'; Domain=lumina-web-wine.vercel.app; Path=/; Secure; HttpOnly; SameSite=Lax');
  headers.append('Set-Cookie','CF_Authorization=not-our-cookie; Domain=vercel.app');
  return new Response('app',{headers});
};
const cookies = (await proxy.fetch(request('/api/auth/login'),env)).headers.getSetCookie();
assert.equal(cookies.length,1); assert.ok(!cookies[0].includes('Domain=')); assert.ok(cookies[0].includes('HttpOnly')); checks++;
const down = createWorkerProxy(async () => { throw new TypeError('network'); });
assert.equal((await down.fetch(request('/workspace'),env)).status,502); checks++;
upstream = () => new Response(new Uint8Array([0,255,128,42]),{headers:{'Content-Type':'image/png'}});
assert.deepEqual(new Uint8Array(await (await proxy.fetch(request('/workspace/api/media/image.png'),env)).arrayBuffer()),new Uint8Array([0,255,128,42])); checks++;
assert.equal((await proxy.fetch(request('/assets/app.js','HEAD'),env)).body,null); checks++;
for (const headers of [
  {'X-Lumina-Proxy-Origin':env.PUBLIC_ORIGIN},
  {'X-Lumina-Proxy-Origin':env.PUBLIC_ORIGIN,'X-Lumina-Proxy-Secret':'wrong'},
  {'X-Lumina-Proxy-Origin':'https://evil.test','X-Lumina-Proxy-Secret':env.WORKER_PROXY_SECRET}
]) { assert.throws(()=>workerProxyContext(new Request(env.VERCEL_ORIGIN,{headers}),config)); checks++; }
assert.equal(workerProxyContext(new Request(env.VERCEL_ORIGIN,{headers:{'X-Forwarded-Host':env.PUBLIC_ORIGIN}}),config),undefined); checks++;
assert.equal(readWorkerProxyConfig({}),undefined); checks++;
for (const settings of [{WORKER_ORIGIN:env.PUBLIC_ORIGIN},{WORKER_PROXY_SECRET:env.WORKER_PROXY_SECRET},
  {WORKER_ORIGIN:'https://evil.test',WORKER_PROXY_SECRET:env.WORKER_PROXY_SECRET}]) {
  assert.throws(()=>readWorkerProxyConfig(settings)); checks++;
}
assert.equal(workspaceEntry(env.PUBLIC_ORIGIN,env.VERCEL_ORIGIN).href,env.PUBLIC_ORIGIN+'/workspace'); checks++;
assert.equal(workspaceEntry(env.PUBLIC_ORIGIN,env.PUBLIC_ORIGIN).href,'/workspace'); checks++;
for (const origin of ['https://evil.test','https://worker.tenant.workers.dev@evil.test','https://worker.tenant.workers.dev/path',123]) {
  assert.throws(()=>workspaceEntry(origin,env.VERCEL_ORIGIN)); checks++;
}
console.log(`RESULT: ${checks} offline Worker reverse-proxy checks PASSED`);
