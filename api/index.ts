// Vercel Node.js function. No listen(), migration, seeding, or local-file writes.
import { ipAddress } from '@vercel/functions';
import { dispatch } from '../backend/src/app.js';
export default {
  async fetch(request: Request) {
    const url=new URL(request.url);
    // Rewrite /api/:path* -> /api/index?path=:path*. Preserve report/search query parameters.
    if(url.pathname==='/api/index') {
      const route=url.searchParams.get('path') || '';
      url.searchParams.delete('path');
      if(!/^[a-zA-Z0-9_\/-]*\.?[a-zA-Z0-9]*$/.test(route))return new Response('{"error":"Invalid API path"}',{status:400,headers:{'Content-Type':'application/json'}});
      url.pathname='/api/'+route;
    }
    const rewritten=new Request(url,request);
    return dispatch(rewritten,ipAddress(request) || 'unknown');
  }
};

