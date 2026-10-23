// Deploy as an ES-module Worker. No npm dependency or JWT secret in the browser.
// Cloudflare Access protects the Worker; the backend verifies the Access JWT.
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'DELETE']);
const FORWARDED_HEADERS = ['accept','accept-language','content-type','origin','x-csrf-token',
  'cf-access-jwt-assertion','sec-fetch-site','range','if-none-match','if-modified-since'];

function settings(env) {
  const upstream = new URL(env.VERCEL_ORIGIN);
  const browser = new URL(env.PUBLIC_ORIGIN);
  const plainOrigin = url => url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    url.pathname === '/' && !url.search && !url.hash;
  if (!plainOrigin(upstream) || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.vercel\.app$/.test(upstream.hostname) ||
      !plainOrigin(browser) || !/^lumina-zt-demo\.[a-z0-9-]+\.workers\.dev$/.test(browser.hostname) ||
      !/^[A-Za-z0-9_-]{32,128}$/.test(env.WORKER_PROXY_SECRET || '')) throw new Error('Invalid proxy configuration');
  return { upstream, browser };
}
function fail(status, message) {
  return Response.json({ error: message }, { status, headers: { 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' } });
}
function responseCookies(headers) {
  if (typeof headers.getSetCookie === 'function') return headers.getSetCookie();
  if (typeof headers.getAll === 'function') return headers.getAll('Set-Cookie');
  return headers.has('Set-Cookie') ? [headers.get('Set-Cookie')] : [];
}

export function createWorkerProxy(fetcher = globalThis.fetch) {
  return { async fetch(request, env) {
    let config;
    try { config = settings(env); } catch { return fail(503, 'Worker proxy chưa được cấu hình.'); }
    const incoming = new URL(request.url);
    if (incoming.origin !== config.browser.origin) return fail(403, 'Hostname Worker không hợp lệ.');
    if (!METHODS.has(request.method)) return fail(405, 'Phương thức không được hỗ trợ.');
    if (incoming.pathname === '/') {
      const entry = new URL('/workspace', config.browser);
      entry.search = incoming.search;
      return new Response(null, { status:302, headers:{ Location:entry.href, 'Cache-Control':'no-store' } });
    }
    const path = incoming.pathname;
    if (!(path === '/workspace' || path.startsWith('/workspace/') || path.startsWith('/api/') ||
          path.startsWith('/assets/') || path === '/favicon.svg')) return fail(404, 'Không tìm thấy tài nguyên.');
    if (request.headers.has('upgrade')) return fail(400, 'Không hỗ trợ nâng cấp kết nối.');
    const accessJWT = request.headers.get('cf-access-jwt-assertion');
    if (!accessJWT) return fail(403, 'Worker cần được bảo vệ bằng Cloudflare Access.');
    // Preserve the real Origin for backend CSRF; never turn an attacker's Origin
    // into an allowed one merely because this request is passing through Worker.
    const origin = request.headers.get('origin');
    if (origin && origin !== config.browser.origin) return fail(403, 'Origin không hợp lệ.');
    if (!['GET','HEAD'].includes(request.method) && request.headers.get('sec-fetch-site') === 'cross-site') return fail(403, 'Yêu cầu cross-site bị từ chối.');


    // Serve the frontend entry point for workspace URLs.
    // Keep /workspace/api/* unchanged for Zero Trust routing.
    const upstreamPath =
      incoming.pathname === '/workspace' ||
      incoming.pathname === '/workspace/'
        ? '/'
        : incoming.pathname;

    const target = new URL(
      upstreamPath + incoming.search,
      config.upstream
    );

    const headers = new Headers();
    for (const name of FORWARDED_HEADERS) {
      const value = request.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    // Access cookies stay at Cloudflare. Only the application cookie is sent to
    // Vercel, including duplicates so its strict session parser can reject them.
    const cookies = (request.headers.get('cookie') || '').split(';').map(v => v.trim()).filter(v => v.startsWith('lumina_session='));
    if (cookies.length) headers.set('cookie', cookies.join('; '));
    headers.set('x-lumina-proxy-origin', config.browser.origin);
    headers.set('x-lumina-proxy-secret', env.WORKER_PROXY_SECRET);
    const clientIp = request.headers.get('cf-connecting-ip');
    if (clientIp) headers.set('x-lumina-proxy-client-ip', clientIp);
    let upstream;
    try {
      upstream = await fetcher(target.href, {
        method:request.method, headers, redirect:'manual', cache:'no-store',
        ...(!['GET','HEAD'].includes(request.method) ? { body:request.body, duplex:'half' } : {})
      });
    } catch { return fail(502, 'Không thể kết nối Vercel upstream.'); }
    const outgoing = new Headers(upstream.headers);
    outgoing.set('Cache-Control','no-store');
    outgoing.set('Referrer-Policy','no-referrer');
    outgoing.delete('Set-Cookie');
    for (const cookie of responseCookies(upstream.headers)) {
      if (/^lumina_session=/.test(cookie)) outgoing.append('Set-Cookie', cookie.replace(/;\s*Domain=[^;]*/ig,''));
    }
    for (const name of ['x-lumina-proxy-origin','x-lumina-proxy-secret','x-lumina-proxy-client-ip']) outgoing.delete(name);
    if (outgoing.has('Location')) {
      let location;
      try { location = new URL(outgoing.get('Location'), target); } catch { return fail(502, 'Redirect upstream không hợp lệ.'); }
      if (location.origin !== config.upstream.origin) return fail(502, 'Upstream chuyển hướng ra ngoài ứng dụng.');
      location.protocol = config.browser.protocol; location.host = config.browser.host;
      outgoing.set('Location', location.href);
    }
    return new Response(request.method === 'HEAD' ? null : upstream.body, { status:upstream.status, statusText:upstream.statusText, headers:outgoing });
  } };
}
export default createWorkerProxy();
