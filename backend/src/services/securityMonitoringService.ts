import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { activeAlertStatuses, alertStatuses, categories, eventTypes, exportColumns, severities, type MonitoringMeta } from '../../../shared/securityMonitoring.js';
import { monitoringLimits, readMonitoringConfig, securityRules } from '../config/securityMonitoring.js';
import { AppError } from '../middleware/security.js';
import { requestDiagnostic } from '../config/requestDiagnostics.js';
import { recordSecurityFact } from '../middleware/securityObservation.js';
import { alertById, alertDTO, documents, eventByKey, eventDTO, eventPage, eventWhere, publicEvent, rows, type EventFilter, type MonitoringClient } from '../models/securityMonitoringModel.js';
import { evaluateCandidates, lockCandidateSubjects } from './securityAlertService.js';

const iso = z.string().datetime({ offset: true });
const id = z.coerce.number().int().positive().max(2147483647);
const eventKey = z.string().regex(/^(?:a\.[1-9][0-9]{0,9}|s\.[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i);
const cursorSchema = z.object({ time: iso, id: z.string().min(1).max(80), hash: z.string().regex(/^[a-f0-9]{64}$/), from: iso.optional(), to: iso.optional() }).strict();
function invalid(message = 'Bộ lọc không hợp lệ.', code = 'INVALID_FILTER'): never { throw new AppError(400, message, code); }
export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  requestDiagnostic('VALIDATION', { issues: result.error.issues.map(issue => issue.code), unexpected: result.error.issues.flatMap(issue => issue.code === 'unrecognized_keys' ? issue.keys : []) });
  return invalid();
}
export function queryInput(url: URL) {
  const duplicates = [...new Set(url.searchParams.keys())].filter(key => url.searchParams.getAll(key).length !== 1);
  if (duplicates.length) { requestDiagnostic('QUERY', { names: url.searchParams.keys(), duplicates }); invalid(); }
  return Object.fromEntries(url.searchParams);
}
const filterFields = { from: iso.optional(), to: iso.optional(), severity: z.enum(severities).optional(), category: z.enum(categories as [string, ...string[]]).optional(),
  eventType: z.enum(eventTypes as [string, ...string[]]).optional(), source: z.enum(['ACTIVITY_LOG','BACKEND_GATE','BACKEND_AUTHORIZATION','BACKEND_AUTHENTICATION','BACKEND_OPERATIONAL']).optional(),
  actorUserId: id.optional(), targetUserId: id.optional(), requestId: z.string().uuid().optional(), q: z.string().max(80).optional(), includeSelf: z.enum(['true','false']).optional() };
const eventQuerySchema = z.object({ ...filterFields, limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().max(2048).optional() }).strict();
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function decodeCursor(value?: string) {
  if (!value) return;
  if (!/^[A-Za-z0-9_-]+$/.test(value)) invalid('Cursor không hợp lệ.', 'INVALID_CURSOR');
  try { return validate(cursorSchema, JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))); }
  catch { return invalid('Cursor không hợp lệ.', 'INVALID_CURSOR'); }
}
function encodeCursor(time: string, key: string, fingerprint: string, range?: { from: string; to: string }) { return Buffer.from(JSON.stringify({ time, id: key, hash: fingerprint, ...(range ? {from:range.from,to:range.to}: {}) })).toString('base64url'); }
function timeRange(from?: string, to?: string, days = 7, maximum = 31) {
  const end = to || new Date().toISOString(), start = from || new Date(Date.parse(end) - days * 86400000).toISOString();
  if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || Date.parse(start) >= Date.parse(end) || Date.parse(end) - Date.parse(start) > maximum * 86400000 || Date.parse(end) > Date.now() + 1000) invalid('Khoảng thời gian không hợp lệ.');
  return { from: start, to: end };
}
export function eventQuery(input: unknown) {
  const parsed = validate(eventQuerySchema, input), cursor = decodeCursor(parsed.cursor);
  const range = timeRange(parsed.from || cursor?.from, parsed.to || cursor?.to);
  const { limit, cursor: _, includeSelf, ...fields } = parsed;
  if (parsed.q && !/^(?:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|[1-9][0-9]{0,9}|[A-Z][A-Z0-9_]{0,63})$/i.test(parsed.q)) invalid('Chỉ tìm bằng Request ID, User ID hoặc event/reason code.');
  const filter = { ...fields, ...range, includeSelf: includeSelf === 'true' } as EventFilter;
  const fingerprint = hash(['events', filter]);
  if (cursor && (cursor.hash !== fingerprint || !eventKey.safeParse(cursor.id).success)) invalid('Cursor không khớp bộ lọc.', 'INVALID_CURSOR');
  return { filter, limit: limit || 25, cursor, fingerprint };
}
export async function monitoringMeta(client: MonitoringClient): Promise<MonitoringMeta> {
  const result = (await rows(client, "SELECT jsonb_build_object('last',max(recorded_at)) document FROM security_events"))[0].document;
  return { asOf: new Date().toISOString(), coverage: 'BACKEND_ONLY', collectionMode: 'BEST_EFFORT', collectionStatus: readMonitoringConfig().collectionStatus,
    completeness: 'NOT_GUARANTEED', lastRecordedAt: result.last, externalSources: { cloudflare: 'NOT_CONNECTED', vercelCdn: 'NOT_CONNECTED' } };
}
export async function listSecurityEvents(client: MonitoringClient, input: unknown) {
  const query = eventQuery(input), data = await eventPage(client, query.filter, query.limit, query.cursor);
  const hasMore = data.length > query.limit, page = data.slice(0, query.limit), last = page.at(-1);
  return { items: page.map(publicEvent), page: { limit: query.limit, hasMore, nextCursor: hasMore && last ? encodeCursor(last.occurredAt, last.eventKey, query.fingerprint, query.filter) : null }, filters: query.filter, meta: await monitoringMeta(client) };
}
export async function securityEventDetail(client: MonitoringClient, key: string) {
  validate(eventKey, key); const event = await eventByKey(client, key);
  if (!event) throw new AppError(404, 'Sự kiện không còn khả dụng hoặc đã hết thời hạn lưu.');
  return { event: publicEvent(event), meta: await monitoringMeta(client) };
}
const alertQuerySchema = z.object({ from: iso.optional(), to: iso.optional(), status: z.string().max(100).optional(), severity: z.enum(severities).optional(),
  ruleId: z.string().regex(/^R0[1-4]B?$/).optional(), subject: z.string().regex(/^(?:(?:actor|target|role):[1-9][0-9]{0,9}|ip:v[0-9]+:[a-f0-9]{64})$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().max(2048).optional() }).strict();
export async function listSecurityAlerts(client: MonitoringClient, input: unknown) {
  const parsed = validate(alertQuerySchema, input), cursor = decodeCursor(parsed.cursor);
  const statuses = parsed.status ? parsed.status.split(',') : activeAlertStatuses;
  if (!statuses.length || statuses.some(value => !alertStatuses.includes(value as any))) invalid();
  const range = parsed.from || parsed.to || cursor?.from || statuses.some(value => !activeAlertStatuses.includes(value as any)) ? timeRange(parsed.from || cursor?.from, parsed.to || cursor?.to) : undefined;
  const fingerprint = hash(['alerts', statuses, parsed.severity || null, parsed.ruleId || null, parsed.subject || null, range || null]);
  if (cursor && (cursor.hash !== fingerprint || !z.string().uuid().safeParse(cursor.id).success)) invalid('Cursor không khớp bộ lọc.', 'INVALID_CURSOR');
  const args: any[] = [statuses]; let where = 'a.status=ANY($1::text[])';
  const add = (sql: string, value: unknown) => { args.push(value); where += ' AND ' + sql.replace('?', '$' + args.length); };
  if (parsed.severity) add('a.severity=?', parsed.severity);
  if (parsed.ruleId) add('a.rule_id=?', parsed.ruleId);
  if (parsed.subject) add('a.subject_key=?', parsed.subject);
  if (range) { add('a.created_at>=?::timestamptz', range.from); add('a.created_at<?::timestamptz', range.to); }
  if (cursor) { args.push(cursor.time, cursor.id); where += ' AND (a.created_at,a.id)<($' + (args.length - 1) + '::timestamptz,$' + args.length + '::uuid)'; }
  const limit = parsed.limit || 25; args.push(limit + 1);
  const data = await documents(client, 'SELECT to_jsonb(a) document FROM security_alerts a WHERE ' + where + ' ORDER BY a.created_at DESC,a.id DESC LIMIT $' + args.length, args);
  const hasMore = data.length > limit, page = data.slice(0, limit), last = page.at(-1);
  return { items: page.map(alertDTO), page: { limit, hasMore, nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id, fingerprint, range) : null }, meta: await monitoringMeta(client) };
}
export async function securityAlertDetail(client: MonitoringClient, idValue: string) {
  validate(z.string().uuid(), idValue); const alert = await alertById(client, idValue);
  if (!alert) throw new AppError(404, 'Không tìm thấy cảnh báo.');
  const history = await documents(client, 'SELECT to_jsonb(h) document FROM security_alert_history h WHERE alert_id=$1 ORDER BY occurred_at,id', [idValue]);
  const evidence = [];
  for (const key of alert.sample_event_keys) { const event = await eventByKey(client, key); evidence.push({ eventKey: key, available: !!event, event: event ? publicEvent(event) : null }); }
  return { alert: alertDTO(alert), history: history.map(row => ({ id: row.id, occurredAt: row.occurred_at, actorUserId: row.actor_user_id, requestId: row.request_id, fromStatus: row.from_status, toStatus: row.to_status, reasonCode: row.reason_code, resultingVersion: row.resulting_version })), evidence, meta: await monitoringMeta(client) };
}
export async function securityOverview(client: MonitoringClient, input: Record<string, string>) {
  const { bucket, ...filters } = input;
  if (bucket && !['hour','day'].includes(bucket)) invalid();
  const query = eventQuery(filters), condition = eventWhere(query.filter);
  const args = [...condition.args, bucket || 'day'];
  const timeBucket="date_trunc($"+args.length+",f.occurred_at AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'";
  // One feed scan for totals and all charts, rather than scanning the union four times.
  const groups=await documents(client,"SELECT jsonb_build_object('group',GROUPING(f.severity,f.category,"+timeBucket+"),'severity',f.severity,'category',f.category,'bucketStart',"+timeBucket+",'count',count(*),'authenticationFailures',count(*) FILTER(WHERE f.event_type='LOGIN_FAILED'),'authorizationDenied',count(*) FILTER(WHERE f.event_type='AUTHORIZATION_DENIED')) document FROM security_event_feed f WHERE "+condition.sql+" GROUP BY GROUPING SETS ((),(f.severity),(f.category),("+timeBucket+"))",args);
  const counts=groups.find(group=>group.group===7)!;
  const bySeverity=groups.filter(group=>group.group===3).map(group=>({severity:group.severity,count:group.count}));
  const byCategory=groups.filter(group=>group.group===5).map(group=>({category:group.category,count:group.count}));
  const overTime=groups.filter(group=>group.group===6).map(group=>({bucketStart:group.bucketStart,count:group.count})).sort((a,b)=>Date.parse(a.bucketStart)-Date.parse(b.bucketStart));
  const alerts = (await rows(client, "SELECT count(*)::integer open,count(*) FILTER(WHERE severity IN ('HIGH','CRITICAL'))::integer high_critical FROM security_alerts WHERE status=ANY($1::text[])", [activeAlertStatuses]))[0];
  return { counts: { totalEvents: counts.count, authenticationFailures: counts.authenticationFailures, authorizationDenied: counts.authorizationDenied, openAlerts: alerts.open, highCriticalAlerts: alerts.high_critical }, bySeverity, byCategory, overTime,
    recentEvents: (await eventPage(client, query.filter, 5)).slice(0,5).map(publicEvent), recentAlerts: (await listSecurityAlerts(client, { limit: '5' })).items,
    filters: query.filter, bucket: bucket || 'day', timeZone: 'Asia/Ho_Chi_Minh', meta: await monitoringMeta(client) };
}
export async function exportSecurityEvents(client: MonitoringClient, input: unknown) {
  const parsed = eventQuery(input);
  if (parsed.cursor || (input as any)?.limit !== undefined) invalid('Export không nhận cursor/limit.');
  const data = await eventPage(client, parsed.filter, monitoringLimits.exportRows);
  if (data.length > monitoringLimits.exportRows) throw new AppError(413, 'Hãy thu hẹp khoảng thời gian xuất.', 'EXPORT_LIMIT_EXCEEDED');
  const result = { columns: [...exportColumns], rows: data.map(event => Object.fromEntries(exportColumns.map(key => [key, event[key]]))), filters: parsed.filter, meta: await monitoringMeta(client) };
  if (Buffer.byteLength(JSON.stringify(result)) > monitoringLimits.exportBytes) throw new AppError(413, 'Dữ liệu xuất vượt giới hạn2 MiB.', 'EXPORT_LIMIT_EXCEEDED');
  recordSecurityFact('MONITORING_EXPORTED','EXPORT_PREPARED',{ stage:'MONITORING',rowCount:data.length },false);
  return result;
}
export async function reconcileSecurityEvents(client: MonitoringClient, input: unknown) {
  const parsed = validate(z.object({ from: iso.optional(), to: iso.optional(), cursor: z.string().max(2048).optional() }).strict(), input);
  const cursor = decodeCursor(parsed.cursor), range = timeRange(parsed.from || cursor?.from, parsed.to || cursor?.to, 15 / 1440, 1), fingerprint = hash(['reconcile', range]);
  if (cursor && (cursor.hash !== fingerprint || (cursor.id!=='START'&&!eventKey.safeParse(cursor.id).success))) invalid('Cursor không hợp lệ.', 'INVALID_CURSOR');
  const args: any[] = [range.from, range.to, securityRules.flatMap(rule => rule.events)];
  let where = "f.context_quality='CAPTURED' AND f.occurred_at >= $1::timestamptz AND f.occurred_at < $2::timestamptz AND f.event_type=ANY($3::text[])";
  if (cursor&&cursor.id!=='START') { args.push(cursor.time,cursor.id); where += ' AND (f.occurred_at,f.event_key)>($4::timestamptz,$5::text)'; }
  const candidates = (await documents(client, 'SELECT to_jsonb(f) document FROM security_event_feed f WHERE ' + where + ' ORDER BY f.occurred_at,f.event_key LIMIT 1001', args)).map(eventDTO);
  const deadline = Date.now() + 5000, subjects = new Set<string>(), selected = [];
  // A bounded slice, processed in chronological order; a partial response never claims full coverage.
  for (const event of candidates.slice(0,1000)) { const key = String(event.actorUserId) + ':' + String(event.targetUserId) + ':' + String(event.clientKey) + ':' + String(event.metadata.targetRoleId); if (!subjects.has(key) && subjects.size >= 100) break; subjects.add(key); selected.push(event); }
  let examined = 0; const totals = { evaluated:0,opened:0,updated:0,suppressed:0 };
  // Lock the complete subject set in a global order before processing chronological slices.
  // Otherwise multiple slices could acquire A/B then B/A and deadlock with another invocation.
  await lockCandidateSubjects(client,selected);
  for (const event of selected) {
    if (Date.now()+500>=deadline) break;
    const result=await evaluateCandidates(client,[event],deadline);
    for (const key of Object.keys(totals)) totals[key]+=result[key];
    if (result.partial) break;
    examined++;
  }
  const last=selected[examined-1], partial=examined<candidates.length, runId=randomUUID();
  recordSecurityFact('ALERT_RECONCILIATION_REQUESTED','RECONCILIATION_REQUESTED',{stage:'MONITORING',runId,examined,evaluated:totals.evaluated,partial},false);
  return {runId,examined,...totals,partial,range,nextCursor:partial?encodeCursor(last?.occurredAt||range.from,last?.eventKey||'START',fingerprint,range):null,meta:await monitoringMeta(client)};
}
