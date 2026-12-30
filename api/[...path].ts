import {boundedRequestBody} from "../server/lib/requestSecurity.mjs";
import {fetchApiResponse} from "../server/lib/apiRequest.mjs";
import {apiSelector} from "../server/lib/apiAvailability.mjs";
import { apiPool, canRetry, orderApiPool, workerQuotaExceeded } from "../server/lib/apiPool.mjs";
export const config = { runtime: "edge" };
const forwarded = [
  "accept",
  "accept-language",
  "content-type",
  "origin",
  "referer",
  "cookie",
  "authorization",
  "range",
  "x-client-id",
  "x-usage-token",
  "x-client-usage",
];
// Server-only. Bind the assertion to a first-party browser challenge and to
// one games origin. The NT/Aeria login cookie or bearer token stays here.
const destinations=["https://xerox-games-omega.vercel.app","https://xeroxapp044.vercel.app"]
async function issueXLink(target:string,nonce:string,sub:string,name:string) {
 const secret=process.env.XEROX_GAMES_SIGNER_P256
 if(!secret||!destinations.includes(target)||!/^[0-9a-f]{64}$/.test(nonce)||
    !/^[A-Za-z0-9_-]{1,128}$/.test(sub)||!name||name.length>56)throw Error("link")
 const key=await crypto.subtle.importKey("pkcs8",Uint8Array.from(atob(secret),x=>x.charCodeAt(0)),{name:"ECDSA",namedCurve:"P-256"},false,["sign"])
 const bytes=(v:Uint8Array)=>btoa(String.fromCharCode(...v)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")
 const encode=(x:unknown)=>bytes(new TextEncoder().encode(JSON.stringify(x)))
 const iat=Math.floor(Date.now()/1000)
 const signing=encode({alg:"ES256",typ:"xg-link+jwt"})+"."+encode({iss:"yt",sub,name,aud:target,nonce,iat,exp:iat+60})
 const sig=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,new TextEncoder().encode(signing))
 return signing+"."+bytes(new Uint8Array(sig))
}
const realtimeTicketPath = '/api/account/realtime/ticket';

export default async function handler(request: Request): Promise<Response> {
  const startedAt = Date.now();
  // Keep the entire Edge invocation below its 25s first-response limit,
  // including health checks, request-body parsing and upstream retries.
  const deadline = startedAt + 18000;
  const url = new URL(request.url);
  if (url.pathname === '/api/account/xerox-grant') {
  const reply=(v:object,status=200)=>Response.json(v,{status,headers:{"Cache-Control":"private, no-store"}})
  if(request.method!=="POST"||request.headers.get("origin")!==url.origin||
     request.headers.get("content-type")?.split(";")[0]!=="application/json"||
     Number(request.headers.get("content-length")??0)>512)return reply({},403)
  try{
    const {target,nonce,expected}=await request.json()
    if(!destinations.includes(target)||typeof nonce!=="string"||!/^[0-9a-f]{64}$/.test(nonce))return reply({},400)
    const session=await handler(new Request(new URL('/api/account/session',url),{
      headers:{cookie:request.headers.get('cookie')||'',origin:url.origin}
    }))
    if(!session.ok)return reply({},session.status===401?401:503)
    const {user}=await session.json()
    if(!user?.id||user.username!==expected||user.banned||user.traffic_stopped||!user.termsAccepted)
      return reply({},403)
    return reply({proof:await issueXLink(target,nonce,String(user.id),user.username)})
  }catch{return reply({},503)}
  }
  if (url.pathname === '/api/feedback') {
    const deny = (status:number) => Response.json({error:'報告を処理できませんでした。'}, {status,headers:{'Cache-Control':'no-store'}});
    const token=process.env.NT_FEEDBACK_TOKEN;
    if(!token)return deny(503);
    const post=request.method==='POST';
    if(!post && request.method!=='GET')return deny(405);
    if(post && (request.headers.get('origin')!==url.origin ||
       request.headers.get('content-type')?.split(';')[0]!=='application/json'))return deny(403);
    try {
      const session = await handler(new Request(new URL('/api/account/session',url),{
        headers:{cookie:request.headers.get('cookie')||'',origin:url.origin}
      }));
      if(!session.ok)return deny(session.status===401?401:503);
      const {user}=await session.json();
      if(!user?.id || user.banned || user.traffic_stopped)return deny(401);
      if(!post && user.admin!==true)return deny(403);
      const target=new URL('https://xeroxyt-ntv7-feedback.xeroxyt-secondary.workers.dev/reports');
      if(!post && url.searchParams.has('before'))target.searchParams.set('before',url.searchParams.get('before')!);
      const body=post?await request.text():undefined;
      if(body && body.length>6000)return deny(413);
      const response=await fetch(target,{method:request.method,redirect:'error',body,
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','X-Sender':String(user.id)},
        signal:AbortSignal.timeout(5000)});
      if(!response.ok)return deny(response.status);
      return Response.json(await response.json(),{status:response.status,headers:{'Cache-Control':'private, no-store'}});
    }catch{return deny(503)}
  }
  if (/^\/api\/(?:instagram|tiktok|x|x-public-post|social-browser)(?:\/|$)/i.test(url.pathname)) {
    return Response.json({error:'Not found'}, {status:404});
  }
  const routeName = '/' + url.pathname.split('/').filter(Boolean).slice(0, 3).map((part, index) => index === 2 && part !== 'batch' ? ':id' : part).join('/');
  let attempts = 0;
  let upstreamIndex = 0;
  const respond = (response: Response, reason?: string) => {
    const fields = {event: 'api_request', operation: routeName, method: request.method, status: response.status, durationMs: Date.now() - startedAt, attempts, upstreamIndex, ...(reason ? {reason} : {})};
    // Request metadata is recorded once at the Cloudflare API boundary.
    if (response.status >= 500) console.warn(JSON.stringify(fields));
    else console.info(JSON.stringify(fields));
    return response;
  };

  // Internal telemetry is not a public API: prevent client-forged log entries.
  if(url.pathname==='/api/account/telemetry')return respond(Response.json({error:'Not found'},{status:404}));
  let pool: string[];
  try {
    pool = apiPool(process.env).filter(origin=>new URL(origin).hostname.endsWith('.workers.dev'));
  } catch {
    return respond(Response.json(
      { error: "API URLの環境変数を確認してください。" },
      { status: 503 },
    ), 'invalid_api_config');
  }
  if (url.pathname === "/api/transport-config")
    return respond(Response.json(
      { origins: [], mode: 'vercel-proxy' },
      { headers: { "Cache-Control": "no-store" } },
    ));
  if (!pool.length)
    return respond(Response.json(
      {
        error: "API_BASE_URL_1 を設定して再デプロイしてください。",
        code: "API_NOT_CONFIGURED",
      },
      { status: 503 },
    ), 'api_not_configured');
  const legacy =
    url.pathname === "/api/playback-gateway"
      ? url.searchParams.get("route")
      : null;
  const path = legacy || url.pathname;
  if (
    legacy &&
    !/^\/(stream|360|edu|scratch-edu)\/[A-Za-z0-9_-]+$/.test(legacy)
  )
    return respond(Response.json({ error: "Invalid playback route" }, { status: 400 }));
  const query = legacy ? "" : url.search;
  const headers = new Headers();
  for (const name of forwarded) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (/^\/api(?:\/|$)/.test(path)) headers.set('Accept','application/json');
  if (!headers.has('Origin')) headers.set('Origin', url.origin);
  if (process.env.API_SHARED_SECRET) headers.set('Authorization','Bearer '+process.env.API_SHARED_SECRET);
  const configuredPool = pool;
  const secondarySecret = process.env.API_SHARED_SECRET_2;
  const secondaryOrigin = secondarySecret ? apiPool({API_BASE_URL_2: process.env.API_BASE_URL_2})[0] : undefined;
  const headersFor = (origin: string) => {
    if (!secondarySecret || origin !== secondaryOrigin) return headers;
    const peerHeaders = new Headers(headers);
    peerHeaders.set('Authorization', 'Bearer ' + secondarySecret);
    return peerHeaders;
  };
  // Linked provider credentials use the primary Worker's encryption key.
  const linkedAccountRoute = /^\/api\/(auth|user)(\/|$)/.test(path)
    || path === '/api/account/cloudflare-session';
  if (linkedAccountRoute) pool = pool.filter(origin => origin !== secondaryOrigin);
  else {
    const preferred = request.headers.get('X-XeroxYT-Prefer-API');
    const ordered=orderApiPool(pool, secondaryOrigin, preferred);
    pool = await apiSelector.plan(ordered, headers, headersFor);
    // A Worker's HTTP health check can pass while its Durable Object rejects upgrades.
    if(path===realtimeTicketPath){
      const unavailable=configuredPool[Number(request.headers.get('X-XeroxYT-Realtime-Avoid'))-1];
      if(unavailable&&pool.length>1&&pool.includes(unavailable)){
        pool=[...pool.filter(origin=>origin!==unavailable),unavailable];
      }
    }
  }
  if (!pool.length) return respond(Response.json({error:'利用できるAPIがありません。しばらくしてから再試行してください。',code:'API_UNAVAILABLE'}, {status:503,headers:{'Cache-Control':'no-store'}}), 'health_check_failed');
  const readonly = ["GET", "HEAD"].includes(request.method);
  const sharedAccountRead = Boolean(secondaryOrigin) && /^\/api\/account(?:\/|$)/.test(path);
  const canTryAnother = readonly && (!/^\/api\/(account|auth)(\/|$)/.test(path) || sharedAccountRead);
  let body: Uint8Array | undefined;
  try{body=readonly?undefined:await boundedRequestBody(request);}catch{return respond(Response.json({error:'Request too large'},{status:413}));}
  if (body && body.byteLength > 1024 * 1024)
    return respond(Response.json({ error: "Request too large" }, { status: 413 }));
  let lastFailure = 'upstream_unavailable';
  for (let i = 0; i < pool.length; i++) {
    if (Date.now() >= deadline) break;
    attempts++;
    upstreamIndex = configuredPool.indexOf(pool[i]) + 1;
    try {
      const response = await fetchApiResponse(pool[i] + path + query, {
        method: request.method,
        headers: headersFor(pool[i]),
        body,
        redirect: "manual",
        signal: request.signal,
      }, Math.max(1, Math.min(12000, deadline - Date.now())));
      if (await workerQuotaExceeded(response)) {
        apiSelector.reportQuota(pool[i]);
        await response.body?.cancel();
        lastFailure = 'worker_daily_quota';
        console.warn(JSON.stringify({event:'api_worker_quota',operation:routeName,upstreamIndex}));
        continue;
      }
      // A route error or a per-user quota does not tell us whether this API is healthy.
      if (
        canRetry(request.method, path, response.status, sharedAccountRead) &&
        i < pool.length - 1
      ) {
        await response.body?.cancel();
        continue;
      }
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        return respond(Response.json(
          { error: "API returned an unexpected redirect" },
          { status: 502 },
        ), 'upstream_redirect');
      }
      const outgoing = new Headers(response.headers);
      if (path === realtimeTicketPath) outgoing.set('X-XeroxYT-Realtime-Preferred', pool[i] === (request.headers.get('X-XeroxYT-Prefer-API') === '2' ? secondaryOrigin || configuredPool[0] : configuredPool[0]) ? '1' : '0');
      outgoing.delete("content-encoding");
      outgoing.delete("content-length");
      outgoing.set("Cache-Control", "private, no-store");
      if (path === realtimeTicketPath && response.ok) outgoing.set('X-XeroxYT-Realtime-Origin', pool[i]);
      outgoing.set("X-XeroxYT-Transport", "proxy");
      outgoing.set("X-XeroxYT-API-Index", String(configuredPool.indexOf(pool[i]) + 1));
      return respond(new Response(response.body, {
        status: response.status,
        headers: outgoing,
      }));
    } catch (error) {
      lastFailure = error instanceof Error ? error.name : 'upstream_error';
      console.warn(JSON.stringify({event:'api_upstream_failure',operation:routeName,method:request.method,upstreamIndex,durationMs:Date.now()-startedAt,reason:lastFailure}));
      if (request.signal.aborted) throw error;
      if (!canTryAnother) break;
    }
  }
  return respond(Response.json(
    {
      error: lastFailure === 'worker_daily_quota' ? "APIの利用上限に達しました。利用できる接続先がありません。" : "登録されているAPIに接続できませんでした。",
      code: Date.now() >= deadline ? "API_TIMEOUT" : "API_UNAVAILABLE",
    },
    { status: Date.now() >= deadline ? 504 : 502, headers: {'Cache-Control':'no-store'} },
  ), lastFailure);
}
