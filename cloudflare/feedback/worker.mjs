// DB: management D1. Secrets: PRIVATE_KEY (PKCS8 base64), TOKEN (Vercel only).
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const json = (data,status=200) => Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const hash = async s => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
async function open({key,iv,data},privateKey) {
  const raw = await crypto.subtle.decrypt({name:'RSA-OAEP'},privateKey,bytes(key));
  const aes = await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt']);
  const content = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(iv)},aes,bytes(data));
  const {title,body,kind} = JSON.parse(new TextDecoder().decode(content));
  if(!['bug','request'].includes(kind) || typeof title!=='string' || typeof body!=='string' ||
     !title.trim() || !body.trim() || title.length>80 || body.length>500) throw Error();
  return {kind,title,body};
}
export default {
 async fetch(req,env) {
  const {pathname,searchParams}=new URL(req.url);
  const token=req.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if(!token) return json({},403);
  try {
   if(pathname==='/maintenance' && req.method==='POST') {
    // One-use capability issued by an authenticated Cloudflare D1 operator.
    const grant=await env.DB.prepare('DELETE FROM ntv7_feedback_reads WHERE digest=? AND expires BETWEEN unixepoch()*1000 AND (unixepoch()+120)*1000 RETURNING digest')
      .bind(await hash(token)).first();
    if(!grant)return json({},403);
   } else if(pathname!=='/reports'||token!==env.TOKEN)return json({},403);
   const privateKey=await crypto.subtle.importKey('pkcs8',bytes(env.PRIVATE_KEY),{name:'RSA-OAEP',hash:'SHA-256'},false,['decrypt']);
   if(pathname==='/reports' && req.method==='POST'){
    const sender=req.headers.get('X-Sender');
    if(!sender||Number(req.headers.get('Content-Length'))>6000)return json({},400);
    const payload=await req.text();
    if(payload.length>6000)return json({},400);
    try{await open(JSON.parse(payload),privateKey)}catch{return json({},400)}
    const id=await hash(env.TOKEN+':'+sender);
    const row=await env.DB.prepare('INSERT INTO ntv7_feedback(created,sender,envelope) SELECT unixepoch()*1000,?,? WHERE (SELECT count(*) FROM ntv7_feedback WHERE sender=? AND created>unixepoch()*1000-3600000)<5 RETURNING id')
      .bind(id,payload,id).first();
    return row?json({ok:true},201):json({},429);
   }
   if(pathname==='/reports'&&req.method!=='GET')return json({},405);
   const before=Number(searchParams.get('before')||Number.MAX_SAFE_INTEGER);
   if(!Number.isSafeInteger(before)||before<1)return json({},400);
   const {results}=await env.DB.prepare('SELECT id,created,envelope FROM ntv7_feedback WHERE id<? ORDER BY id DESC LIMIT 21').bind(before).all();
   const items=await Promise.all(results.slice(0,20).map(async ({id,created,envelope})=>{
     try{return {id,created,...await open(JSON.parse(envelope),privateKey)}}
     catch{return {id,created,error:true}}
   }));
   return json({items,more:results.length>20});
  }catch{return json({},503)}
 }
};
