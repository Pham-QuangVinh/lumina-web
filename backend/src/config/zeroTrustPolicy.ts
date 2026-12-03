
import { apiPath } from './apiPath.js';
import { monitoringRoutePermission } from '../../../shared/securityMonitoring.js';

export type ZeroTrustScope =
  | 'PUBLIC'
  | 'ACCOUNT'
  | 'SHARED'
  | 'INTERNAL'
  | 'SENSITIVE'
  | 'REVIEW';

export type IapRequirement =
  | 'NOT_REQUIRED'
  | 'CONDITIONAL'
  | 'REQUIRED'
  | 'DENY';

export interface ZeroTrustPolicy {
  scope: ZeroTrustScope;
  iap: IapRequirement;
}

function policy(scope: ZeroTrustScope): ZeroTrustPolicy {
  const requirements: Record<
    ZeroTrustScope,
    IapRequirement
  > = {
    PUBLIC: 'NOT_REQUIRED',
    ACCOUNT: 'NOT_REQUIRED',
    SHARED: 'CONDITIONAL',
    INTERNAL: 'REQUIRED',
    SENSITIVE: 'REQUIRED',
    REVIEW: 'DENY'
  };

  return {
    scope,
    iap: requirements[scope]
  };
}

export function classifyZeroTrustRequest(
  method: string,
  pathname: string
): ZeroTrustPolicy {
  // Do not normalize unexpected HTTP methods.
  if (
    !['GET', 'POST', 'PUT', 'DELETE'].includes(method)
  ) {
    return policy('REVIEW');
  }

  // Reuse LUMINA's canonical API route grammar.
  const parts = apiPath(pathname);

  if (!parts) {
    return policy('REVIEW');
  }

  const [resource, id, action] = parts;
  if (resource === 'security-monitoring') return monitoringRoutePermission(method, parts) ? policy('SENSITIVE') : policy('REVIEW');
  if (id && ['products', 'categories', 'suppliers', 'customers', 'employees', 'users', 'notifications', 'orders', 'my-orders'].includes(resource) &&
      (!/^[1-9][0-9]*$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) > 2147483647)) return policy('REVIEW');

  if (resource === 'zero-trust') return method === 'GET' ? policy('INTERNAL') : policy('REVIEW');

  // PUBLIC STOREFRONT
  if (resource === 'store') {
    return method === 'GET'
      ? policy('PUBLIC')
      : policy('REVIEW');
  }

  if (resource === 'bootstrap') {
    return method === 'GET'
      ? policy('PUBLIC')
      : policy('REVIEW');
  }

  // AUTHENTICATION
  if (resource === 'auth') {
    if (method !== 'POST') {
      return policy('REVIEW');
    }

    const actions = [
      'login',
      'register',
      'forgot',
      'reset',
      'logout',
      'change-password'
    ];

    return actions.includes(id)
      ? policy('ACCOUNT')
      : policy('REVIEW');
  }

  // CUSTOMER ACCOUNT
  if (resource === 'profile') {
    return ['GET', 'PUT'].includes(method)
      ? policy('ACCOUNT')
      : policy('REVIEW');
  }

  if (resource === 'checkout') {
    if (!id && method === 'POST') {
      return policy('ACCOUNT');
    }

    if (id === 'address' && method === 'GET') {
      return policy('ACCOUNT');
    }

    if (id === 'quote' && method === 'POST') {
      return policy('ACCOUNT');
    }

    return policy('REVIEW');
  }

  if (resource === 'my-orders') {
    if (method === 'GET' && !action) {
      return policy('ACCOUNT');
    }

    if (
      method === 'POST' &&
      id &&
      action === 'cancel'
    ) {
      return policy('ACCOUNT');
    }

    return policy('REVIEW');
  }

  if (resource === 'shop-policy') {
    return method === 'GET'
      ? policy('ACCOUNT')
      : policy('REVIEW');
  }

  // SHARED READ / ACCOUNT-SCOPED APIs
  if (
    resource === 'dashboard' ||
    resource === 'search'
  ) {
    return method === 'GET'
      ? policy('SHARED')
      : policy('REVIEW');
  }

  if (resource === 'media') {
    return method === 'GET'
      ? policy('SHARED')
      : policy('REVIEW');
  }

  if (resource === 'upload') {
    return method === 'POST'
      ? policy('SHARED')
      : policy('REVIEW');
  }

  // PRODUCTS
  if (resource === 'products') {
    if (method === 'GET' && !action) {
      return policy('SHARED');
    }

    if (
      method === 'POST' &&
      !id &&
      !action
    ) {
      return policy('INTERNAL');
    }

    if (
      id &&
      !action &&
      ['PUT', 'DELETE'].includes(method)
    ) {
      return policy('INTERNAL');
    }

    if (
      id &&
      action === 'variants' &&
      method === 'POST'
    ) {
      return policy('INTERNAL');
    }

    return policy('REVIEW');
  }

  // NOTIFICATIONS
  if (resource === 'notifications') {
    if (method === 'GET' && !action) {
      return policy('SHARED');
    }

    if (
      id &&
      action === 'read' &&
      method === 'POST'
    ) {
      return policy('SHARED');
    }

    if (
      method === 'POST' &&
      !id &&
      !action
    ) {
      return policy('SENSITIVE');
    }

    if (
      id &&
      !action &&
      ['PUT', 'DELETE'].includes(method)
    ) {
      return policy('SENSITIVE');
    }

    return policy('REVIEW');
  }


  // INTERNAL MANAGEMENT
  // Inventory: list/history and stock adjustment.
  if (resource === 'inventory') {
    if (method === 'GET' && (!id || id === 'history')) {
      return policy('INTERNAL');
    }

    if (method === 'POST' && !id && !action) {
      return policy('INTERNAL');
    }

    return policy('REVIEW');
  }

  // Management orders, separate from customer my-orders.
  if (resource === 'orders') {
    if (method === 'GET' && !action) {
      return policy('INTERNAL');
    }

    if (method === 'POST' && !id && !action) {
      return policy('INTERNAL');
    }

    if (
      method === 'PUT' &&
      id &&
      (!action || action === 'items')
    ) {
      return policy('INTERNAL');
    }

    return policy('REVIEW');
  }

  // Entity management: read collection/item,
  // create collection, update/delete individual item.
  if ([
    'categories',
    'suppliers',
    'customers',
    'employees'
  ].includes(resource)) {
    if (method === 'GET' && !action) {
      return policy('INTERNAL');
    }

    if (method === 'POST' && !id && !action) {
      return policy('INTERNAL');
    }

    if (
      id &&
      !action &&
      ['PUT', 'DELETE'].includes(method)
    ) {
      return policy('INTERNAL');
    }

    return policy('REVIEW');
  }



  // SENSITIVE MANAGEMENT
  if (resource === 'users') {
    if (method === 'GET' || (method === 'POST' && !id) || (id && ['PUT', 'DELETE'].includes(method))) {
      return policy('SENSITIVE');
    }
    return policy('REVIEW');
  }

  if (resource === 'roles') {
    return ['GET', 'PUT'].includes(method)
      ? policy('SENSITIVE')
      : policy('REVIEW');
  }

  if (
    resource === 'activity' ||
    resource === 'reports'
  ) {
    return method === 'GET'
      ? policy('SENSITIVE')
      : policy('REVIEW');
  }

  // Deny by default.
  return policy('REVIEW');
}

export function requiresIap(policy: ZeroTrustPolicy, role: string | undefined): boolean {
  return policy.iap === 'REQUIRED' || (policy.iap === 'CONDITIONAL' && role !== 'Guest');
}

// Route permissions are checked before selecting business data. Services retain
// their ownership, audience, field-level and transaction checks.
export function requiredApiPermission(method: string, pathname: string): string | undefined {
  const parts = apiPath(pathname);
  if (!parts) return;
  const [resource, id, action] = parts;
  const read = method === 'GET';
  if (resource === 'security-monitoring') return monitoringRoutePermission(method, parts);
  if (resource === 'products') return read ? 'product.view' : 'product.' + (method === 'DELETE' ? 'delete' : id ? 'edit' : 'create');
  if (resource === 'inventory') return read ? 'inventory.view' : 'inventory.edit';
  if (resource === 'orders') return read ? 'order.view' : method === 'POST' ? 'order.create' : 'order.edit';
  if (resource === 'notifications') return read || action === 'read' ? 'notification.view' : 'notification.manage';
  if (resource === 'users') return 'user.manage';
  if (resource === 'roles') return 'role.manage';
  if (resource === 'reports') return 'report.view';
  if (resource === 'activity') return 'activity.view';
  const entity = { categories: 'category', suppliers: 'supplier', customers: 'customer', employees: 'employee' }[resource];
  if (entity) return entity + (read ? '.view' : '.manage');
}
