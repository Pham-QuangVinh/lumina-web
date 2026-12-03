import { z } from 'zod';
import { monitoringPermissions, transitionReasons } from '../../../shared/securityMonitoring.js';
import { readMonitoringConfig, securityRules } from '../config/securityMonitoring.js';
import { AppError, authorize, csrf } from '../middleware/security.js';
import { currentObservation, markObservationCommitted, recordSecurityFact } from '../middleware/securityObservation.js';
import { currentDatabaseClient, requestDatabase, transaction } from '../models/database.js';
import { diagnosticRequestId, diagnosticResource, measureRequestPhase, requestDiagnostic } from '../config/requestDiagnostics.js';
import { consumeMonitoringQuota } from '../services/securityMonitoringQuota.js';
import { changeAlertStatus } from '../services/securityAlertService.js';
import { exportSecurityEvents, listSecurityAlerts, listSecurityEvents, queryInput, reconcileSecurityEvents, securityAlertDetail, securityEventDetail, securityOverview, validate } from '../services/securityMonitoringService.js';

export async function handleSecurityMonitoring(req: Request, user: any, parts: string[]) {
  const [, resource, id] = parts, manage = req.method === 'PUT' || resource === 'reconcile';
  authorize(user, manage ? monitoringPermissions.manage : monitoringPermissions.view);
  if (req.method !== 'GET') csrf(req,user);
  if (!readMonitoringConfig().enabled) throw new AppError(503,'Security Monitoring đang tắt.','MONITORING_DISABLED');
  const action=resource==='export'?'export':resource==='reconcile'?'reconcile':req.method==='PUT'?'status':'read';
  diagnosticResource(resource);
  let stage='QUOTA';
  try {
    // Both phases own their transaction. Never acquire a second pool connection
    // while holding a request transaction, or commit another caller's work.
    if (currentDatabaseClient()) throw new Error('Monitoring requires an independent transaction boundary');
    await consumeMonitoringQuota('monitoring-'+action+':'+user.id,({export:5,reconcile:4,status:30,read:120})[action]);
    stage='ACTION_SETUP';
    const result = await measureRequestPhase('ACTION_TRANSACTION', () => transaction(async () => {
      const client=requestDatabase();
      await client.query("SELECT set_config('TimeZone','UTC',true),set_config('statement_timeout','750ms',true),set_config('lock_timeout','100ms',true)");
      stage='ACTION';
      let body: any;
      if (req.method==='GET') {
        const input=queryInput(new URL(req.url));
        if (id || resource==='rules') validate(z.object({}).strict(),input);
        if (resource==='overview'&&!id) body=await securityOverview(client,input);
        else if (resource==='events') body=id?await securityEventDetail(client,id):await listSecurityEvents(client,input);
        else if (resource==='alerts') body=id?await securityAlertDetail(client,id):await listSecurityAlerts(client,input);
        else if (resource==='rules'&&!id) body={rules:securityRules.map(rule=>({...rule})),editable:false};
        else throw new AppError(404,'Không tìm thấy API Monitoring.');
        recordSecurityFact('MONITORING_DATA_READ','READ_COMPLETED',{stage:'MONITORING'},false);
      } else if (req.method==='POST'&&resource==='export'&&!id) body=await exportSecurityEvents(client,await req.json());
      else if (req.method==='POST'&&resource==='reconcile'&&!id) body=await reconcileSecurityEvents(client,await req.json());
      else if (req.method==='PUT'&&resource==='alerts'&&id) {
        validate(z.string().uuid(),id);
        const command=validate(z.object({operationId:z.string().uuid(),expectedVersion:z.number().int().positive(),toStatus:z.enum(['ACKNOWLEDGED','INVESTIGATING','RESOLVED','FALSE_POSITIVE']),reasonCode:z.enum(Object.values(transitionReasons).flat() as [string,...string[]])}).strict(),await req.json());
        body=await changeAlertStatus(client,id,command,user.id,diagnosticRequestId() || currentObservation()?.requestId || crypto.randomUUID());
      } else throw new AppError(405,'Phương thức Monitoring không được hỗ trợ.');
      stage='ACTION_COMMIT';
      return body;
    }));
    markObservationCommitted(true);
    return result;
  } catch(error:any) {
    markObservationCommitted(false);
    requestDiagnostic(stage,{error});
    if(error instanceof AppError||error instanceof SyntaxError) throw error;
    throw new AppError(503,'Không thể truy vấn Security Monitoring. Hãy kiểm tra migration/quyền hoặc thử lại.','MONITORING_UNAVAILABLE');
  }
}
