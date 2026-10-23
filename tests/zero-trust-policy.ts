
import assert from 'node:assert/strict';

import {
  classifyZeroTrustRequest,
  type ZeroTrustScope,
  type IapRequirement
} from '../backend/src/config/zeroTrustPolicy.js';

interface TestCase {
  name: string;
  method: string;
  pathname: string;
  scope: ZeroTrustScope;
  iap: IapRequirement;
}

const tests: TestCase[] = [
  ...[
    ['PUT', '/api/users'], ['DELETE', '/api/users'], ['POST', '/api/users/123']
  ].map(([method, pathname]) => ({ name: `Invalid user operation ${method} ${pathname}`, method, pathname, scope: 'REVIEW' as const, iap: 'DENY' as const })),
  // PUBLIC
  {
    name: 'Public product listing',
    method: 'GET',
    pathname: '/api/store/products',
    scope: 'PUBLIC',
    iap: 'NOT_REQUIRED'
  },
  {
    name: 'Public product details',
    method: 'GET',
    pathname: '/api/store/products/123',
    scope: 'PUBLIC',
    iap: 'NOT_REQUIRED'
  },
  {
    name: 'Public store policy',
    method: 'GET',
    pathname: '/api/store/policy',
    scope: 'PUBLIC',
    iap: 'NOT_REQUIRED'
  },
  {
    name: 'Public product image',
    method: 'GET',
    pathname: '/api/store/media/abc123',
    scope: 'PUBLIC',
    iap: 'NOT_REQUIRED'
  },
  {
    name: 'Bootstrap remains reachable',
    method: 'GET',
    pathname: '/api/bootstrap',
    scope: 'PUBLIC',
    iap: 'NOT_REQUIRED'
  },

  // ACCOUNT
  {
    name: 'Customer login',
    method: 'POST',
    pathname: '/api/auth/login',
    scope: 'ACCOUNT',
    iap: 'NOT_REQUIRED'
  },
  {
    name: 'Customer register',
    method: 'POST',
    pathname: '/api/auth/register',
    scope: 'ACCOUNT',
    iap: 'NOT_REQUIRED'
  },
  {
    name: 'Change password',
    method: 'POST',
    pathname: '/api/auth/change-password',
    scope: 'ACCOUNT',
    iap: 'NOT_REQUIRED'
  },
  {
    name: 'Customer profile',
    method: 'GET',
    pathname: '/api/profile',
    scope: 'ACCOUNT',
    iap: 'NOT_REQUIRED'
  },
  {
    name: 'Customer checkout',
    method: 'POST',
    pathname: '/api/checkout',
    scope: 'ACCOUNT',
    iap: 'NOT_REQUIRED'
  },
  {
    name: 'Checkout quotation',
    method: 'POST',
    pathname: '/api/checkout/quote',
    scope: 'ACCOUNT',
    iap: 'NOT_REQUIRED'
  },
  {
    name: 'Customer order history',
    method: 'GET',
    pathname: '/api/my-orders',
    scope: 'ACCOUNT',
    iap: 'NOT_REQUIRED'
  },
  {
    name: 'Cancel owned order',
    method: 'POST',
    pathname: '/api/my-orders/123/cancel',
    scope: 'ACCOUNT',
    iap: 'NOT_REQUIRED'
  },

  // SHARED
  {
    name: 'Shared product listing',
    method: 'GET',
    pathname: '/api/products',
    scope: 'SHARED',
    iap: 'CONDITIONAL'
  },
  {
    name: 'Shared product details',
    method: 'GET',
    pathname: '/api/products/123',
    scope: 'SHARED',
    iap: 'CONDITIONAL'
  },
  {
    name: 'Shared dashboard',
    method: 'GET',
    pathname: '/api/dashboard',
    scope: 'SHARED',
    iap: 'CONDITIONAL'
  },
  {
    name: 'Shared search',
    method: 'GET',
    pathname: '/api/search',
    scope: 'SHARED',
    iap: 'CONDITIONAL'
  },
  {
    name: 'Read own notifications',
    method: 'GET',
    pathname: '/api/notifications',
    scope: 'SHARED',
    iap: 'CONDITIONAL'
  },
  {
    name: 'Mark notification as read',
    method: 'POST',
    pathname: '/api/notifications/123/read',
    scope: 'SHARED',
    iap: 'CONDITIONAL'
  },
  {
    name: 'Authenticated upload',
    method: 'POST',
    pathname: '/api/upload',
    scope: 'SHARED',
    iap: 'CONDITIONAL'
  },

  // INTERNAL
  {
    name: 'Create product',
    method: 'POST',
    pathname: '/api/products',
    scope: 'INTERNAL',
    iap: 'REQUIRED'
  },
  {
    name: 'Update product',
    method: 'PUT',
    pathname: '/api/products/123',
    scope: 'INTERNAL',
    iap: 'REQUIRED'
  },
  {
    name: 'Create product variant',
    method: 'POST',
    pathname: '/api/products/123/variants',
    scope: 'INTERNAL',
    iap: 'REQUIRED'
  },
  {
    name: 'Inventory management',
    method: 'GET',
    pathname: '/api/inventory',
    scope: 'INTERNAL',
    iap: 'REQUIRED'
  },
  {
    name: 'Inventory history',
    method: 'GET',
    pathname: '/api/inventory/history',
    scope: 'INTERNAL',
    iap: 'REQUIRED'
  },
  {
    name: 'Manage orders',
    method: 'GET',
    pathname: '/api/orders',
    scope: 'INTERNAL',
    iap: 'REQUIRED'
  },
  {
    name: 'View customer records',
    method: 'GET',
    pathname: '/api/customers',
    scope: 'INTERNAL',
    iap: 'REQUIRED'
  },
  {
    name: 'Employee records',
    method: 'GET',
    pathname: '/api/employees',
    scope: 'INTERNAL',
    iap: 'REQUIRED'
  },

  // SENSITIVE
  {
    name: 'List user accounts',
    method: 'GET',
    pathname: '/api/users',
    scope: 'SENSITIVE',
    iap: 'REQUIRED'
  },
  {
    name: 'Update user account',
    method: 'PUT',
    pathname: '/api/users/123',
    scope: 'SENSITIVE',
    iap: 'REQUIRED'
  },
  {
    name: 'Read roles',
    method: 'GET',
    pathname: '/api/roles',
    scope: 'SENSITIVE',
    iap: 'REQUIRED'
  },
  {
    name: 'Update roles',
    method: 'PUT',
    pathname: '/api/roles',
    scope: 'SENSITIVE',
    iap: 'REQUIRED'
  },
  {
    name: 'Read reports',
    method: 'GET',
    pathname: '/api/reports',
    scope: 'SENSITIVE',
    iap: 'REQUIRED'
  },
  {
    name: 'Read security activity',
    method: 'GET',
    pathname: '/api/activity',
    scope: 'SENSITIVE',
    iap: 'REQUIRED'
  },
  {
    name: 'Create admin notification',
    method: 'POST',
    pathname: '/api/notifications',
    scope: 'SENSITIVE',
    iap: 'REQUIRED'
  },

  // DENY / REVIEW
  {
    name: 'Unknown endpoint denied',
    method: 'GET',
    pathname: '/api/unknown',
    scope: 'REVIEW',
    iap: 'DENY'
  },
  {
    name: 'Invalid login method denied',
    method: 'GET',
    pathname: '/api/auth/login',
    scope: 'REVIEW',
    iap: 'DENY'
  },
  {
    name: 'Public store writes denied',
    method: 'POST',
    pathname: '/api/store/products',
    scope: 'REVIEW',
    iap: 'DENY'
  },
  {
    name: 'Invalid checkout method denied',
    method: 'DELETE',
    pathname: '/api/checkout',
    scope: 'REVIEW',
    iap: 'DENY'
  },
  {
    name: 'Unknown nested route denied',
    method: 'GET',
    pathname: '/api/users/123/delete/extra',
    scope: 'REVIEW',
    iap: 'DENY'
  },
  {
    name: 'Unexpected HTTP method denied',
    method: 'PATCH',
    pathname: '/api/users/123',
    scope: 'REVIEW',
    iap: 'DENY'
  },

  {
    name: 'Inventory history cannot be modified',
    method: 'POST',
    pathname: '/api/inventory/history',
    scope: 'REVIEW',
    iap: 'DENY'
  },
  {
    name: 'Inventory collection cannot be deleted',
    method: 'DELETE',
    pathname: '/api/inventory',
    scope: 'REVIEW',
    iap: 'DENY'
  },
  {
    name: 'Management order cannot be deleted',
    method: 'DELETE',
    pathname: '/api/orders/123',
    scope: 'REVIEW',
    iap: 'DENY'
  },
  {
    name: 'Order item update cannot use GET',
    method: 'GET',
    pathname: '/api/orders/123/items',
    scope: 'REVIEW',
    iap: 'DENY'
  },
  {
    name: 'Category cannot be updated without ID',
    method: 'PUT',
    pathname: '/api/categories',
    scope: 'REVIEW',
    iap: 'DENY'
  },
  {
    name: 'Employee collection cannot be deleted',
    method: 'DELETE',
    pathname: '/api/employees',
    scope: 'REVIEW',
    iap: 'DENY'
  },
  {
    name: 'Supplier item cannot be created using POST',
    method: 'POST',
    pathname: '/api/suppliers/123',
    scope: 'REVIEW',
    iap: 'DENY'
  },
  {
    name: 'Customer item cannot be created using POST',
    method: 'POST',
    pathname: '/api/customers/123',
    scope: 'REVIEW',
    iap: 'DENY'
  }
];

let passed = 0;

for (const test of tests) {
  const actual = classifyZeroTrustRequest(
    test.method,
    test.pathname
  );

  assert.deepEqual(
    actual,
    {
      scope: test.scope,
      iap: test.iap
    },
    `${test.name}: ${test.method} ${test.pathname}`
  );

  console.log(`PASS - ${test.name}`);
  passed++;
}

console.log(
  `\nRESULT: ${passed}/${tests.length} Zero Trust API policy tests PASSED`
);
