import { handleBroadcastRequest, handleBroadcastQueue } from "./broadcast-service.mjs";
const headers = {"X-Content-Type-Options":"nosniff","Referrer-Policy":"strict-origin-when-cross-origin","X-Frame-Options":"DENY","Permissions-Policy":"camera=(), microphone=(), geolocation=()","Content-Security-Policy":"default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; upgrade-insecure-requests","Cross-Origin-Opener-Policy":"same-origin","X-Permitted-Cross-Domain-Policies":"none","Cache-Control":"no-store"};
function response(body,status=200,type="text/plain; charset=utf-8",extra={}){return new Response(body,{status,headers:{...headers,"Content-Type":type,...extra}})}
export default {
 async fetch(request,env){
  const url=new URL(request.url);
  if(url.pathname==="/healthz"){
   if(request.method!=="GET"&&request.method!=="HEAD") return response("Method Not Allowed\n",405,undefined,{Allow:"GET, HEAD"});
   return response("ok\n");
  }
  if(url.pathname==="/api/broadcast") return handleBroadcastRequest(request,env);
  if(request.method!=="GET"&&request.method!=="HEAD") return response("Method Not Allowed\n",405,undefined,{Allow:"GET, HEAD"});
  if(!env.ASSETS) return response("Static asset binding is not configured.\n",503);
  const asset=await env.ASSETS.fetch(request); const h=new Headers(asset.headers);
  for(const [k,v] of Object.entries(headers)) h.set(k,v);
  if(url.pathname==="/") h.set("Cache-Control","public, max-age=300, stale-while-revalidate=60");
  return new Response(asset.body,{status:asset.status,statusText:asset.statusText,headers:h});
 },
 async queue(batch,env){return handleBroadcastQueue(batch,env)}
};
