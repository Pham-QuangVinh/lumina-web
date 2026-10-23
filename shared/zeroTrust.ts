// One fixed, same-origin entry point; never use a redirect URL from an API error.
export const workspacePath = '/workspace';
export const workspaceApiPrefix = '/workspace/api/';
export function workspaceEntry(origin: unknown, currentOrigin: string): { origin?: string; href: string } {
  if (origin === undefined || origin === null) return { href: workspacePath };
  if (typeof origin !== 'string') throw new Error('Origin workspace không hợp lệ.');
  const url = new URL(origin);
  if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(url.hostname) ||
      url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Origin workspace không hợp lệ.');
  return { origin: url.origin, href: url.origin === currentOrigin ? workspacePath : url.origin + workspacePath };
}
export function isWorkspacePath(pathname: string) {
  return pathname === workspacePath || pathname.startsWith(workspacePath + '/');
}

export function canonicalApiPath(pathname: string) {
  return pathname.startsWith(workspaceApiPrefix) ? pathname.slice(workspacePath.length) : pathname;
}

// Images are loaded by the browser, outside fetch(). Keep staff media behind
// Access as well, and restore canonical URLs before submitting forms to the API.
export function mapWorkspaceMedia<T>(value: T, workspace: boolean): T {
  if (typeof value === 'string') {
    const canonical = value.replace(/^\/workspace(?=\/api\/media\/)/, '');
    return (workspace && /^\/api\/media\/[a-f0-9]{64}\.(png|jpg)$/.test(canonical)
      ? workspacePath + canonical : canonical) as T;
  }
  if (Array.isArray(value)) return value.map(v => mapWorkspaceMedia(v, workspace)) as T;
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapWorkspaceMedia(v, workspace)])) as T;
  }
  return value;
}
