import { randomInt } from 'node:crypto';
import { setTimeout as backoff } from 'node:timers/promises';
import { config } from '../config/runtime.js';
import { acquireDatabaseClient, currentDatabaseClient } from '../models/database.js';
import { monitoringQuotaIncrement } from '../models/securityModel.js';
import { AppError } from '../middleware/security.js';
import { measureRequestPhase, requestDiagnostic } from '../config/requestDiagnostics.js';

export const monitoringQuotaPolicy = Object.freeze({ lockTimeoutMs: 1000, statementTimeoutMs: 2000, maxAttempts: 2, backoffMinMs: 25, backoffMaxMs: 75 });
type QuotaStage = 'ACQUIRE' | 'SETUP' | 'INCREMENT' | 'COMMIT';
type Outcome = { ok: true; count: number } | { ok: false; error: unknown; retryable: boolean; stage: QuotaStage };

// Unlike action transactions, this transaction contains only the quota update.
// Return a retry decision only after ROLLBACK has been acknowledged and release
// has completed. Any COMMIT attempt makes automatic retry unsafe.
async function quotaAttempt(key: string): Promise<Outcome> {
  let client: Awaited<ReturnType<typeof acquireDatabaseClient>> | undefined;
  let error: unknown, failed = false, rollbackConfirmed = false, released = false, commitStarted = false, broken = false;
  let stage: QuotaStage = 'ACQUIRE', count = 0;
  try {
    client = await acquireDatabaseClient();
    stage = 'SETUP';
    await client.query('BEGIN');
    await client.query("SELECT set_config('search_path',$1,true),set_config('lock_timeout',$2,true),set_config('statement_timeout',$3,true)",
      [config.schema, String(monitoringQuotaPolicy.lockTimeoutMs), String(monitoringQuotaPolicy.statementTimeoutMs)]);
    stage = 'INCREMENT';
    count = await monitoringQuotaIncrement(client, key, Math.floor(Date.now() / 900000));
    stage = 'COMMIT'; commitStarted = true;
    const result = await client.query('COMMIT');
    if (result.command !== 'COMMIT') throw Object.assign(new Error('Quota transaction did not commit'), { code: '25P02' });
  } catch (cause) {
    error = cause; failed = true; broken = commitStarted;
    if (client) {
      try { rollbackConfirmed = (await client.query('ROLLBACK')).command === 'ROLLBACK'; }
      catch { broken = true; }
      if (!rollbackConfirmed) broken = true;
    }
  } finally {
    if (client) {
      try { client.release(broken ? new Error('MONITORING_QUOTA_CONNECTION_FAILED') : undefined); released = true; }
      catch (cause) { if (!failed) error = cause; failed = true; }
    }
  }
  return failed
    ? { ok: false, error, stage, retryable: stage === 'INCREMENT' && !commitStarted && rollbackConfirmed && released && (error as any)?.code === '55P03' }
    : { ok: true, count };
}

export async function consumeMonitoringQuota(key: string, limit: number) {
  if (currentDatabaseClient()) throw new Error('Quota requires an independent transaction boundary');
  for (let attempt = 1; attempt <= monitoringQuotaPolicy.maxAttempts; attempt++) {
    const outcome = await measureRequestPhase('QUOTA_TRANSACTION', () => quotaAttempt(key));
    if (outcome.ok === true) {
      // Throw after COMMIT and release, so rejected requests retain their quota.
      if (outcome.count > limit) throw new AppError(429, 'Quá nhiều yêu cầu. Vui lòng thử lại sau 15 phút.');
      return;
    }
    requestDiagnostic('QUOTA_ATTEMPT', { error: outcome.error, attempt, quotaStage: outcome.stage, retryScheduled: outcome.retryable && attempt < monitoringQuotaPolicy.maxAttempts });
    if (!outcome.retryable || attempt === monitoringQuotaPolicy.maxAttempts) throw outcome.error;
    await measureRequestPhase('QUOTA_BACKOFF', () => backoff(randomInt(monitoringQuotaPolicy.backoffMinMs, monitoringQuotaPolicy.backoffMaxMs + 1)));
  }
}
