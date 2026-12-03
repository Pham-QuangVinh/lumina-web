import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { auditPermissionNames, eventDefinitions, reasonCodes, type ActorAssurance, type SecurityEventType, type SecurityMetadata, type SecurityReason } from '../../../shared/securityMonitoring.js';
import { monitoringLimits, readMonitoringConfig } from '../config/securityMonitoring.js';
import { canonicalApiPath } from '../../../shared/zeroTrust.js';
import { apiPath } from '../config/apiPath.js';

export interface SecurityFact { id: string; occurredAt: string; eventType: SecurityEventType; reasonCode: SecurityReason; metadata: SecurityMetadata; primary: boolean; }
export interface Observation {
  requestId: string; startedAt: number; method: string; routeTemplate: string; actorUserId: number | null; actorRole: string | null;
  actorAssurance: ActorAssurance; clientKey: string | null; clientKeyVersion: string | null; facts: SecurityFact[];
  auditIds: number[]; committed: boolean; statusCode: number;
}
const observations = new AsyncLocalStorage<Observation>();
const roles = new Set(['Admin', 'Employee', 'Guest']);
const statuses = new Set(['Pending', 'Active', 'Locked', 'Disabled']);
const permissions = new Set<string>(auditPermissionNames);
const positiveId = (value: unknown): value is number => Number.isInteger(value) && Number(value) > 0 && Number(value) <= 2147483647;

// Every field is enumerated; unknown keys and arbitrary text are never persisted.
export function sanitizeSecurityMetadata(input: unknown): SecurityMetadata {
  const result: SecurityMetadata = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return result;
  for (const [key, value] of Object.entries(input)) {
    if (['targetUserId', 'actorUserId', 'targetRoleId', 'rowCount', 'examined', 'evaluated'].includes(key) && Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 2147483647) result[key] = Number(value);
    else if (['oldRole', 'newRole', 'assignedRole'].includes(key) && roles.has(String(value))) result[key] = String(value);
    else if (['oldStatus', 'newStatus'].includes(key) && statuses.has(String(value))) result[key] = String(value);
    else if (['addedPermissions', 'removedPermissions'].includes(key) && Array.isArray(value) && value.length <= 50 && value.every(item => typeof item === 'string' && permissions.has(item))) result[key] = [...new Set(value as string[])].sort();
    else if (key === 'requiredPermission' && typeof value === 'string' && permissions.has(value)) result[key] = value;
    else if (key === 'stage' && ['GATE', 'AUTH', 'RBAC', 'CSRF', 'PROXY', 'ORIGIN', 'METHOD', 'MEDIA', 'SMTP', 'MONITORING'].includes(String(value))) result[key] = String(value);
    else if (key === 'runId' && typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value)) result[key] = value.toLowerCase();
    else if (key === 'partial' && typeof value === 'boolean') result[key] = value;
  }
  return Buffer.byteLength(JSON.stringify(result)) <= monitoringLimits.metadataBytes ? result : {};
}
export function routeTemplate(pathname: string) {
  // Use the dispatcher's path grammar, without URL parsing that could turn a
  // malformed path into a supported one. Query/fragment data never enters logs.
  const parts = apiPath(canonicalApiPath(pathname.split(/[?#]/,1)[0]));
  if (!parts) return '/api/:unmatched';
  const [resource, id, action] = parts;
  const validId = (value: string) => /^[1-9][0-9]*$/.test(value) && positiveId(Number(value));
  if (id && ['products','categories','suppliers','customers','employees','users','notifications','orders','my-orders'].includes(resource)) {
    if (!validId(id)) return '/api/:unmatched';
    return '/api/'+resource+'/:id'+(action?'/'+action:'');
  }
  if (resource==='security-monitoring' && action) return '/api/security-monitoring/'+id+'/:id';
  if (resource==='media') return '/api/media/:key';
  if (resource==='store' && action) {
    if (id==='products') return validId(action)?'/api/store/products/:id':'/api/:unmatched';
    return '/api/store/media/:key';
  }
  // All remaining segments are registered static literals, never parameters.
  return '/api/'+parts.join('/');
}
export function currentObservation() { return observations.getStore(); }
export function observeRequest<T>(fn: () => Promise<T>): Promise<{ result: T; observation?: Observation }> {
  if (!readMonitoringConfig().capture) return fn().then(result => ({ result }));
  const observation: Observation = { requestId: '', startedAt: Date.now(), method: 'OTHER', routeTemplate: '/api/:unmatched', actorUserId: null, actorRole: null,
    actorAssurance: 'UNKNOWN', clientKey: null, clientKeyVersion: null, facts: [], auditIds: [], committed: false, statusCode: 0 };
  return observations.run(observation, async () => ({ result: await fn(), observation }));
}
export function bindObservation(request: Request, id: string, trustedIp: string) {
  const state = currentObservation(); if (!state) return;
  state.requestId = id; state.routeTemplate = routeTemplate(new URL(request.url).pathname);
  state.method = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE'].includes(request.method) ? request.method : 'OTHER';
  setObservationIp(trustedIp);
}
export function setObservationIp(address: string) {
  const state = currentObservation(), config = readMonitoringConfig();
  if (!state || !config.capture || !isIP(address)) return;
  state.clientKey = createHmac('sha256', Buffer.from(config.key, 'base64url')).update('security-monitoring:client-ip:v1\0' + address).digest('hex');
  state.clientKeyVersion = config.clientKeyVersion;
}
export function observeActor(user: any, assurance: ActorAssurance = 'SESSION') {
  const state = currentObservation(); if (!state || !user || !positiveId(user.id) || !roles.has(user.role)) return;
  state.actorUserId = user.id; state.actorRole = user.role; state.actorAssurance = assurance;
}
export function clearObservationActor() { const state=currentObservation(); if(state) { state.actorUserId=null; state.actorRole=null; state.actorAssurance='UNKNOWN'; } }
export function recordSecurityFact(eventType: SecurityEventType, reasonCode: SecurityReason, metadata: unknown = {}, primary = true) {
  const state = currentObservation(); if (!state || !Object.hasOwn(eventDefinitions, eventType) || !reasonCodes.includes(reasonCode)) return;
  if (primary && state.facts.some(fact => fact.primary)) return;
  if (state.facts.length >= monitoringLimits.facts || state.facts.some(fact => fact.eventType === eventType && fact.reasonCode === reasonCode)) return;
  state.facts.push({ id: randomUUID(), occurredAt: new Date().toISOString(), eventType, reasonCode, metadata: sanitizeSecurityMetadata(metadata), primary });
}
export function finalizeObservation(statusCode: number) { const state = currentObservation(); if (state) state.statusCode = statusCode; }
export function markObservationCommitted(committed: boolean) { const state = currentObservation(); if (state) state.committed = committed; }
export function recordAuditReference(id: number) { const state = currentObservation(); if (state && positiveId(id) && state.auditIds.length < 8) state.auditIds.push(id); }
export function auditContext(action: string, userId: number | null, extra: unknown = {}) {
  const state = currentObservation(); if (!state || !readMonitoringConfig().capture) return null;
  const metadata = sanitizeSecurityMetadata(extra);
  const mapping: Record<string, SecurityEventType> = { LOGIN: 'LOGIN_SUCCESS', LOGIN_FAILED: 'LOGIN_FAILED', LOGOUT: 'LOGOUT', RESET_PASSWORD: 'PASSWORD_RESET', CHANGE_PASSWORD: 'PASSWORD_CHANGED', REGISTER: 'USER_CREATED', CREATE_USERS: 'USER_CREATED', DELETE_USERS: 'USER_DELETED', CHANGE_RECOVERY_EMAIL: 'RECOVERY_EMAIL_CHANGED' };
  let eventType: SecurityEventType | undefined = mapping[action];
  if (action === 'CHANGE_ROLE' && metadata.oldRole && metadata.oldRole !== metadata.newRole) eventType = 'ROLE_CHANGED';
  if (action === 'CHANGE_PERMISSION' && ((metadata.addedPermissions as string[] | undefined)?.length || (metadata.removedPermissions as string[] | undefined)?.length)) eventType = 'PERMISSION_CHANGED';
  if (action === 'UPDATE_USERS' && metadata.oldStatus && metadata.oldStatus !== metadata.newStatus) eventType = ({ Disabled: 'USER_DISABLED', Locked: 'USER_LOCKED', Active: 'USER_ENABLED' } as const)[String(metadata.newStatus)];
  if (!eventType) return null;
  const failed = action === 'LOGIN_FAILED', registration = action === 'REGISTER';
  const target = typeof metadata.targetUserId === 'number' ? metadata.targetUserId : failed || registration || action === 'CREATE_USERS' ? userId : null;
  return { schemaVersion: 1, eventType, actorUserId: failed || registration ? null : action === 'LOGIN' ? userId : state.actorUserId,
    targetUserId: target, actorRole: action === 'LOGIN' ? null : state.actorRole, actorAssurance: failed || registration ? 'UNKNOWN' : action === 'LOGIN' ? 'SESSION' : state.actorAssurance,
    method: state.method, routeTemplate: state.routeTemplate, clientKey: state.clientKey, clientKeyVersion: state.clientKeyVersion, ...metadata };
}
