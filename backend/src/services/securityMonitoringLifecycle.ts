import type { Observation } from '../middleware/securityObservation.js';
import { monitoringLimits } from '../config/securityMonitoring.js';
import { flushObservation } from './securityEventService.js';

// Bounded per-process work, not a durable or distributed queue.
const pending = new Set<Promise<void>>();
let tail: Promise<void> = Promise.resolve();
let lastDiagnostic = 0;
let dropped = 0;
export function scheduleObservation(observation?: Observation): Promise<void> | undefined {
  if (!observation || (!observation.facts.length && (!observation.committed || !observation.auditIds.length))) return;
  if (pending.size >= monitoringLimits.batches) {
    dropped += observation.facts.length + observation.auditIds.length;
    if (Date.now() - lastDiagnostic > 30000) { console.warn('Monitoring diagnostic', { code: 'BUFFER_FULL', dropped }); dropped = 0; lastDiagnostic = Date.now(); }
    return;
  }
  // Copy only normalized data; never retain the Request, tokens or AsyncLocalStorage context.
  const snapshot = structuredClone(observation);
  const task = tail.then(() => flushObservation(snapshot)).catch(() => {
    if (Date.now() - lastDiagnostic > 30000) { console.warn('Monitoring diagnostic', { code: 'FLUSH_FAILED', requestId: snapshot.requestId }); lastDiagnostic = Date.now(); }
  });
  pending.add(task); tail = task;
  void task.then(() => pending.delete(task));
  return task;
}
export async function drainMonitoring(timeoutMs = 3000) {
  let timer: ReturnType<typeof setTimeout>;
  await Promise.race([Promise.all([...pending]), new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs); })]);
  clearTimeout(timer!);
}
