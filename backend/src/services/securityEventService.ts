import type { Observation } from '../middleware/securityObservation.js';
import { committedCandidates, persistFacts, telemetryTransaction } from '../models/securityMonitoringModel.js';
import { evaluateCandidates } from './securityAlertService.js';
import { monitoringLimits, readMonitoringConfig } from '../config/securityMonitoring.js';
import { randomInt } from 'node:crypto';
import { setTimeout as backoff } from 'node:timers/promises';
import { TelemetryFailure, telemetryDiagnostic, type TelemetryContext, type PersistenceOutcome, type DetectionOutcome } from './securityTelemetryDiagnostics.js';

async function withTransientRetry<T>(deadline:number,work:Parameters<typeof telemetryTransaction<T>>[1],context:TelemetryContext & {workStage:'PERSIST_FACTS'|'EVALUATE_CANDIDATES'}) {
  for(let attempt=1;attempt<=monitoringLimits.telemetryAttempts;attempt++){
    context.attempt=attempt;
    try{return await telemetryTransaction(deadline,work,context);}
    catch(error){
      if(error instanceof TelemetryFailure)error.attempt=attempt;
      if(!(error instanceof TelemetryFailure)||!error.retrySafe||attempt===monitoringLimits.telemetryAttempts||Date.now()+monitoringLimits.cleanupMs+monitoringLimits.commitReserveMs+250>=deadline)throw error;
      telemetryDiagnostic('TRANSACTION_RETRY',error.stage,{...context,...(context.workStage==='PERSIST_FACTS'?{persistence:error.outcome}:{detection:'FAILED' as const})},error);
      // Only acknowledged rollback + release permits replay. Never retry 08006
      // or any attempted COMMIT, even though event IDs are stable and deduplicated.
      await backoff(randomInt(25,76));
    }
  }
  throw new TelemetryFailure('MONITORING_DEADLINE',context.workStage);
}

export interface FlushOutcome { persistence: PersistenceOutcome; detection: DetectionOutcome; }
export class TelemetryFlushFailure extends Error {
  constructor(readonly failure: TelemetryFailure,readonly outcome:FlushOutcome){super('FLUSH_FAILED');}
}
export async function flushObservation(observation: Observation, queuedAt = Date.now()):Promise<FlushOutcome> {
  const outcome:FlushOutcome={persistence:'NOT_STARTED',detection:'NOT_STARTED'};
  if (!readMonitoringConfig().capture || !observation.requestId || !observation.statusCode || (!observation.facts.length && (!observation.committed || !observation.auditIds.length))) return {persistence:'SKIPPED',detection:'SKIPPED'};
  const startedAt=Date.now(),deadline=Math.min(queuedAt+monitoringLimits.batchMs,observation.startedAt+monitoringLimits.observationMs);
  const context:TelemetryContext={requestId:observation.requestId,eventCount:observation.facts.length+observation.auditIds.length,...outcome};
  telemetryDiagnostic('QUEUE_WAIT','QUEUE_WAIT',context,undefined,startedAt-queuedAt);
  if(startedAt+monitoringLimits.cleanupMs+monitoringLimits.commitReserveMs>=deadline){
    outcome.detection='SKIPPED';
    throw new TelemetryFlushFailure(new TelemetryFailure('MONITORING_DEADLINE','QUEUE_WAIT',startedAt-queuedAt),outcome);
  }
  // Queue waiting counts against the batch and observation-age ceilings. Reserve
  // a detector slice even when queue waiting has already consumed some budget.
  const reserve=Math.min(3000,Math.floor((deadline-startedAt)/3));
  const persistenceDeadline=Math.min(startedAt+monitoringLimits.persistenceMs,deadline-reserve);
  try{
    if(observation.facts.length)await withTransientRetry(persistenceDeadline,client=>persistFacts(client,observation),Object.assign(context,{workStage:'PERSIST_FACTS' as const}));
    // Audit-only observations already committed in the business transaction;
    // do not create a second security_events copy or an empty write transaction.
    outcome.persistence='COMMITTED';
  }catch(error){
    const failure=error instanceof TelemetryFailure?error:new TelemetryFailure('MONITORING_QUERY_FAILED','PERSIST_FACTS',0,error);
    outcome.persistence=failure.outcome;
    if(outcome.persistence!=='COMMITTED'){outcome.detection='SKIPPED';throw new TelemetryFlushFailure(failure,outcome);}
    telemetryDiagnostic('FLUSH_FAILED',failure.stage,{...context,...outcome},failure);
  }
  Object.assign(context,outcome);
  const detectionDeadline=Math.min(deadline,Date.now()+monitoringLimits.detectionMs);
  let detectionPartial=false;
  try{
    const result=await withTransientRetry(detectionDeadline,async client=>{
      const result=await evaluateCandidates(client,await committedCandidates(client,observation),detectionDeadline-monitoringLimits.cleanupMs-monitoringLimits.commitReserveMs);
      detectionPartial=result.partial;return result;
    },Object.assign(context,{workStage:'EVALUATE_CANDIDATES' as const}));
    outcome.detection=result.partial?'PARTIAL':'COMPLETED';
    telemetryDiagnostic(result.partial?'DETECTION_PARTIAL':'FLUSH_COMPLETED',result.partial?'EVALUATE_CANDIDATES':'RELEASE',{...context,...outcome},undefined,Date.now()-queuedAt);
    return outcome;
  }catch(error){
    const failure=error instanceof TelemetryFailure?error:new TelemetryFailure('MONITORING_QUERY_FAILED','EVALUATE_CANDIDATES',0,error);
    if(failure.outcome==='COMMITTED'){
      outcome.detection=detectionPartial?'PARTIAL':'COMPLETED';
      telemetryDiagnostic('FLUSH_FAILED',failure.stage,{...context,...outcome},failure);
      return outcome;
    }
    outcome.detection=failure.outcome==='UNKNOWN'?'UNKNOWN':'FAILED';
    throw new TelemetryFlushFailure(failure,outcome);
  }
}
