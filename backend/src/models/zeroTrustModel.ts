import { createHash } from 'node:crypto';
import { pool } from './database.js';
import { config } from '../config/runtime.js';
import type { GateSession } from '../middleware/zeroTrustGate.js';
import { sessionToken } from '../middleware/sessionToken.js';

// One read-only SELECT before requestTransaction/BEGIN. Schema is validated at
// startup; never change search_path on a pooled connection outside a transaction.
export async function zeroTrustSession(request: Request): Promise<GateSession | null> {
  const token = sessionToken(request);
  if (!token) return null;
  const schema = `"${config.schema}"`;
  const result = await pool.query<GateSession>({
    text: `SELECT u.id,u.email,r.name AS role FROM ${schema}.sessions s
      JOIN ${schema}.users u ON u.id=s.user_id
      JOIN ${schema}.user_roles ur ON ur.user_id=u.id
      JOIN ${schema}.roles r ON r.id=ur.role_id
      WHERE s.token_hash=$1 AND s.expires_at>$2 AND u.status='Active' AND u.deleted_at IS NULL`,
    values: [createHash('sha256').update(token).digest('hex'), Date.now()]
  });
  // Ambiguous roles must not select the Guest projection by chance.
  return result.rows.length === 1 ? result.rows[0] : null;
}
