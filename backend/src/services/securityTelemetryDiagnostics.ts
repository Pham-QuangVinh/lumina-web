const stages = ['QUEUE_WAIT','ACQUIRE','BEGIN','SETTINGS','PERSIST_FACTS','EVALUATE_CANDIDATES','COMMIT','ROLLBACK','RELEASE'] as const;
export type TelemetryStage = typeof stages[number];
const codes = ['BUFFER_FULL','QUEUE_WAIT','FLUSH_FAILED','FLUSH_COMPLETED','TRANSACTION_RETRY','DETECTION_PARTIAL','MONITORING_ACQUIRE_TIMEOUT','MONITORING_ACQUIRE_BUSY','MONITORING_POOL_REJECTED','MONITORING_DEADLINE','MONITORING_QUERY_FAILED','MONITORING_TRANSACTION_ABORTED','MONITORING_ROLLBACK_FAILED','MONITORING_RELEASE_FAILED'] as const;
type InternalCode = typeof codes[number];
export type PersistenceOutcome = 'NOT_STARTED' | 'COMMITTED' | 'ROLLED_BACK' | 'UNKNOWN' | 'SKIPPED';
export type DetectionOutcome = 'NOT_STARTED' | 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'UNKNOWN' | 'SKIPPED';
export interface TelemetryContext { requestId?: string; attempt?: number; eventCount?: number; persistence?: PersistenceOutcome; detection?: DetectionOutcome; }
const sqlstate = (error: unknown) => { const value = (error as any)?.sqlstate ?? (error as any)?.code; return typeof value === 'string' && /^[0-9A-Z]{5}$/.test(value) ? value : undefined; };
const duration = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(25000, Math.round(value))) : 0;
export class TelemetryFailure extends Error {
  readonly sqlstate?: string;
  outcome: PersistenceOutcome = 'NOT_STARTED';
  retrySafe = false;
  attempt?: number;
  constructor(readonly code: InternalCode, readonly stage: TelemetryStage, readonly durationMs = 0, error?: unknown) {
    super(code); this.sqlstate = sqlstate(error);
  }
}
// Independent buckets prevent an earlier BUFFER_FULL or unrelated SQLSTATE from
// suppressing the first acquisition/commit failure. Storage and bursts are bounded.
const buckets = new Map<string,{ startedAt: number; count: number }>();
export function telemetryDiagnostic(code: InternalCode, stage: TelemetryStage, context: TelemetryContext = {}, error?: unknown, durationMs = 0) {
  const failure = error instanceof TelemetryFailure ? error : undefined;
  const safeCode = codes.includes(code) ? code : 'FLUSH_FAILED';
  const safeStage = stages.includes(stage) ? stage : 'RELEASE';
  const state = sqlstate(error), errorCode = failure && codes.includes(failure.code) ? failure.code : undefined;
  const attempt = context.attempt ?? failure?.attempt;
  const persistence = ['NOT_STARTED','COMMITTED','ROLLED_BACK','UNKNOWN','SKIPPED'].includes(context.persistence || '') ? context.persistence : 'NOT_STARTED';
  const detection = ['NOT_STARTED','COMPLETED','PARTIAL','FAILED','UNKNOWN','SKIPPED'].includes(context.detection || '') ? context.detection : 'NOT_STARTED';
  const key = [safeCode,safeStage,errorCode,state,persistence,detection].join(':');
  const now = Date.now(), prior = buckets.get(key);
  if (prior && now - prior.startedAt < 30000) { if (prior.count >= 2) return; prior.count++; }
  else { if (buckets.size >= 128) buckets.delete(buckets.keys().next().value!); buckets.set(key,{ startedAt: now, count: 1 }); }
  console.warn('Monitoring diagnostic', { code: safeCode, stage: safeStage,
    ...(typeof context.requestId === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(context.requestId) ? { requestId: context.requestId } : {}),
    ...(errorCode ? { errorCode } : {}), ...(state ? { sqlstate: state } : {}),
    durationMs: duration(failure?.durationMs ?? durationMs),
    ...(Number.isInteger(attempt) && attempt! >= 1 && attempt! <= 2 ? { attempt } : {}),
    eventCount: Number.isInteger(context.eventCount) ? Math.max(0,Math.min(16,context.eventCount!)) : 0, persistence, detection });
}
