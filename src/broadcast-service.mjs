const MAX_BODY_BYTES=16*1024;
const EVENT_TYPES=new Set(["announcement","release","status","security-advisory"]);
function json(body,status,extra={}){return new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff",...extra}})}
function authorized(request,env){
 const expected=env.BROADCAST_AUTH_TOKEN, supplied=request.headers.get("authorization")||"";
 if(typeof expected!=="string"||expected.length<32||!supplied.startsWith("Bearer ")) return false;
 const actual=supplied.slice(7); if(actual.length!==expected.length) return false;
 let diff=0; for(let i=0;i<expected.length;i++) diff|=expected.charCodeAt(i)^actual.charCodeAt(i);
 return diff===0;
}
export async function handleBroadcastRequest(request,env){
 if(request.method!=="POST") return json({error:"method_not_allowed"},405,{allow:"POST"});
 if(!authorized(request,env)) return json({error:"unauthorized"},401);
 if(!env.BROADCAST_QUEUE||typeof env.BROADCAST_QUEUE.send!=="function") return json({error:"broadcast_unavailable"},503);
 const declared=Number(request.headers.get("content-length")||0);
 if(declared>MAX_BODY_BYTES) return json({error:"payload_too_large"},413);
 const raw=await request.text(); if(new TextEncoder().encode(raw).byteLength>MAX_BODY_BYTES) return json({error:"payload_too_large"},413);
 let input; try{input=JSON.parse(raw)}catch{return json({error:"invalid_json"},400)}
 if(!input||typeof input!=="object"||Array.isArray(input)) return json({error:"invalid_payload"},400);
 if(!EVENT_TYPES.has(input.type)) return json({error:"unsupported_event_type"},400);
 if(typeof input.message!=="string"||input.message.trim().length<1||input.message.length>2000) return json({error:"invalid_message"},400);
 const event={id:crypto.randomUUID(),type:input.type,message:input.message.trim(),createdAt:new Date().toISOString()};
 await env.BROADCAST_QUEUE.send(event);
 return json({accepted:true,eventId:event.id},202);
}
export async function handleBroadcastQueue(batch,env){
 if(!env.BROADCAST_SINK||typeof env.BROADCAST_SINK.fetch!=="function"){for(const m of batch.messages)m.retry();return}
 for(const m of batch.messages){try{
  const result=await env.BROADCAST_SINK.fetch("https://broadcast-sink.internal/events",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(m.body)});
  if(!result.ok) throw new Error("sink_rejected"); m.ack();
 }catch{m.retry()}}
}
