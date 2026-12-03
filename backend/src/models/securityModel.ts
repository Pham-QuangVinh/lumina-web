// Database access for security. Inputs are validated by services; values use bound parameters.
import { one, all, run, stmt } from './database.js';
import type { PoolClient } from 'pg';
import { config } from '../config/runtime.js';
// Monitoring keeps the shared throttle and its callers unchanged. RETURNING
// reads the incremented counter under the same row lock without a second query.
export async function monitoringQuotaIncrement(client: Pick<PoolClient, 'query'>, key: string, window: number) {
  const result = await client.query('INSERT INTO rate_limits(key,count,rate_window) VALUES($1,1,$2) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN rate_limits.rate_window=excluded.rate_window THEN rate_limits.count+1 ELSE 1 END,rate_window=excluded.rate_window RETURNING count', [key, window]);
  const count = result.rows[0]?.count;
  if (result.rows.length !== 1 || !Number.isSafeInteger(count) || count < 1) throw new Error('MONITORING_QUOTA_INVALID_RESULT');
  return count as number;
}
// A fresh application session lookup, including permissions, in one SELECT.
// Keep the gate's independent preflight and subsequent live identity comparison.
export const monitoringCurrentUserQuery = (tokenHash: string, now: number) => {
  const schema = `"${config.schema}"`;
  return all(`SELECT u.id,u.name,u.username,u.email,u.phone,u.employee_id,u.status,u.last_login,s.csrf,s.token_hash,r.name role,COALESCE(u.avatar,e.avatar) avatar,e.department,e.position,
    ARRAY(SELECT p.name FROM ${schema}.permissions p JOIN ${schema}.role_permissions rp ON rp.permission_id=p.id JOIN ${schema}.user_roles ur ON ur.role_id=rp.role_id WHERE ur.user_id=u.id) permissions
    FROM ${schema}.sessions s JOIN ${schema}.users u ON u.id=s.user_id JOIN ${schema}.user_roles ur ON ur.user_id=u.id JOIN ${schema}.roles r ON r.id=ur.role_id LEFT JOIN ${schema}.employees e ON e.id=u.employee_id
    WHERE s.token_hash=? AND s.expires_at>? AND u.status='Active' AND u.deleted_at IS NULL`, tokenHash, now);
};
export const throttleQuery1 = (...args: any[]) => run('INSERT INTO rate_limits(key,count,rate_window) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN rate_limits.rate_window=excluded.rate_window THEN rate_limits.count+1 ELSE 1 END,rate_window=excluded.rate_window', ...args);
export const throttleQuery2 = (...args: any[]) => one('SELECT count FROM rate_limits WHERE key=?', ...args);
export const auditQuery1 = (...args: any[]) => run('INSERT INTO activity_logs(user_id,action,resource,ip) VALUES(?,?,?,?)', ...args);
export const currentUserQuery1 = (...args: any[]) => one(`SELECT u.id,u.name,u.username,u.email,u.phone,u.employee_id,u.status,u.last_login,s.csrf,s.token_hash,r.name role,COALESCE(u.avatar,e.avatar) avatar,e.department,e.position FROM sessions s JOIN users u ON u.id=s.user_id JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id LEFT JOIN employees e ON e.id=u.employee_id WHERE s.token_hash=? AND s.expires_at>? AND u.status='Active' AND u.deleted_at IS NULL`, ...args);
export const currentUserQuery2 = (...args: any[]) => all('SELECT p.name FROM permissions p JOIN role_permissions rp ON rp.permission_id=p.id JOIN user_roles ur ON ur.role_id=rp.role_id WHERE ur.user_id=?', ...args);
export const startSessionQuery1 = (...args: any[]) => run('INSERT INTO sessions(token_hash,user_id,csrf,expires_at) VALUES(?,?,?,?)', ...args);

