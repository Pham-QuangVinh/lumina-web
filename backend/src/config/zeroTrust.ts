import { normalizeAccessConfig } from '../middleware/zeroTrustAccess.js';

export interface ZeroTrustGateConfig {
  enabled: boolean;
  production?: boolean;
  teamDomain?: string;
  audience?: string;
}

// Parse once at startup. Production has no opt-out, including a missing flag.
export function readZeroTrustConfig(env: NodeJS.ProcessEnv = process.env): ZeroTrustGateConfig {
  const production = env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production';
  if (env.ZERO_TRUST_ENABLED !== undefined && !['true', 'false'].includes(env.ZERO_TRUST_ENABLED)) {
    throw new Error('ZERO_TRUST_ENABLED must be true or false.');
  }
  const enabled = env.ZERO_TRUST_ENABLED === 'true';
  if (production && !enabled) throw new Error('Production requires ZERO_TRUST_ENABLED=true.');
  if (!enabled) return Object.freeze({ enabled, production });
  const settings = normalizeAccessConfig({ teamDomain: env.CF_ACCESS_TEAM_DOMAIN || '', audience: env.CF_ACCESS_AUD || '' });
  return Object.freeze({ enabled, production, teamDomain: settings.issuer, audience: settings.audience });
}
