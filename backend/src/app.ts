import { handle } from './routes/apiRoutes.js';
import { requestTransaction } from './models/database.js';
import { config } from './config/runtime.js';
import { randomUUID } from 'node:crypto';
import { diagnosticRequestId, diagnosticResource, measureRequestPhase, reportRequestTimings, withRequestDiagnostics } from './config/requestDiagnostics.js';
import { apiPath } from './config/apiPath.js';
import { checkZeroTrustGate, executeAfterZeroTrustGate } from './middleware/zeroTrustGate.js';
import { zeroTrustSession } from './models/zeroTrustModel.js';
import type { JWTVerifyGetKey } from 'jose';
import { canonicalApiPath, workspaceApiPrefix } from '../../shared/zeroTrust.js';
import { workerProxyContext } from './config/workerProxy.js';
import { bindObservation, finalizeObservation, observeActor, recordSecurityFact, setObservationIp } from './middleware/securityObservation.js';

// Explicit dependencies let tests observe the actual dispatch boundary without
// replacing the gate or reaching a remote JWKS endpoint.
export function createDispatcher(dependencies: {
  transaction?: typeof requestTransaction;
  handler?: typeof handle;
  keyResolver?: JWTVerifyGetKey;
} = {}) {
  const transact = dependencies.transaction ?? requestTransaction;
  const handler = dependencies.handler ?? handle;
  async function dispatch(request: Request, trustedIp: string) {
    const id = diagnosticRequestId() || randomUUID();
    bindObservation(request, id, trustedIp);
    const url = new URL(request.url);
    const workspace = url.pathname.startsWith(workspaceApiPrefix);
    url.pathname = canonicalApiPath(url.pathname);
    const path = apiPath(url.pathname);
    if (path?.[0] === 'security-monitoring') diagnosticResource(path[1]);
    const headers = new Headers(request.headers);
    headers.delete('x-lumina-client-ip');
    headers.delete('cf-connecting-ip');
    headers.set('x-lumina-client-ip', trustedIp);
    const finish = (response: Response) => {
      finalizeObservation(response.status);
      reportRequestTimings(response.status);
      for (const [key,value] of Object.entries({
        'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff',
        'X-Frame-Options':'DENY', 'Referrer-Policy':'no-referrer',
        'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
        'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        'X-Request-ID':id
      })) response.headers.set(key,value);
      if (config.production) response.headers.set('Strict-Transport-Security','max-age=31536000');
      if (response.status>=400) {
        const route=apiPath(url.pathname);
        console.warn('API rejected',{requestId:id,method:request.method,status:response.status,resource:route?.[0] || 'invalid-route',...(route?.[0]==='auth'?{action:route[1]}:{})});
      }
      return response;
    };
    const reply = (status:number, error:string, code?:string) => finish(new Response(JSON.stringify({error,code,requestId:id}), {status,headers:{'Content-Type':'application/json'}}));
    if (config.production && url.origin !== new URL(config.origin).origin) { recordSecurityFact('REQUEST_SECURITY_REJECTED','ORIGIN_INVALID',{ stage:'ORIGIN' }); return reply(403,'Tên miền chưa được cấu hình cho ứng dụng.'); }
    try {
      const proxy = workerProxyContext(request, config.workerProxy);
      if (proxy) {
        const browser = new URL(proxy.origin);
        url.protocol = browser.protocol; url.host = browser.host; url.port = browser.port;
        if (proxy.clientIp) { headers.set('x-lumina-client-ip', proxy.clientIp); setObservationIp(proxy.clientIp); }
      }
    } catch { recordSecurityFact('PROXY_REJECTED','PROXY_INVALID',{stage:'PROXY'}); return reply(403, 'Proxy chưa được xác thực.', 'PROXY_FORBIDDEN'); }
    for (const name of ['x-lumina-proxy-origin','x-lumina-proxy-secret','x-lumina-proxy-client-ip']) headers.delete(name);
    if (headers.get('sec-fetch-site') === 'cross-site') { recordSecurityFact('REQUEST_SECURITY_REJECTED','ORIGIN_INVALID',{stage:'ORIGIN'}); return reply(403,'Yêu cầu không hợp lệ.'); }
    if (!['GET','HEAD','POST','PUT','DELETE'].includes(request.method)) { recordSecurityFact('REQUEST_SECURITY_REJECTED','METHOD_INVALID',{stage:'METHOD'}); return reply(405,'Phương thức không được hỗ trợ.'); }

    try {
      // Resolve CONDITIONAL using a read-only session lookup, before BEGIN/throttle/body.
      const gate = await measureRequestPhase('ZERO_TRUST', () => checkZeroTrustGate(
        request.method,
        url.pathname,
        headers.get('cf-access-jwt-assertion') ?? undefined,
        config.zeroTrust,
        { resolveSession: () => zeroTrustSession(request), keyResolver: dependencies.keyResolver, workspace }
      ));

      if (!gate.allowed && gate.security) {
        observeActor(gate.security.actor);
        recordSecurityFact(gate.security.eventType,gate.security.reasonCode,{stage:'GATE'});
      }

      return await executeAfterZeroTrustGate(gate, reply, async () => {
        let body: Uint8Array | undefined;
        if (!['GET','HEAD'].includes(request.method)) {
          const chunks:Uint8Array[]=[]; let size=0;
          const reader=request.body?.getReader();
          if(reader) { try { for(;;) {const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>3*1024*1024){await reader.cancel();return reply(413,'Tệp quá lớn.');}chunks.push(value);} } finally {reader.releaseLock();} }
          body=Buffer.concat(chunks);
          if(body.length && !/^(application\/json|multipart\/form-data)(;|$)/i.test(headers.get('content-type') || ''))return reply(415,'Content-Type không hợp lệ.');
        }
        const req=new Request(url,{method:request.method,headers,...(body?{body:body as BodyInit}:{})});
        const result=await transact(req,()=>handler(req, gate));
        return finish(result);
      });
    } catch(error:any) {
      console.error('API failed',{requestId:id,name:error?.name,code:error?.code});
      return reply(503,'Dịch vụ tạm thời không sẵn sàng. Vui lòng thử lại.');
    }
  };
  return (request: Request, trustedIp: string) => diagnosticRequestId()
    ? dispatch(request, trustedIp)
    : withRequestDiagnostics(randomUUID(), () => dispatch(request, trustedIp));
}

export const dispatch = createDispatcher();

