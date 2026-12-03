import type { Observation } from '../middleware/securityObservation.js';
import { monitoringLimits, readMonitoringConfig } from '../config/securityMonitoring.js';
import { flushObservation, TelemetryFlushFailure } from './securityEventService.js';
import { TelemetryFailure, telemetryDiagnostic } from './securityTelemetryDiagnostics.js';

// Bounded per-process work, not a durable or distributed queue.
const pending = new Set<Promise<void>>();
let tail: Promise<void> = Promise.resolve();
export function scheduleObservation(observation?: Observation): Promise<void> | undefined {
  if (!readMonitoringConfig().capture || !observation || (!observation.facts.length && (!observation.committed || !observation.auditIds.length))) return;
  if (pending.size >= monitoringLimits.batches) {
    telemetryDiagnostic('BUFFER_FULL','QUEUE_WAIT',{requestId:observation.requestId,eventCount:observation.facts.length+observation.auditIds.length,persistence:'SKIPPED',detection:'SKIPPED'});
    return;
  }
  // Copy only normalized data; never retain the Request, tokens or AsyncLocalStorage context.
  const snapshot = structuredClone(observation);
  const queuedAt=Date.now();
  const task = tail.then(() => flushObservation(snapshot,queuedAt)).then(()=>{}).catch(error => {
    const failure=error instanceof TelemetryFlushFailure?error.failure:new TelemetryFailure('MONITORING_QUERY_FAILED','RELEASE',0,error);
    telemetryDiagnostic('FLUSH_FAILED',failure.stage,{requestId:snapshot.requestId,eventCount:snapshot.facts.length+snapshot.auditIds.length,...(error instanceof TelemetryFlushFailure?error.outcome:{persistence:'UNKNOWN' as const,detection:'UNKNOWN' as const})},failure);
  });
  pending.add(task); tail = task;
  void task.then(() => pending.delete(task));
  return task;
}
export async function drainMonitoring(timeoutMs = monitoringLimits.batchMs+monitoringLimits.cleanupMs) {
  let timer: ReturnType<typeof setTimeout>;
  await Promise.race([Promise.all([...pending]), new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs); })]);
  clearTimeout(timer!);
}
