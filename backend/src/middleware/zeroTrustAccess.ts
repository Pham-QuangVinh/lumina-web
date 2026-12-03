
import {
  createRemoteJWKSet,
  jwtVerify,
  customFetch,
  errors,
  type JWTPayload,
  type JWTVerifyGetKey
} from 'jose';

export interface ZeroTrustConfig {
  teamDomain: string;
  audience: string;
}

export interface VerifiedAccessIdentity {
  issuer: string;
  subject: string;
  audience: string;
  email?: string;
}

export class ZeroTrustAccessError extends Error {
  constructor(
    public readonly code: string,
    public readonly securityReason?: 'JWT_EXPIRED'
  ) {
    super(code);
    this.name = 'ZeroTrustAccessError';
  }
}

export function normalizeAccessConfig(config: ZeroTrustConfig) {
  const teamDomain = config.teamDomain.trim();
  const audience = config.audience.trim();

  if (!teamDomain || !audience) {
    throw new ZeroTrustAccessError(
      'IAP_NOT_CONFIGURED'
    );
  }

  let url: URL;

  try {
    url = new URL(teamDomain);
  } catch {
    throw new ZeroTrustAccessError(
      'INVALID_IAP_ISSUER'
    );
  }

  if (
    url.protocol !== 'https:' ||
    !url.hostname.endsWith('.cloudflareaccess.com') ||
    url.hostname === '.cloudflareaccess.com' ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new ZeroTrustAccessError(
      'INVALID_IAP_ISSUER'
    );
  }

  return {
    issuer: url.origin,
    audience,
    jwksUrl: new URL(
      '/cdn-cgi/access/certs',
      url.origin
    )
  };
}

const jwksCache = new Map<
  string,
  JWTVerifyGetKey
>();

export function createAccessKeyResolver(config: ZeroTrustConfig, fetcher: typeof fetch = globalThis.fetch) {
  const { jwksUrl } = normalizeAccessConfig(config);
  return createRemoteJWKSet(jwksUrl, {
    timeoutDuration: 5000, cooldownDuration: 30000, cacheMaxAge: 600000,
    [customFetch]: (input, init) => fetcher(input, { ...init, redirect: 'error' })
  });
}

function getJWKS(url: URL, config: ZeroTrustConfig): JWTVerifyGetKey {
  const key = url.href;

  let jwks = jwksCache.get(key);

  if (!jwks) {
    jwks = createAccessKeyResolver(config);
    jwksCache.set(key, jwks);
  }

  return jwks;
}

export async function verifyAccessJWT(
  token: string | undefined,
  config: ZeroTrustConfig,
  keyResolver?: JWTVerifyGetKey
): Promise<VerifiedAccessIdentity> {
  // Validate configuration before processing tokens.
  const settings = normalizeAccessConfig(config);

  if (!token || !token.trim()) {
    throw new ZeroTrustAccessError(
      'IAP_TOKEN_MISSING'
    );
  }

  if (token.length > 16384) {
    throw new ZeroTrustAccessError(
      'IAP_TOKEN_TOO_LARGE'
    );
  }

  let payload: JWTPayload;

  try {
    const result = await jwtVerify(
      token,
      keyResolver ?? getJWKS(settings.jwksUrl, config),
      {
        issuer: settings.issuer,
        audience: settings.audience,
        algorithms: ['RS256'],
        clockTolerance: '5s',
        requiredClaims: [
          'iss',
          'sub',
          'aud',
          'exp',
          'iat'
        ]
      }
    );

    payload = result.payload;
  } catch (error) {
    if (error instanceof errors.JWTExpired) throw new ZeroTrustAccessError('IAP_TOKEN_INVALID', 'JWT_EXPIRED');
    if (error instanceof errors.JWKSTimeout || error instanceof TypeError ||
      (error instanceof errors.JOSEError && error.code === 'ERR_JOSE_GENERIC')) {
      throw new ZeroTrustAccessError('IAP_UNAVAILABLE');
    }
    throw new ZeroTrustAccessError(
      'IAP_TOKEN_INVALID'
    );
  }

  if (typeof payload.iat !== 'number' || payload.iat > Math.floor(Date.now() / 1000) + 5 ||
      typeof payload.exp !== 'number' || payload.exp <= payload.iat) {
    throw new ZeroTrustAccessError('IAP_TOKEN_INVALID');
  }

  if (
    typeof payload.sub !== 'string' ||
    !payload.sub
  ) {
    throw new ZeroTrustAccessError(
      'IAP_SUBJECT_MISSING'
    );
  }

  return {
    issuer: settings.issuer,
    subject: payload.sub,
    audience: settings.audience,
    email:
      typeof payload.email === 'string'
        ? payload.email
        : undefined
  };
}
