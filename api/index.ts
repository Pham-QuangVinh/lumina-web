// Vercel Node.js function. No listen(), migration, seeding, or local-file writes.
import { ipAddress, waitUntil } from '@vercel/functions';
import { observeRequest } from '../backend/src/middleware/securityObservation.js';
import { scheduleObservation } from '../backend/src/services/securityMonitoringLifecycle.js';
import { dispatch } from '../backend/src/app.js';
import { vercelRequest } from '../backend/src/config/vercelRequest.js';
import { randomUUID } from 'node:crypto';
import { withRequestDiagnostics } from '../backend/src/config/requestDiagnostics.js';
export default {
  async fetch(request: Request) {
    const requestId = randomUUID();
    return withRequestDiagnostics(requestId, async () => {
      let rewritten: Request;
      try { rewritten = vercelRequest(request); }
      catch { return new Response('{"error":"Invalid API path"}', { status:400, headers:{'Content-Type':'application/json', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'X-Request-ID':requestId} }); }
      const observed = await observeRequest(() => dispatch(rewritten, ipAddress(request) || 'unknown'));
      const task = scheduleObservation(observed.observation);
      if (task) waitUntil(task);
      return observed.result;
    });
  }
};

