// Public contracts only. No credentials, token claims or request bodies belong here.
export const severities = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type Severity = typeof severities[number];
export const alertStatuses = ['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED', 'FALSE_POSITIVE'] as const;
export type AlertStatus = typeof alertStatuses[number];
export const activeAlertStatuses: AlertStatus[] = ['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING'];
export const monitoringPermissions = { view: 'activity.view', manage: 'role.manage' } as const;
export const auditPermissionNames = ['product.view','product.create','product.edit','product.delete','category.view','category.manage','inventory.view','inventory.edit','order.view','order.create','order.edit','customer.view','customer.manage','supplier.view','supplier.manage','employee.view','employee.manage','user.manage','role.manage','report.view','notification.view','notification.manage','activity.view'] as const;
export function monitoringRoutePermission(method: string, parts: string[]) {
  const [, resource, id] = parts;
  if (method === 'GET' && ((['overview','rules'].includes(resource) && !id) || ['events','alerts'].includes(resource))) return monitoringPermissions.view;
  if (method === 'POST' && resource === 'export' && !id) return monitoringPermissions.view;
  if ((method === 'POST' && resource === 'reconcile' && !id) || (method === 'PUT' && resource === 'alerts' && id)) return monitoringPermissions.manage;
}
export const eventDefinitions = {
  LOGIN_SUCCESS: ['AUTHENTICATION', 'LOW'], LOGIN_FAILED: ['AUTHENTICATION', 'LOW'],
  LOGOUT: ['AUTHENTICATION', 'LOW'], PASSWORD_RESET: ['AUTHENTICATION', 'LOW'], PASSWORD_CHANGED: ['AUTHENTICATION', 'LOW'],
  AUTHENTICATION_REQUIRED: ['AUTHENTICATION', 'LOW'], AUTHENTICATION_DENIED: ['AUTHENTICATION', 'LOW'], ACCOUNT_DISABLED: ['AUTHENTICATION', 'MEDIUM'],
  AUTHORIZATION_DENIED: ['AUTHORIZATION', 'MEDIUM'], RESOURCE_ACCESS_DENIED: ['AUTHORIZATION', 'MEDIUM'],
  ACCESS_JWT_MISSING: ['ZERO_TRUST', 'MEDIUM'], ACCESS_JWT_INVALID: ['ZERO_TRUST', 'MEDIUM'], ACCESS_JWT_EXPIRED: ['ZERO_TRUST', 'LOW'],
  IAP_IDENTITY_MISMATCH: ['ZERO_TRUST', 'MEDIUM'], ZERO_TRUST_POLICY_DENIED: ['ZERO_TRUST', 'MEDIUM'], IAP_UNAVAILABLE: ['ZERO_TRUST', 'MEDIUM'],
  USER_CREATED: ['ADMINISTRATION', 'LOW'], USER_DISABLED: ['ADMINISTRATION', 'MEDIUM'], USER_LOCKED: ['ADMINISTRATION', 'MEDIUM'], USER_ENABLED: ['ADMINISTRATION', 'LOW'], USER_DELETED: ['ADMINISTRATION', 'MEDIUM'],
  ROLE_CHANGED: ['ADMINISTRATION', 'MEDIUM'], LEGACY_ROLE_ASSIGNMENT: ['ADMINISTRATION', 'LOW'], PERMISSION_CHANGED: ['ADMINISTRATION', 'MEDIUM'], RECOVERY_EMAIL_CHANGED: ['ADMINISTRATION', 'MEDIUM'],
  MONITORING_DATA_READ: ['ADMINISTRATION', 'LOW'], MONITORING_EXPORTED: ['ADMINISTRATION', 'LOW'], ALERT_RECONCILIATION_REQUESTED: ['ADMINISTRATION', 'LOW'],
  PASSWORD_RESET_DELIVERY_FAILED: ['OPERATIONAL', 'MEDIUM'], CSRF_DENIED: ['OPERATIONAL', 'MEDIUM'], PROXY_REJECTED: ['OPERATIONAL', 'MEDIUM'], REQUEST_SECURITY_REJECTED: ['OPERATIONAL', 'MEDIUM']
} as const;
export type SecurityEventType = keyof typeof eventDefinitions;
export type SecurityCategory = typeof eventDefinitions[SecurityEventType][0];
export const eventTypes = Object.keys(eventDefinitions) as SecurityEventType[];
export const categories = [...new Set(Object.values(eventDefinitions).map(value => value[0]))];
export const selfMonitoringEvents: SecurityEventType[] = ['MONITORING_DATA_READ', 'MONITORING_EXPORTED', 'ALERT_RECONCILIATION_REQUESTED'];
export const reasonCodes = [
  'CREDENTIALS_INVALID', 'SESSION_UNAVAILABLE', 'SESSION_CHANGED', 'ACCOUNT_PENDING', 'ACCOUNT_LOCKED', 'ACCOUNT_DISABLED', 'TEMPORARY_LOCKOUT',
  'PERMISSION_DENIED', 'STAFF_REQUIRED', 'ROLE_UNSUPPORTED', 'ACCESS_OR_NOT_FOUND', 'JWT_MISSING', 'JWT_INVALID', 'JWT_EXPIRED',
  'IDENTITY_MISMATCH', 'POLICY_DENIED', 'IAP_SERVICE_UNAVAILABLE', 'CSRF_INVALID', 'ORIGIN_INVALID', 'PROXY_INVALID', 'METHOD_INVALID',
  'RECOVERY_DELIVERY_FAILED', 'READ_COMPLETED', 'EXPORT_PREPARED', 'RECONCILIATION_REQUESTED'
] as const;
export type SecurityReason = typeof reasonCodes[number];
export type ActorAssurance = 'UNKNOWN' | 'SESSION' | 'IAP_ONLY' | 'IAP_SESSION';
export type SecurityMetadata = Record<string, string | number | boolean | string[] | null>;
export interface SecurityEventDTO {
  eventKey: string; occurredAt: string; recordedAt: string | null; requestId: string | null;
  eventType: SecurityEventType; category: SecurityCategory; severity: Severity; source: string;
  actorUserId: number | null; targetUserId: number | null; actorRole: string | null; actorAssurance: ActorAssurance;
  method: string | null; routeTemplate: string | null; statusCode: number | null;
  decision: 'ALLOW' | 'DENY' | 'ERROR'; reasonCode: string; metadata: SecurityMetadata;
  contextQuality: 'CAPTURED' | 'LEGACY'; clientKey?: string | null; clientKeyVersion?: string | null;
}
export interface MonitoringMeta {
  asOf: string; coverage: 'BACKEND_ONLY'; collectionMode: 'BEST_EFFORT';
  collectionStatus: 'ENABLED' | 'DISABLED' | 'CONFIG_ERROR'; completeness: 'NOT_GUARANTEED'; lastRecordedAt: string | null;
  externalSources: { cloudflare: 'NOT_CONNECTED'; vercelCdn: 'NOT_CONNECTED' };
}
export interface SecurityRule {
  id: string; version: string; title: string; events: SecurityEventType[];
  subject: 'TARGET' | 'UNKNOWN_CLIENT' | 'ACTOR' | 'PRIVILEGE'; threshold: number; windowSeconds: number;
  severity: Severity; cooldownSeconds: number; enabled: boolean;
}
export interface SecurityAlertDTO {
  id: string; ruleId: string; ruleVersion: string; subjectKey: string; subjectKind: string;
  severity: Severity; status: AlertStatus; createdAt: string; updatedAt: string;
  firstMatchedAt: string; lastMatchedAt: string; triggerCount: number; latestWindowCount: number;
  thresholdSnapshot: number; windowSecondsSnapshot: number; evidenceStart: string; evidenceEnd: string;
  sampleEventKeys: string[]; statusVersion: number; resolutionCode: string | null; closedAt: string | null;
}
export const transitionReasons = {
  ACKNOWLEDGED: ['ACK_ACCEPTED'], INVESTIGATING: ['TRIAGE_STARTED'],
  RESOLVED: ['REMEDIATED', 'REVIEWED_NO_FURTHER_ACTION'],
  FALSE_POSITIVE: ['USER_ERROR', 'EXPECTED_ADMIN_CHANGE', 'AUTHORIZED_TEST', 'DETECTION_TUNING']
} as const;
export const allowedTransitions: Record<AlertStatus, AlertStatus[]> = {
  OPEN: ['ACKNOWLEDGED', 'INVESTIGATING', 'FALSE_POSITIVE'], ACKNOWLEDGED: ['INVESTIGATING', 'FALSE_POSITIVE'],
  INVESTIGATING: ['RESOLVED', 'FALSE_POSITIVE'], RESOLVED: [], FALSE_POSITIVE: []
};
export const exportColumns = ['eventKey', 'occurredAt', 'eventType', 'category', 'severity', 'source', 'actorUserId', 'targetUserId', 'decision', 'reasonCode', 'method', 'routeTemplate', 'statusCode', 'requestId', 'contextQuality'] as const;
