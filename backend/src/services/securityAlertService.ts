import { createHash, randomUUID } from 'node:crypto';
import { activeAlertStatuses, allowedTransitions, transitionReasons, type SecurityEventDTO, type SecurityRule } from '../../../shared/securityMonitoring.js';
import { securityRules } from '../config/securityMonitoring.js';
import { AppError } from '../middleware/security.js';
import { alertById, alertDTO, documents, rows, ruleLock, type MonitoringClient } from '../models/securityMonitoringModel.js';

export interface RuleSubject { key: string; kind: 'ACTOR' | 'TARGET' | 'ROLE' | 'CLIENT'; userId: number | null; roleId: number | null; }
const privileged = ['product.delete', 'order.edit', 'inventory.edit'];
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export function subjectFor(rule: SecurityRule, event: SecurityEventDTO): RuleSubject | null {
  if (event.contextQuality !== 'CAPTURED' || !rule.events.includes(event.eventType)) return null;
  const subject = (kind: RuleSubject['kind'], id: number): RuleSubject => ({ key: kind.toLowerCase() + ':' + id, kind, userId: kind === 'ROLE' ? null : id, roleId: kind === 'ROLE' ? id : null });
  if (rule.subject === 'TARGET') return event.targetUserId ? subject('TARGET', event.targetUserId) : null;
  if (rule.subject === 'ACTOR') return event.actorUserId ? subject('ACTOR', event.actorUserId) : null;
  if (rule.subject === 'UNKNOWN_CLIENT') return !event.targetUserId && event.clientKey && event.clientKeyVersion ? { key: 'ip:' + event.clientKeyVersion + ':' + event.clientKey, kind: 'CLIENT', userId: null, roleId: null } : null;
  if ((event.eventType === 'ROLE_CHANGED' && event.metadata.newRole === 'Admin') || (event.eventType === 'USER_CREATED' && event.actorUserId && event.metadata.assignedRole === 'Admin')) return event.targetUserId ? subject('TARGET', event.targetUserId) : null;
  if (event.eventType === 'PERMISSION_CHANGED' && Array.isArray(event.metadata.addedPermissions) && event.metadata.addedPermissions.some(value => privileged.includes(value)) && Number(event.metadata.targetRoleId) > 0) return subject('ROLE', Number(event.metadata.targetRoleId));
  return null;
}
export async function lockCandidateSubjects(client: MonitoringClient, candidates: SecurityEventDTO[]) {
  const locks=new Map<string,{rule:string;subject:string}>();
  for(const event of candidates)for(const rule of securityRules){const subject=rule.enabled?subjectFor(rule,event):null;if(subject)locks.set(rule.id+':'+subject.key,{rule:rule.id,subject:subject.key});}
  for(const key of [...locks.keys()].sort()){const entry=locks.get(key)!;await ruleLock(client,entry.rule,entry.subject);}
}
function preciseTime(value: string) {
  // Normalize offsets and fractional width together, retaining PostgreSQL microseconds.
  // Comparing .123Z with .123000Z lexically would incorrectly treat the same instant as newer.
  const match = value.match(/^(.*T\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:\d\d)$/);
  if(match)return new Date(match[1]+match[3]).toISOString().slice(0,19)+'.'+(match[2]||'').padEnd(6,'0').slice(0,6)+'Z';
  return new Date(value).toISOString().slice(0,-1)+'000Z';
}
function later(event: SecurityEventDTO, alert: any) {
  const eventTime = preciseTime(event.occurredAt), prior = preciseTime(alert.last_matched_at);
  return eventTime > prior || (eventTime === prior && event.eventKey > alert.last_event_key);
}
async function matchedEvidence(client: MonitoringClient, rule: SecurityRule, subject: RuleSubject, event: SecurityEventDTO, windowSeconds: number) {
  const args: any[] = [rule.events, event.occurredAt, windowSeconds, event.eventKey];
  let condition: string;
  if (subject.kind === 'ACTOR') { args.push(subject.userId); condition = 'f.actor_user_id=$5'; }
  else if (subject.kind === 'CLIENT') { args.push(event.clientKey, event.clientKeyVersion); condition = 'f.target_user_id IS NULL AND f.client_key=$5 AND f.client_key_version=$6'; }
  else if (rule.subject === 'PRIVILEGE' && subject.kind === 'ROLE') { args.push(String(subject.roleId), privileged); condition = "f.event_type='PERMISSION_CHANGED' AND f.metadata->>'targetRoleId'=$5 AND (f.metadata->'addedPermissions') ?| $6::text[]"; }
  else { args.push(subject.userId); condition = 'f.target_user_id=$5'; if (rule.subject === 'PRIVILEGE') condition += " AND ((f.event_type='ROLE_CHANGED' AND f.metadata->>'newRole'='Admin') OR (f.event_type='USER_CREATED' AND f.actor_user_id IS NOT NULL AND f.metadata->>'assignedRole'='Admin'))"; }
  return (await rows(client, "WITH matched AS (SELECT f.event_key,f.occurred_at FROM security_event_feed f WHERE f.context_quality='CAPTURED' AND f.event_type=ANY($1::text[]) AND f.occurred_at>$2::timestamptz-($3::integer*interval '1 second') AND (f.occurred_at,f.event_key)<=($2::timestamptz,$4::text) AND " + condition + ") SELECT jsonb_build_object('count',count(*),'firstAt',min(occurred_at),'lastAt',max(occurred_at),'keys',ARRAY(SELECT event_key FROM matched ORDER BY occurred_at DESC,event_key DESC LIMIT 10)) document FROM matched", args))[0].document;
}
export async function evaluateCandidates(client: MonitoringClient, candidates: SecurityEventDTO[], deadline: number) {
  const work = candidates.flatMap(event => securityRules.filter(rule => rule.enabled).map(rule => ({ event, rule, subject: subjectFor(rule, event) })).filter(item => item.subject));
  work.sort((a, b) => compare(a.rule.id + ':' + a.subject!.key, b.rule.id + ':' + b.subject!.key) || compare(preciseTime(a.event.occurredAt), preciseTime(b.event.occurredAt)) || compare(a.event.eventKey, b.event.eventKey));
  const result = { evaluated: 0, opened: 0, updated: 0, suppressed: 0, partial: false };
  const locks = new Set<string>();
  for (const { event, rule, subject } of work) {
    if (Date.now() + 150 >= deadline) { result.partial = true; break; }
    const group = rule.id + ':' + subject!.key;
    if (!locks.has(group)) { await ruleLock(client, rule.id, subject!.key); locks.add(group); }
    const previous = (await documents(client, 'SELECT to_jsonb(a) document FROM security_alerts a WHERE rule_id=$1 AND subject_key=$2 ORDER BY created_at DESC,id DESC LIMIT 1', [rule.id, subject!.key]))[0];
    const active = previous && activeAlertStatuses.includes(previous.status);
    if (previous && (!later(event, previous) || (!active && Date.now() < Date.parse(previous.closed_at) + rule.cooldownSeconds * 1000))) { result.suppressed++; continue; }
    const evidence = await matchedEvidence(client, rule, subject!, event, active ? previous.window_seconds_snapshot : rule.windowSeconds);
    result.evaluated++;
    if (Number(evidence.count) < (active ? 1 : rule.threshold)) continue;
    if (active) {
      await client.query('UPDATE security_alerts SET updated_at=clock_timestamp(),last_matched_at=$2,latest_window_count=$3,last_event_key=$4,evidence_start=$5,evidence_end=$2,sample_event_keys=$6 WHERE id=$1 AND status=ANY($7::text[])', [previous.id, evidence.lastAt, Number(evidence.count), evidence.keys[0], evidence.firstAt, JSON.stringify(evidence.keys), activeAlertStatuses]);
      result.updated++; continue;
    }
    const id = randomUUID();
    await client.query("INSERT INTO security_alerts(id,rule_id,rule_version,subject_key,subject_kind,subject_user_id,subject_role_id,severity,status,first_matched_at,last_matched_at,trigger_count,latest_window_count,threshold_snapshot,window_seconds_snapshot,last_event_key,evidence_start,evidence_end,sample_event_keys) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'OPEN',$9,$10,$11,$11,$12,$13,$14,$9,$10,$15)",
      [id, rule.id, rule.version, subject!.key, subject!.kind, subject!.userId, subject!.roleId, rule.severity, evidence.firstAt, evidence.lastAt, Number(evidence.count), rule.threshold, rule.windowSeconds, evidence.keys[0], JSON.stringify(evidence.keys)]);
    await client.query("INSERT INTO security_alert_history(id,alert_id,operation_id,command_hash,to_status,reason_code,resulting_version) VALUES($1,$2,$2,$3,'OPEN','RULE_THRESHOLD_REACHED',1)", [randomUUID(), id, createHash('sha256').update('OPEN:' + id).digest('hex')]);
    result.opened++;
  }
  return result;
}
export interface AlertCommand { operationId: string; expectedVersion: number; toStatus: string; reasonCode: string; }
export async function changeAlertStatus(client: MonitoringClient, id: string, command: AlertCommand, userId: number, requestId: string) {
  let alert = await alertById(client, id); if (!alert) throw new AppError(404, 'Không tìm thấy cảnh báo.');
  await ruleLock(client, alert.rule_id, alert.subject_key);
  alert = await alertById(client, id);
  const hash = createHash('sha256').update(JSON.stringify([command.expectedVersion, command.toStatus, command.reasonCode])).digest('hex');
  const history = (await rows(client, 'SELECT command_hash,resulting_version FROM security_alert_history WHERE alert_id=$1 AND operation_id=$2', [id, command.operationId]))[0];
  if (history) {
    if (history.command_hash !== hash) throw new AppError(409, 'Operation ID đã được dùng cho nội dung khác.', 'IDEMPOTENCY_CONFLICT');
    return { alert: alertDTO(alert), operation: { id: command.operationId, alreadyApplied: true, appliedVersion: history.resulting_version } };
  }
  if (alert.status_version !== command.expectedVersion) throw new AppError(409, 'Cảnh báo đã thay đổi. Hãy tải lại.', 'ALERT_VERSION_CONFLICT');
  if (!allowedTransitions[alert.status]?.includes(command.toStatus) || !transitionReasons[command.toStatus]?.includes(command.reasonCode)) throw new AppError(409, 'Chuyển trạng thái hoặc lý do không hợp lệ.', 'INVALID_TRANSITION');
  const terminal = ['RESOLVED', 'FALSE_POSITIVE'].includes(command.toStatus);
  await client.query('UPDATE security_alerts SET status=$2,status_version=status_version+1,updated_at=clock_timestamp(),last_reviewed_by=$3,closed_at=CASE WHEN $4 THEN clock_timestamp() ELSE NULL END,resolution_code=CASE WHEN $4 THEN $5::text ELSE NULL END WHERE id=$1', [id, command.toStatus, userId, terminal, command.reasonCode]);
  await client.query('INSERT INTO security_alert_history(id,alert_id,actor_user_id,request_id,operation_id,command_hash,from_status,to_status,reason_code,resulting_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [randomUUID(), id, userId, requestId, command.operationId, hash, alert.status, command.toStatus, command.reasonCode, alert.status_version + 1]);
  return { alert: alertDTO(await alertById(client, id)), operation: { id: command.operationId, alreadyApplied: false, appliedVersion: alert.status_version + 1 } };
}
