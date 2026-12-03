import type { Observation } from '../middleware/securityObservation.js';
import { committedCandidates, persistFacts, telemetryTransaction } from '../models/securityMonitoringModel.js';
import { evaluateCandidates } from './securityAlertService.js';
import { monitoringLimits } from '../config/securityMonitoring.js';

async function withTransientRetry<T>(deadline:number,work:Parameters<typeof telemetryTransaction<T>>[1]) {
  try{return await telemetryTransaction(deadline,work);}
  catch(error:any){
    if(!['40001','40P01','55P03','08006'].includes(error?.code)||Date.now()+250>=deadline)throw error;
    // One retry, same normalized IDs and the original deadline; no unbounded retries.
    return telemetryTransaction(deadline,work);
  }
}

export async function flushObservation(observation: Observation) {
  if (!observation.requestId || !observation.statusCode || (!observation.facts.length && (!observation.committed || !observation.auditIds.length))) return;
  const deadline = Date.now() + Math.min(monitoringLimits.batchMs, Math.max(0, 25000 - (Date.now() - observation.startedAt)));
  // Committing new events is deliberately independent from evaluating alerts.
  await withTransientRetry(deadline, client => persistFacts(client, observation));
  await withTransientRetry(deadline, async client => {
    const result = await evaluateCandidates(client, await committedCandidates(client, observation), deadline);
    if (result.partial) console.warn('Monitoring diagnostic', { code: 'DETECTION_PARTIAL', requestId: observation.requestId });
  });
}
