import type { JWTVerifyGetKey } from 'jose';
import type { SecurityEventType, SecurityReason } from '../../../shared/securityMonitoring.js';
import { classifyZeroTrustRequest, requiresIap, type ZeroTrustPolicy } from '../config/zeroTrustPolicy.js';
import type { ZeroTrustGateConfig } from '../config/zeroTrust.js';
import { normalizeAccessConfig, verifyAccessJWT, ZeroTrustAccessError, type VerifiedAccessIdentity } from './zeroTrustAccess.js';

export type { ZeroTrustGateConfig } from '../config/zeroTrust.js';
export interface GateSession { id: number; email: string; role: string; }
export interface ZeroTrustGateResult {
  security?: { eventType: SecurityEventType; reasonCode: SecurityReason; actor?: Pick<GateSession, 'id' | 'role'> };
  allowed: boolean;
  status?: number;
  error?: string;
  code?: string;
  policy?: ZeroTrustPolicy;
  enforced?: boolean;
  identity?: VerifiedAccessIdentity;
  session?: GateSession;
}
interface GateDependencies {
  // Must resolve a live server-side session, never a role/email from headers.
  resolveSession?: () => Promise<GateSession | null>;
  keyResolver?: JWTVerifyGetKey;
  workspace?: boolean;
}
const reject = (status: number, error: string, code = status === 503 ? 'IAP_UNAVAILABLE' : status === 401 ? 'SESSION_EXPIRED' : 'IAP_FORBIDDEN', detail?: [SecurityEventType, SecurityReason], actor?: GateSession): ZeroTrustGateResult => {
  const defaults: Record<string, [SecurityEventType, SecurityReason]> = {
    IAP_UNAVAILABLE: ['IAP_UNAVAILABLE','IAP_SERVICE_UNAVAILABLE'], SESSION_EXPIRED: ['AUTHENTICATION_REQUIRED','SESSION_UNAVAILABLE'],
    IAP_REQUIRED: ['ACCESS_JWT_MISSING','JWT_MISSING'], IAP_TOKEN_INVALID: ['ACCESS_JWT_INVALID','JWT_INVALID'], IAP_IDENTITY_MISMATCH: ['IAP_IDENTITY_MISMATCH','IDENTITY_MISMATCH']
  };
  const [eventType, reasonCode] = detail || defaults[code] || ['ZERO_TRUST_POLICY_DENIED','POLICY_DENIED'];
  return { allowed: false, status, error, code, security: { eventType, reasonCode, ...(actor ? { actor: { id: actor.id, role: actor.role } } : {}) } };
};
const staff = (session: GateSession) => ['Admin', 'Employee'].includes(session.role);

// Check again against the controller's live session to close role/email changes
// between the preflight SELECT and the business transaction.
export function checkZeroTrustSession(gate: ZeroTrustGateResult, session: GateSession | null): ZeroTrustGateResult {
  if (!gate.allowed) return gate;
  if (!gate.enforced || !['REQUIRED', 'CONDITIONAL'].includes(gate.policy?.iap)) return gate;
  if (!session) return reject(401, 'Vui lòng đăng nhập.');
  if (!gate.session || session.id !== gate.session.id || session.role !== gate.session.role || session.email !== gate.session.email) {
    return reject(403, 'Phiên xác thực đã thay đổi. Vui lòng đăng nhập lại.', 'IAP_FORBIDDEN', ['ZERO_TRUST_POLICY_DENIED','SESSION_CHANGED'], session);
  }
  if (session.role !== 'Guest' && !staff(session)) return reject(403, 'Vai trò không được hỗ trợ.', 'IAP_FORBIDDEN', ['ZERO_TRUST_POLICY_DENIED','ROLE_UNSUPPORTED'], session);
  if (gate.policy.iap === 'REQUIRED' && !staff(session)) return reject(403, 'Chỉ dành cho tài khoản nội bộ.', 'IAP_FORBIDDEN', ['AUTHORIZATION_DENIED','STAFF_REQUIRED'], session);
  if (staff(session)) {
    const email = gate.identity?.email?.trim().toLowerCase();
    if (!email || email !== session.email.trim().toLowerCase()) return reject(403, 'Danh tính Zero Trust không khớp tài khoản đăng nhập.', 'IAP_IDENTITY_MISMATCH', undefined, session);
  }
  return gate;
}

export async function checkZeroTrustGate(
  method: string, pathname: string, accessToken: string | undefined,
  config: ZeroTrustGateConfig, dependencies: GateDependencies = {}
): Promise<ZeroTrustGateResult> {
  if (!config.enabled) return config.production ? reject(503, 'Production yêu cầu bật Zero Trust.') : { allowed: true };
  try {
    normalizeAccessConfig({ teamDomain: config.teamDomain || '', audience: config.audience || '' });
  } catch { return reject(503, 'Dịch vụ xác thực chưa sẵn sàng.'); }
  let policy = classifyZeroTrustRequest(method, pathname);
  if (policy.iap === 'DENY') return reject(403, 'Truy cập bị từ chối.');
  if (dependencies.workspace) policy = { ...policy, iap: 'REQUIRED' };
  const gate: ZeroTrustGateResult = { allowed: true, enforced: true, policy };
  if (policy.iap === 'NOT_REQUIRED') return gate;
  // Reject protected routes without JWT before even looking up a session.
  if (policy.iap === 'REQUIRED' && !accessToken) return reject(403, 'Yêu cầu xác thực Zero Trust.', 'IAP_REQUIRED');
  if (accessToken) {
    try {
      gate.identity = await verifyAccessJWT(accessToken, {
        teamDomain: config.teamDomain!, audience: config.audience!
      }, dependencies.keyResolver);
    } catch (error) {
      if (error instanceof ZeroTrustAccessError && error.code === 'IAP_UNAVAILABLE') return reject(503, 'Dịch vụ xác thực tạm thời không sẵn sàng.');
      if (error instanceof ZeroTrustAccessError && error.securityReason === 'JWT_EXPIRED') return reject(403, 'Xác thực Zero Trust không hợp lệ.', 'IAP_TOKEN_INVALID', ['ACCESS_JWT_EXPIRED','JWT_EXPIRED']);
      return reject(403, 'Xác thực Zero Trust không hợp lệ.', 'IAP_TOKEN_INVALID');
    }
  }
  if (!dependencies.resolveSession) return reject(503, 'Dịch vụ xác thực phiên chưa sẵn sàng.');
  try { gate.session = await dependencies.resolveSession(); }
  catch { return reject(503, 'Dịch vụ xác thực phiên chưa sẵn sàng.'); }
  if (gate.session && requiresIap(policy, gate.session.role) && !gate.identity) return reject(403, 'Yêu cầu xác thực Zero Trust.', 'IAP_REQUIRED', undefined, gate.session);
  return checkZeroTrustSession(gate, gate.session);
}

export async function executeAfterZeroTrustGate<T>(
  gate: ZeroTrustGateResult,
  onRejected: (status: number, error: string, code?: string) => T | Promise<T>,
  onAllowed: () => T | Promise<T>
): Promise<T> {
  return gate.allowed ? onAllowed() : onRejected(gate.status ?? 403, gate.error ?? 'Truy cập bị từ chối.', gate.code);
}
