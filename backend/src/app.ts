import { handle } from './routes/apiRoutes.js';
import { requestTransaction } from './models/database.js';
import { config } from './config/runtime.js';
import { randomUUID } from 'node:crypto';
export async function dispatch(request: Request, trustedIp: string) {
  const id = randomUUID();
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.delete('x-lumina-client-ip');
  headers.delete('cf-connecting-ip');
  headers.set('x-lumina-client-ip', trustedIp);
  const reply = (status:number, error:string) => new Response(JSON.stringify({error,requestId:id}), {status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Request-ID':id}});
  if (config.production && url.origin !== new URL(config.origin).origin) return reply(403,'TÃªn miá»n chÆ°a Ä‘Æ°á»£c cáº¥u hÃ¬nh cho á»©ng dá»¥ng.');
  if (headers.get('sec-fetch-site') === 'cross-site') return reply(403,'YÃªu cáº§u khÃ´ng há»£p lá»‡.');
  if (!['GET','HEAD','POST','PUT','DELETE'].includes(request.method)) return reply(405,'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.');
  try {
    let body: Uint8Array | undefined;
    if (!['GET','HEAD'].includes(request.method)) {
      const chunks:Uint8Array[]=[]; let size=0;
      const reader=request.body?.getReader();
      if(reader) { try { for(;;) {const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>3*1024*1024){await reader.cancel();return reply(413,'Tá»‡p quÃ¡ lá»›n.');}chunks.push(value);} } finally {reader.releaseLock();} }
      body=Buffer.concat(chunks);
      if(body.length && !/^(application\/json|multipart\/form-data)(;|$)/i.test(headers.get('content-type') || ''))return reply(415,'Content-Type khÃ´ng há»£p lá»‡.');
    }
    const req=new Request(url,{method:request.method,headers,...(body?{body:body as BodyInit}:{})});
    const result=await requestTransaction(req,()=>handle(req));
    result.headers.set('X-Request-ID',id);
    if(result.status>=400)console.warn('API rejected',{requestId:id,method:req.method,path:url.pathname,status:result.status});
    return result;
  } catch(error:any) {
    console.error('API failed',{requestId:id,name:error?.name,code:error?.code});
    return reply(503,'Dá»‹ch vá»¥ táº¡m thá»i khÃ´ng sáºµn sÃ ng. Vui lÃ²ng thá»­ láº¡i.');
  }
}

