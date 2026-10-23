import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<div id="root"></div>', { url: 'https://lumina.test/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
const { createRoot } = await import('react-dom/client');
const { default: App } = await import('../frontend/src/App');
const { api } = await import('../frontend/src/lib/client');
let root: ReturnType<typeof createRoot>;
let checks = 0, expired = false, mismatch = false, role = 'Admin';
let workspaceOrigin: string | undefined;
let deferVerify = false, resolveVerify: ((res: Response) => void) | undefined;
const requests: string[] = [];
const user = () => ({ id: 1, name: 'Test staff', username: 'staff', email: 'staff@example.com', role, permissions: ['product.view', 'notification.view'], csrf: 'csrf' });
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
globalThis.fetch = async url => {
  const path = String(url); requests.push(path);
  if (path === '/api/bootstrap') return Response.json({ user: user(), demo: false, zeroTrust: { enabled: true, workspaceOrigin } });
  if (path.endsWith('/zero-trust/verify')) {
    if (deferVerify) return new Promise<Response>(resolve => { resolveVerify = resolve; });
    if (mismatch) return Response.json({ error: 'Danh tính Zero Trust không khớp tài khoản đăng nhập.', code: 'IAP_IDENTITY_MISMATCH' }, { status: 403 });
    return Response.json({ enabled: true, authenticated: true, role });
  }
  if (expired) return Response.json({ error: 'Xác thực lại Cloudflare.', code: 'IAP_REQUIRED' }, { status: 403 });
  if (path === '/workspace/api/dashboard') return Response.json({ counts: { products: 1 }, limited: true, categories: [] });
  if (path === '/workspace/api/notifications') return Response.json([]);
  if (path === '/api/store/products' || path === '/api/notifications') return Response.json([]);
  if (path === '/api/store/policy') return Response.json({ payment_method: 'COD', shipping_fee: 30000, free_shipping_threshold: 500000, cancellation: 'Pending', returns: 'Contact', privacy: 'Private', support: {} });
  throw new Error('Unexpected UI request: ' + path);
};
async function mount(url: string) {
  if (root) await act(async () => { root.unmount(); await tick(); });
  dom.reconfigure({ url }); document.body.innerHTML = '<div id="root"></div>'; requests.length = 0;
  root = createRoot(document.getElementById('root')!);
  await act(async () => { root.render(<App/>); await tick(); await tick(); });
}
try {
  await mount('https://lumina.test/#dashboard');
  assert.ok(document.body.textContent.includes('Xác thực quyền truy cập nội bộ'));
  assert.equal(document.querySelector('.app-shell'), null);
  assert.deepEqual(requests, ['/api/bootstrap']); checks++;
  const entry = document.querySelector<HTMLAnchorElement>('a.btn.primary')!;
  assert.equal(entry.getAttribute('href'), '/workspace#dashboard'); checks++;
  role = 'Employee'; deferVerify = true;
  await mount('https://lumina.test/workspace#dashboard');
  assert.ok(document.body.textContent.includes('Đang xác minh quyền truy cập'));
  assert.equal(document.querySelector('.app-shell'), null);
  assert.ok(!requests.some(p => p.endsWith('/dashboard'))); checks++;
  await act(async () => { resolveVerify!(Response.json({ enabled: true, authenticated: true, role })); await tick(); await tick(); });
  assert.ok(document.querySelector('.app-shell'));
  assert.ok(requests.includes('/workspace/api/dashboard'));
  assert.ok(!requests.includes('/api/dashboard')); checks++;
  expired = true;
  const before = requests.length;
  await act(async () => { await assert.rejects(() => api('products', 'POST', {})); await tick(); });
  assert.equal(requests.length, before + 1);
  assert.equal(document.querySelector('.app-shell'), null);
  assert.ok(document.body.textContent.includes('Xác thực lại Cloudflare'));
  assert.equal(window.location.pathname, '/workspace'); checks++;
  expired = false; deferVerify = false;
  await act(async () => {
    [...document.querySelectorAll('button')].find(b => b.textContent === 'Kiểm tra lại')!.click(); await tick(); await tick();
  });
  assert.ok(document.querySelector('.app-shell')); checks++;
  mismatch = true;
  await mount('https://lumina.test/workspace#dashboard');
  assert.equal(document.querySelector('.app-shell'), null);
  assert.ok(document.body.textContent.includes('không khớp'));
  assert.ok(document.querySelector('a[href="/cdn-cgi/access/logout"]'));
  assert.ok(!requests.some(p => p.endsWith('/dashboard'))); checks++;
  mismatch = false; role = 'Guest';
  await mount('https://lumina.test/');
  assert.equal(document.querySelector('.app-shell'), null);
  assert.ok(!document.body.textContent.includes('Xác thực quyền truy cập nội bộ'));
  assert.ok(!requests.some(p => p.startsWith('/workspace/'))); checks++;
  role = 'Admin'; workspaceOrigin = 'https://lumina-zt-demo.phamquangvinh26122005.workers.dev';
  await mount('https://lumina-web-wine.vercel.app/workspace#dashboard');
  assert.equal(document.querySelector('.app-shell'),null);
  assert.equal(document.querySelector('a.btn.primary')?.getAttribute('href'),workspaceOrigin+'/workspace#dashboard');
  assert.deepEqual(requests,['/api/bootstrap']); checks++;
  await mount(workspaceOrigin+'/workspace#dashboard');
  assert.ok(document.querySelector('.app-shell'));
  assert.ok(requests.includes('/workspace/api/zero-trust/verify')); checks++;
  console.log(`RESULT: ${checks} offline Cloudflare workspace UI checks PASSED`);
} finally {
  if (root) await act(async () => { root.unmount(); await tick(); });
  dom.window.close();
}
