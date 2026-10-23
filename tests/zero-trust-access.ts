
import assert from 'node:assert/strict';

import {
  generateKeyPair,
  SignJWT
} from 'jose';

import {
  verifyAccessJWT,
  ZeroTrustAccessError
} from '../backend/src/middleware/zeroTrustAccess.js';

const issuer =
  'https://lumina-zt-lab.cloudflareaccess.com';

const audience =
  'lumina-zero-trust-test-audience';

const config = {
  teamDomain: issuer,
  audience
};

// Generate laboratory RSA keys.
// No Cloudflare or database connection is required.
const validKeys = await generateKeyPair('RS256');
const attackerKeys = await generateKeyPair('RS256');

const keyResolver = async () => validKeys.publicKey;

async function makeToken(
  options: {
    issuer?: string;
    audience?: string;
    privateKey?: typeof validKeys.privateKey;
    expiresIn?: string;
    notBefore?: string;
  } = {}
): Promise<string> {
  const signer = new SignJWT({
    email: 'test-user@example.com'
  })
    .setProtectedHeader({
      alg: 'RS256'
    })
    .setIssuer(options.issuer ?? issuer)
    .setAudience(options.audience ?? audience)
    .setSubject('test-user-001')
    .setIssuedAt();

  if (options.notBefore) {
    signer.setNotBefore(options.notBefore);
  }

  signer.setExpirationTime(
    options.expiresIn ?? '1h'
  );

  return signer.sign(
    options.privateKey ?? validKeys.privateKey
  );
}

async function expectReject(
  name: string,
  run: () => Promise<unknown>,
  expectedCode = 'IAP_TOKEN_INVALID'
): Promise<void> {
  await assert.rejects(
    run,
    (error: unknown) => {
      return (
        error instanceof ZeroTrustAccessError &&
        error.code === expectedCode
      );
    },
    name
  );

  console.log(`PASS - ${name}`);
}

let passed = 0;

function markPass(name: string) {
  console.log(`PASS - ${name}`);
  passed++;
}

async function checkReject(
  name: string,
  run: () => Promise<unknown>,
  expectedCode?: string
) {
  await expectReject(
    name,
    run,
    expectedCode
  );
  passed++;
}

// JWT-01: Valid token.
const validToken = await makeToken();

const identity = await verifyAccessJWT(
  validToken,
  config,
  keyResolver
);

assert.equal(identity.issuer, issuer);
assert.equal(identity.audience, audience);
assert.equal(identity.subject, 'test-user-001');
assert.equal(identity.email, 'test-user@example.com');

markPass('JWT-01 Valid token accepted');

// JWT-02: Missing token.
await checkReject(
  'JWT-02 Missing token rejected',
  () => verifyAccessJWT(
    undefined,
    config,
    keyResolver
  ),
  'IAP_TOKEN_MISSING'
);

// JWT-03: Invalid signature.
const wrongSignature = await makeToken({
  privateKey: attackerKeys.privateKey
});

await checkReject(
  'JWT-03 Invalid signature rejected',
  () => verifyAccessJWT(
    wrongSignature,
    config,
    keyResolver
  )
);

// JWT-04: Wrong audience.
const wrongAudience = await makeToken({
  audience: 'another-application'
});

await checkReject(
  'JWT-04 Wrong audience rejected',
  () => verifyAccessJWT(
    wrongAudience,
    config,
    keyResolver
  )
);

// JWT-05: Wrong issuer.
const wrongIssuer = await makeToken({
  issuer: 'https://other-team.cloudflareaccess.com'
});

await checkReject(
  'JWT-05 Wrong issuer rejected',
  () => verifyAccessJWT(
    wrongIssuer,
    config,
    keyResolver
  )
);

// JWT-06: Expired token.
const expiredToken = await makeToken({
  expiresIn: '-10m'
});

await checkReject(
  'JWT-06 Expired token rejected',
  () => verifyAccessJWT(
    expiredToken,
    config,
    keyResolver
  )
);

// JWT-07: Not yet valid.
const futureToken = await makeToken({
  notBefore: '10m'
});

await checkReject(
  'JWT-07 Future token rejected',
  () => verifyAccessJWT(
    futureToken,
    config,
    keyResolver
  )
);

// JWT-08: Invalid issuer configuration.
await checkReject(
  'JWT-08 Invalid team domain rejected',
  () => verifyAccessJWT(
    validToken,
    {
      teamDomain: 'https://example.com',
      audience
    },
    keyResolver
  ),
  'INVALID_IAP_ISSUER'
);

// JWT-09: Tampered payload.
const segments = validToken.split('.');

const payload = segments[1];
const alteredPayload =
  (payload[0] === 'A' ? 'B' : 'A') +
  payload.slice(1);

const tamperedToken = [
  segments[0],
  alteredPayload,
  segments[2]
].join('.');

await checkReject(
  'JWT-09 Tampered payload rejected',
  () => verifyAccessJWT(
    tamperedToken,
    config,
    keyResolver
  )
);

// JWT-10: Oversized token.
await checkReject(
  'JWT-10 Oversized token rejected',
  () => verifyAccessJWT(
    'A'.repeat(16385),
    config,
    keyResolver
  ),
  'IAP_TOKEN_TOO_LARGE'
);

console.log(
  `\nRESULT: ${passed}/10 JWT security checks PASSED`
);
