
import assert from 'node:assert/strict';
import { canonicalApiPath } from '../shared/zeroTrust.js';
import { classifyZeroTrustRequest } from '../backend/src/config/zeroTrustPolicy.js';

const cases = [
  ['/api/inventory', 'REQUIRED'],
  ['/api/inventory/', 'DENY'],
  ['/api/Inventory', 'DENY'],
  ['/api//inventory', 'DENY'],
  ['/api/%69nventory', 'DENY'],
  ['/api/inventory/extra', 'DENY'],
  ['/api/inventory?view=all', 'REQUIRED'],
  ['/api/users/123/extra', 'DENY'],
  ['/api/unknown', 'DENY'],
  ['/workspace/api/inventory', 'REQUIRED'],
  ['/workspace/api/inventory/', 'DENY'],
  ['/workspace/api/Inventory', 'DENY'],
] as const;

let passed = 0;

for (const [input, expected] of cases) {
  const url = new URL(input, 'https://lumina.test');

  const pathname = canonicalApiPath(url.pathname);
  const result = classifyZeroTrustRequest('GET', pathname);

  assert.equal(
    result.iap,
    expected,
    `Unexpected policy: ${input}`
  );

  console.log(`PASS - ${input} -> ${result.iap}`);
  passed++;
}

console.log(
  `RESULT: ${passed}/${cases.length} offline route bypass checks PASSED`
);
