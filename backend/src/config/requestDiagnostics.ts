import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { routeTemplate } from '../middleware/securityObservation.js';

const phases = ['ZERO_TRUST','APPLICATION_AUTHORIZATION','DATABASE_ACQUIRE','QUOTA_TRANSACTION','QUOTA_BACKOFF','ACTION_TRANSACTION'] as const;
type Phase = typeof phases[number];
type Timing = { durationMs: number; count: number };
const context = new AsyncLocalStorage<{ requestId: string; count: number; resource?: string; startedAt: number; timings: Partial<Record<Phase, Timing>>; reported?: boolean }>();
export const diagnosticRequestId = () => context.getStore()?.requestId;
export const withRequestDiagnostics = <T>(requestId: string, fn: () => T) => context.run({ requestId, count: 0, startedAt: performance.now(), timings: {} }, fn);
const boundedMs = (value: number) => Number.isFinite(value) ? Math.min(60000, Math.max(0, Math.round(value))) : 0;
export async function measureRequestPhase<T>(phase: Phase, fn: () => Promise<T>): Promise<T> {
  const state = context.getStore();
  if (!state?.resource || !phases.includes(phase)) return fn();
  const startedAt = performance.now();
  try { return await fn(); }
  finally {
    const prior = state.timings[phase] || { durationMs: 0, count: 0 };
    state.timings[phase] = { durationMs: boundedMs(prior.durationMs + performance.now() - startedAt), count: Math.min(100, prior.count + 1) };
  }
}
// A single fixed-shape summary is separate from the capped error diagnostics,
// so invalid inputs cannot exhaust the budget and hide total request timing.
export function reportRequestTimings(status: number) {
  const state = context.getStore();
  if (!state?.resource || state.reported) return;
  state.reported = true;
  const timings = Object.fromEntries(phases.map(phase => [phase, state.timings[phase] || { durationMs: 0, count: 0 }]));
  console.info('Monitoring phase timings', { requestId: state.requestId, resource: state.resource,
    status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : 500,
    totalMs: boundedMs(performance.now() - state.startedAt), timings });
}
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
export function requestDiagnostic(stage: string, data: { before?: string; after?: string; beforeNames?: Iterable<string>; names?: Iterable<string>; duplicates?: Iterable<string>; unexpected?: Iterable<string>; issues?: string[]; error?: unknown; attempt?: number; quotaStage?: string; retryScheduled?: boolean } = {}) {
  const state = context.getStore();
  if (!state || state.count++ >= 8) return;
  if (stage === 'TRANSACTION_ROLLBACK' && !state.resource) return;
  const code = (data.error as any)?.code;
  console.warn('Monitoring runtime diagnostic', {
    requestId: state.requestId, resource: state.resource, stage,
    ...(Number.isInteger(data.attempt) && data.attempt >= 1 && data.attempt <= 2 ? { attempt: data.attempt } : {}),
    ...(data.quotaStage && ['ACQUIRE','SETUP','INCREMENT','COMMIT'].includes(data.quotaStage) ? { quotaStage: data.quotaStage } : {}),
    ...(typeof data.retryScheduled === 'boolean' ? { retryScheduled: data.retryScheduled } : {}),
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
