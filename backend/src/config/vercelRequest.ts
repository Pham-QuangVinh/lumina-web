import { apiPath } from './apiPath.js';
import { canonicalApiPath } from '../../../shared/zeroTrust.js';
import { diagnosticResource, requestDiagnostic } from './requestDiagnostics.js';

// Only one rewrite selector is accepted. All query parameters unrelated to
// routing survive, but cannot choose an alternate dispatcher or trust a header.
export function vercelRequest(request: Request): Request {
  const url = new URL(request.url);
  const before = url.pathname;
  const beforeParts = apiPath(canonicalApiPath(before));
  if (beforeParts?.[0] === 'security-monitoring') diagnosticResource(beforeParts[1]);
  const routes = url.searchParams.getAll('path');
  const reject = (): never => {
    requestDiagnostic('ROUTING_REJECTED', { before, names: url.searchParams.keys(), duplicates: routes.length > 1 ? ['path'] : [] });
    throw new Error('Invalid API route');
  };
  if (before !== '/api/index' && routes.length === 0) {
    if (canonicalApiPath(before).startsWith('/api/security-monitoring/')) requestDiagnostic('ROUTING', { before, after: before, names: url.searchParams.keys() });
    return request;
  }
  if (routes.length !== 1) reject();
  const route = routes[0];
  if (!/^[a-zA-Z0-9./-]+$/.test(route)) reject();
  if (route.split('/').some(segment => !segment || segment === '.' || segment === '..')) reject();
  const target = route.startsWith('workspace/api/') ? '/' + route : '/api/' + route;
  if (!apiPath(canonicalApiPath(target))) reject();
  // Vercel can retain the original pathname while adding the destination query.
  // Such a selector must exactly agree, including the workspace trust boundary.
  if (before !== '/api/index' && before !== target) reject();
  url.searchParams.delete('path');
  url.pathname = target;
  const targetParts = apiPath(canonicalApiPath(target));
  if (targetParts?.[0] === 'security-monitoring') {
    diagnosticResource(targetParts[1]);
    requestDiagnostic('ROUTING', { before, after: target, beforeNames: new URL(request.url).searchParams.keys(), names: url.searchParams.keys() });
  }
  return new Request(url, request);
}
