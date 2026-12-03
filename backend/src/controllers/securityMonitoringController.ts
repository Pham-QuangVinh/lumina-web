import { z } from 'zod';
import { monitoringPermissions, transitionReasons } from '../../../shared/securityMonitoring.js';
import { readMonitoringConfig, securityRules } from '../config/securityMonitoring.js';
import { AppError, authorize, csrf, throttle } from '../middleware/security.js';
import { currentObservation, recordSecurityFact } from '../middleware/securityObservation.js';
import { requestDatabase } from '../models/database.js';
import { changeAlertStatus } from '../services/securityAlertService.js';
import { exportSecurityEvents, listSecurityAlerts, listSecurityEvents, queryInput, reconcileSecurityEvents, securityAlertDetail, securityEventDetail, securityOverview, validate } from '../services/securityMonitoringService.js';

export async function handleSecurityMonitoring(req: Request, user: any, parts: string[]) {
  const [, resource, id] = parts, manage = req.method === 'PUT' || resource === 'reconcile';
  authorize(user, manage ? monitoringPermissions.manage : monitoringPermissions.view);
  if (req.method !== 'GET') csrf(req,user);
  if (!readMonitoringConfig().enabled) throw new AppError(503,'Security Monitoring đang tắt.','MONITORING_DISABLED');
  const client=requestDatabase();
  const action=resource==='export'?'export':resource==='reconcile'?'reconcile':req.method==='PUT'?'status':'read';
  let isolated=false;
  try {
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    await client.query("SET LOCAL statement_timeout='750ms'");
    await client.query("SET LOCAL lock_timeout='100ms'");
    await throttle('monitoring-'+action+':'+user.id,({export:5,reconcile:4,status:30,read:120})[action]);
    // Preserve only the quota on failed Monitoring requests; action writes remain atomic.
    // No second pool connection is held while this request has an open transaction.
    await client.query('SAVEPOINT lumina_monitoring_action');isolated=true;
    let body: any;
    if (req.method==='GET') {
      const input=queryInput(new URL(req.url));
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
      body=await changeAlertStatus(client,id,command,user.id,currentObservation()?.requestId || crypto.randomUUID());
    } else throw new AppError(405,'Phương thức Monitoring không được hỗ trợ.');
    await client.query('RELEASE SAVEPOINT lumina_monitoring_action');isolated=false;
    return body;
  } catch(error:any) {
    if(isolated){await client.query('ROLLBACK TO SAVEPOINT lumina_monitoring_action');await client.query('RELEASE SAVEPOINT lumina_monitoring_action');}
    if(error instanceof AppError||error instanceof SyntaxError) throw error;
    throw new AppError(503,'Không thể truy vấn Security Monitoring. Hãy kiểm tra migration/quyền hoặc thử lại.','MONITORING_UNAVAILABLE');
  }
}
