import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from './database.js';
import { config } from '../config/runtime.js';
import { monitoringLimits } from '../config/securityMonitoring.js';
import { eventDefinitions, selfMonitoringEvents, type SecurityAlertDTO, type SecurityEventDTO } from '../../../shared/securityMonitoring.js';
import { sanitizeSecurityMetadata } from '../middleware/securityObservation.js';

export type MonitoringClient = Pick<PoolClient, 'query'>;
export interface EventFilter { from: string; to: string; severity?: string; category?: string; eventType?: string; source?: string; actorUserId?: number; targetUserId?: number; requestId?: string; q?: string; includeSelf?: boolean; }
export async function rows(client: MonitoringClient, sql: string, args: any[] = []): Promise<any[]> { return (await client.query(sql, args)).rows; }
export async function documents(client: MonitoringClient, sql: string, args: any[] = []) { return (await rows(client, sql, args)).map(row => row.document); }
// Preserve PostgreSQL's microsecond timestamp strings; Date round-tripping loses event ordering.
export function eventDTO(row: any): SecurityEventDTO {
  return { eventKey: row.event_key, occurredAt: row.occurred_at, recordedAt: row.recorded_at, requestId: row.request_id,
    eventType: row.event_type, category: row.category, severity: row.severity, source: row.source,
    actorUserId: row.actor_user_id, targetUserId: row.target_user_id, actorRole: row.actor_role, actorAssurance: row.actor_assurance,
    method: row.method, routeTemplate: row.route_template, statusCode: row.status_code, decision: row.decision, reasonCode: row.reason_code,
    metadata: sanitizeSecurityMetadata(row.metadata), contextQuality: row.context_quality, clientKey: row.client_key, clientKeyVersion: row.client_key_version };
}
export function publicEvent(event: SecurityEventDTO) { const { clientKey, clientKeyVersion, ...safe } = event; return safe; }
export function alertDTO(row: any): SecurityAlertDTO {
  return { id: row.id, ruleId: row.rule_id, ruleVersion: row.rule_version, subjectKey: row.subject_key, subjectKind: row.subject_kind,
    severity: row.severity, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at, firstMatchedAt: row.first_matched_at,
    lastMatchedAt: row.last_matched_at, triggerCount: row.trigger_count, latestWindowCount: row.latest_window_count,
    thresholdSnapshot: row.threshold_snapshot, windowSecondsSnapshot: row.window_seconds_snapshot, evidenceStart: row.evidence_start,
    evidenceEnd: row.evidence_end, sampleEventKeys: row.sample_event_keys, statusVersion: row.status_version, resolutionCode: row.resolution_code, closedAt: row.closed_at };
}
export function eventWhere(filter: EventFilter, args: any[] = []) {
  const clauses: string[] = [];
  const bind = (value: any) => { args.push(value); return '$' + args.length; };
  clauses.push('f.occurred_at >= ' + bind(filter.from) + '::timestamptz', 'f.occurred_at < ' + bind(filter.to) + '::timestamptz');
  for (const [property, column] of Object.entries({ severity: 'severity', category: 'category', eventType: 'event_type', source: 'source', actorUserId: 'actor_user_id', targetUserId: 'target_user_id', requestId: 'request_id' })) {
    if (filter[property] !== undefined) clauses.push('f.' + column + '=' + bind(filter[property]));
  }
  if (!filter.includeSelf) clauses.push('NOT (f.event_type=ANY(' + bind(selfMonitoringEvents) + '::text[]))');
  if (filter.q) {
    const reference = bind(filter.q);
    if (/^[a-f0-9-]{36}$/i.test(filter.q)) clauses.push('f.request_id=' + reference + '::uuid');
    else if (/^[1-9][0-9]*$/.test(filter.q)) clauses.push('(f.actor_user_id::text=' + reference + ' OR f.target_user_id::text=' + reference + ')');
    else clauses.push('(f.event_type=' + reference + ' OR f.reason_code=' + reference + ')');
  }
  return { sql: clauses.join(' AND '), args };
}
export async function eventPage(client: MonitoringClient, filter: EventFilter, limit: number, cursor?: { time: string; id: string }) {
  const query = eventWhere(filter);
  if (cursor) { query.args.push(cursor.time, cursor.id); query.sql += ' AND (f.occurred_at,f.event_key)<($' + (query.args.length - 1) + '::timestamptz,$' + query.args.length + '::text)'; }
  query.args.push(limit + 1);
  return (await documents(client, 'SELECT to_jsonb(f) document FROM security_event_feed f WHERE ' + query.sql + ' ORDER BY f.occurred_at DESC,f.event_key DESC LIMIT $' + query.args.length, query.args)).map(eventDTO);
}
export async function eventByKey(client: MonitoringClient, key: string) {
  const result = await documents(client, 'SELECT to_jsonb(f) document FROM security_event_feed f WHERE f.event_key=$1', [key]);
  return result[0] ? eventDTO(result[0]) : null;
}
export async function alertById(client: MonitoringClient, id: string) { return (await documents(client, 'SELECT to_jsonb(a) document FROM security_alerts a WHERE id=$1', [id]))[0] || null; }
export async function ruleLock(client: MonitoringClient, rule: string, subject: string) {
  const hash = createHash('sha256').update(rule + '\0' + subject).digest().readInt32BE(0);
  await client.query('SELECT pg_advisory_xact_lock($1::integer,$2::integer)', [0x4c554d53, hash]);
}
export async function persistFacts(client: MonitoringClient, observation: import('../middleware/securityObservation.js').Observation) {
  for (const fact of observation.facts) {
    const [category, severity] = eventDefinitions[fact.eventType];
    const source = category === 'ZERO_TRUST' ? 'BACKEND_GATE' : category === 'AUTHORIZATION' ? 'BACKEND_AUTHORIZATION' : category === 'AUTHENTICATION' ? 'BACKEND_AUTHENTICATION' : 'BACKEND_OPERATIONAL';
    const decision = observation.statusCode >= 500 ? 'ERROR' : observation.statusCode >= 400 ? 'DENY' : 'ALLOW';
    await client.query('INSERT INTO security_events(id,dedup_key,occurred_at,request_id,event_type,category,severity,actor_user_id,target_user_id,actor_assurance,actor_role,method,route_template,status_code,source,decision,reason_code,client_key,client_key_version,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) ON CONFLICT DO NOTHING',
      [fact.id, observation.requestId + ':' + fact.eventType + ':' + fact.reasonCode, fact.occurredAt, observation.requestId, fact.eventType, category, severity,
        observation.actorUserId, fact.metadata.targetUserId ?? null, observation.actorAssurance, observation.actorRole, observation.method, observation.routeTemplate,
        observation.statusCode, source, decision, fact.reasonCode, observation.clientKey, observation.clientKeyVersion, JSON.stringify(fact.metadata)]);
  }
}
export async function committedCandidates(client: MonitoringClient, observation: import('../middleware/securityObservation.js').Observation) {
  const keys = observation.facts.map(fact => 's.' + fact.id);
  if (observation.committed) keys.push(...observation.auditIds.map(id => 'a.' + id));
  if (!keys.length) return [];
  const data = await documents(client, 'SELECT to_jsonb(f) document FROM security_event_feed f WHERE f.event_key=ANY($1::text[]) AND f.request_id=$2 AND f.context_quality=\'CAPTURED\' ORDER BY f.occurred_at,f.event_key', [keys, observation.requestId]);
  return data.map(eventDTO);
}
function borrowWithin(deadline: number): Promise<PoolClient> {
  return new Promise((resolve, reject) => {
    let finished = false;
    const timer = setTimeout(() => { finished = true; reject(new Error('MONITORING_ACQUIRE_TIMEOUT')); }, Math.max(1, Math.min(200, deadline - Date.now())));
    pool.connect().then(client => { clearTimeout(timer); if (finished) client.release(); else { finished = true; resolve(client); } }, error => { clearTimeout(timer); if (!finished) { finished = true; reject(error); } });
  });
}
export async function telemetryTransaction<T>(deadline: number, fn: (client: MonitoringClient) => Promise<T>): Promise<T> {
  if (Date.now() >= deadline) throw new Error('MONITORING_DEADLINE');
  const client = await borrowWithin(deadline); let broken = false;
  try {
    await client.query('BEGIN');
    await client.query('SELECT set_config($1,$2,true),set_config($3,$4,true),set_config($5,$6,true),set_config($7,$8,true)', ['search_path', config.schema, 'statement_timeout', String(Math.max(1, Math.min(monitoringLimits.queryMs, deadline - Date.now()))), 'lock_timeout', String(monitoringLimits.lockMs), 'TimeZone', 'UTC']);
    const result = await fn(client);
    if (Date.now() >= deadline) throw new Error('MONITORING_DEADLINE');
    await client.query('COMMIT'); return result;
  } catch (error) { try { await client.query('ROLLBACK'); } catch { broken = true; } throw error; }
  finally { client.release(broken ? new Error('MONITORING_CONNECTION_FAILED') : undefined); }
}
