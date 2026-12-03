import type { SecurityRule } from '../../../shared/securityMonitoring.js';

// Rules are reviewed/versioned configuration, never expressions accepted from clients.
export const securityRules: readonly SecurityRule[] = [
  { id: 'R01', title: 'Nhiều lần đăng nhập thất bại vào tài khoản', events: ['LOGIN_FAILED'], subject: 'TARGET', threshold: 5, windowSeconds: 600, severity: 'HIGH' },
  { id: 'R01B', title: 'Nhiều lần đăng nhập thất bại từ nguồn mạng', events: ['LOGIN_FAILED'], subject: 'UNKNOWN_CLIENT', threshold: 5, windowSeconds: 600, severity: 'MEDIUM' },
  { id: 'R02', title: 'Liên tục gọi API vượt quyền', events: ['AUTHORIZATION_DENIED'], subject: 'ACTOR', threshold: 5, windowSeconds: 300, severity: 'HIGH' },
  { id: 'R03', title: 'Danh tính Access và phiên liên tục không khớp', events: ['IAP_IDENTITY_MISMATCH'], subject: 'ACTOR', threshold: 3, windowSeconds: 600, severity: 'HIGH' },
  { id: 'R04', title: 'Cấp quyền nhạy cảm cần xem xét', events: ['ROLE_CHANGED', 'USER_CREATED', 'PERMISSION_CHANGED'], subject: 'PRIVILEGE', threshold: 1, windowSeconds: 600, severity: 'HIGH' }
].map(rule => ({ ...rule, version: '1', enabled: true, cooldownSeconds: 1800 } as SecurityRule));

export function readMonitoringConfig(values: NodeJS.ProcessEnv = process.env) {
  const enabled = values.SECURITY_MONITORING_ENABLED === 'true';
  const requested = values.SECURITY_MONITORING_CAPTURE_ENABLED === 'true';
  const raw = values.SECURITY_MONITORING_HMAC_KEY || '';
  const validKey = /^[A-Za-z0-9_-]{43,128}$/.test(raw) && Buffer.from(raw, 'base64url').length >= 32;
  const invalidFlags = ['SECURITY_MONITORING_ENABLED', 'SECURITY_MONITORING_CAPTURE_ENABLED'].some(key => values[key] !== undefined && !['true', 'false'].includes(values[key]!));
  const configError = invalidFlags || (enabled && requested && !validKey);
  return { enabled, capture: enabled && requested && !configError, configError, key: validKey ? raw : '', clientKeyVersion: 'v1',
    collectionStatus: configError ? 'CONFIG_ERROR' as const : enabled && requested ? 'ENABLED' as const : 'DISABLED' as const };
}
export const monitoringLimits = { facts: 8, batches: 4, batchMs: 9000, acquireMs: 2500, persistenceMs: 5000, detectionMs: 4000,
  commitReserveMs: 500, cleanupMs: 500, observationMs: 25000, telemetryAttempts: 2,
  queryMs: 750, lockMs: 100, page: 100, exportRows: 5000, exportBytes: 2 * 1024 * 1024, metadataBytes: 4096, retentionDays: 90, terminalRetentionDays: 180 } as const;
