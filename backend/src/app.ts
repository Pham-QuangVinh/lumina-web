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
  if (config.production && url.origin !== new URL(config.origin).origin) return reply(403,'Tên miền chưa được cấu hình cho ứng dụng.');
  if (headers.get('sec-fetch-site') === 'cross-site') return reply(403,'Yêu cầu không hợp lệ.');
  if (!['GET','HEAD','POST','PUT','DELETE'].includes(request.method)) return reply(405,'Phương thức không được hỗ trợ.');
  try {
    let body: Uint8Array | undefined;
    if (!['GET','HEAD'].includes(request.method)) {
      const chunks:Uint8Array[]=[]; let size=0;
      const reader=request.body?.getReader();
      if(reader) { try { for(;;) {const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>3*1024*1024){await reader.cancel();return reply(413,'Tệp quá lớn.');}chunks.push(value);} } finally {reader.releaseLock();} }
      body=Buffer.concat(chunks);
      if(body.length && !/^(application\/json|multipart\/form-data)(;|$)/i.test(headers.get('content-type') || ''))return reply(415,'Content-Type không hợp lệ.');
    }
    const req=new Request(url,{method:request.method,headers,...(body?{body:body as BodyInit}:{})});
    const result=await requestTransaction(req,()=>handle(req));
    result.headers.set('X-Request-ID',id);
    if (result.status >= 400) {
      console.warn('API rejected', {
        requestId: id,
        method: req.method,
        status: result.status
      });
    }
    return result;
  } catch(error:any) {
    console.error('API failed',{requestId:id,name:error?.name,code:error?.code});
    return reply(503,'Dịch vụ tạm thời không sẵn sàng. Vui lòng thử lại.');
  }
}

