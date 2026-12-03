import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { routeTemplate } from '../middleware/securityObservation.js';

const context = new AsyncLocalStorage<{ requestId: string; count: number; resource?: string }>();
export const diagnosticRequestId = () => context.getStore()?.requestId;
export const withRequestDiagnostics = <T>(requestId: string, fn: () => T) => context.run({ requestId, count: 0 }, fn);
export function diagnosticResource(resource: string) {
  const state = context.getStore();
  if (state) state.resource = ['overview','events','alerts','rules','export','reconcile'].includes(resource) ? resource : 'unknown';
}
const knownNames = new Set(['path','from','to','severity','category','eventType','source','actorUserId','targetUserId','requestId','q','includeSelf','limit','cursor','status','ruleId','subject','bucket']);
// Arbitrary names can themselves contain secrets or personal information. Hash
// unknown names rather than emitting attacker-controlled text into runtime logs.
export function diagnosticNames(names: Iterable<string>) {
  const unique = new Set<string>();
  for (const name of names) { unique.add(name); if (unique.size === 12) break; }
  return [...unique].map(name => knownNames.has(name) ? name : 'unknown:' + createHash('sha256').update(name).digest('hex').slice(0, 12));
}
export function requestDiagnostic(stage: string, data: { before?: string; after?: string; beforeNames?: Iterable<string>; names?: Iterable<string>; duplicates?: Iterable<string>; unexpected?: Iterable<string>; issues?: string[]; error?: unknown } = {}) {
  const state = context.getStore();
  if (!state || state.count++ >= 8) return;
  if (stage === 'TRANSACTION_ROLLBACK' && !state.resource) return;
  const code = (data.error as any)?.code;
  console.warn('Monitoring runtime diagnostic', {
    requestId: state.requestId, resource: state.resource, stage,
    ...(data.before !== undefined ? { pathnameBefore: data.before === '/api/index' ? '/api/index' : routeTemplate(data.before), workspaceBefore: data.before.startsWith('/workspace/api/') } : {}),
    ...(data.after !== undefined ? { pathnameAfter: routeTemplate(data.after), workspaceAfter: data.after.startsWith('/workspace/api/') } : {}),
    ...(data.beforeNames ? { queryNamesBefore: diagnosticNames(data.beforeNames) } : {}),
    ...(data.names ? { queryNames: diagnosticNames(data.names) } : {}),
    ...(data.duplicates ? { duplicateNames: diagnosticNames(data.duplicates) } : {}),
    ...(data.unexpected ? { unexpectedNames: diagnosticNames(data.unexpected) } : {}),
    ...(data.issues ? { issueCodes: [...new Set(data.issues)].slice(0, 12).map(value => /^[a-z_]{1,40}$/.test(value) ? value : 'unknown') } : {}),
    ...(data.error ? { sqlstate: typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : 'unavailable' } : {})
  });
}
