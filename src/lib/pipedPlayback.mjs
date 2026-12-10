import {parseInvidiousStreams,providerOrigins,rewriteHlsPlaylist} from './invidiousStreams.mjs';
import {apiFetch} from './apiTransport.mjs';
function safeUrl(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.hostname.includes('.')?u.href:null;}catch{return null;}}
export function normalizePiped(data,canPlay=()=>true){
 const normalize=s=>{const url=safeUrl(s?.url);return url?{...s,url}:null;};
 const playable=s=>canPlay(s.mimeType,s.codec);
 const audio=(data.audioStreams||[]).map(normalize).filter(s=>s&&playable(s)).sort((a,b)=>b.bitrate-a.bitrate);
 const tracks=(data.videoStreams||[]).map(normalize).filter(s=>s&&playable(s)&&(!s.videoOnly||audio.length)).sort((a,b)=>b.height-a.height||b.fps-a.fps||Number(a.videoOnly)-Number(b.videoOnly)||b.bitrate-a.bitrate);
 const hlsUrl=typeof data.hls==='string'&&data.hls.startsWith('/api/media-track?')?data.hls:safeUrl(data.hls);
 return {tracks,audio,...(hlsUrl?{hlsUrl,hlsMaster:safeUrl(data.hlsMaster)}:{})};
}
export function choosePiped(manifest,quality=0){
 const tracks=manifest.tracks;
 const v=(quality?tracks.find(s=>s.height===quality)||tracks.find(s=>s.height<quality):tracks[0])||tracks.at(-1);
 if(!v&&manifest.hlsUrl)return {url:manifest.hlsUrl,hls:true,hlsMaster:manifest.hlsMaster,height:0,video:null,audio:null,audioUrl:null};
 if(!v)throw Error('端末で再生可能な形式がありません。');
 return {url:v.url,height:v.height,audioUrl:v.videoOnly?manifest.audio[0]?.url:null,video:v,audio:v.videoOnly?manifest.audio[0]:null};
}
export async function requestPiped(id,signal,fetcher=apiFetch){
 if(!/^[A-Za-z0-9_-]{11}$/.test(id))throw Error('動画IDが不正です。');
 const gas=Boolean(window.__XEROX_GAS_ASSETS__);
 const options={signal,cache:'no-store',headers:{Accept:'application/json'}};
 const media=document.createElement('video');
 const normalize=data=>normalizePiped(data,(mime,codec)=>Boolean(media.canPlayType(codec?mime+'; codecs="'+codec+'"':mime)));
 const res=await fetcher('/api/video/'+id+(gas?'/piped':'/streams'),options);
 if(res.ok)return normalize(await res.json());
 if(gas||res.status<500)throw Error('Stream lookup failed ('+res.status+')');
 // The public API supports CORS. Its server-to-server and browser availability differ.
 for(const origin of providerOrigins){
  try{
   const response=await fetch(origin+'/api/v1/videos/'+id,{
    ...options,credentials:'omit',redirect:'error',
    signal:AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(5000)]),
   });
   if(!response.ok)continue;
   const data=parseInvidiousStreams(await response.json(),origin);
   if(!data)break;
   const manifest=normalize(data);
   if(manifest.tracks.length||manifest.hlsUrl)return manifest;
  }catch{signal?.throwIfAborted();}
 }
 throw Error('Stream provider unavailable');
}
export function attachAudioSync(video,audio,onError=()=>{}){
 let disposed=false,waiting=false,pending=false;
 const seek=()=>{if(audio.readyState>=1&&Math.abs(audio.currentTime-video.currentTime)>.15){try{audio.currentTime=video.currentTime;}catch{}}};
 const settings=()=>{audio.volume=video.volume;audio.muted=video.muted;audio.playbackRate=video.playbackRate;};
 const sync=()=>{if(disposed)return;settings();seek();if(video.paused||video.ended||video.seeking||waiting){audio.pause();return;}if(audio.paused&&!pending){pending=true;void audio.play().catch(()=>{if(!disposed&&!video.paused&&!waiting){video.pause();onError();}}).finally(()=>{pending=false;});}};
 const pause=()=>audio.pause(),wait=()=>{waiting=true;audio.pause();},playing=()=>{waiting=false;sync();},error=()=>{video.pause();onError();};
 const events={play:sync,playing,pause,waiting:wait,seeking:wait,seeked:playing,timeupdate:sync,ratechange:settings,volumechange:settings,ended:pause};
 const ae={loadedmetadata:sync,canplay:sync,error};
 Object.entries(events).forEach(([n,fn])=>video.addEventListener(n,fn));Object.entries(ae).forEach(([n,fn])=>audio.addEventListener(n,fn));sync();
 return()=>{disposed=true;Object.entries(events).forEach(([n,fn])=>video.removeEventListener(n,fn));Object.entries(ae).forEach(([n,fn])=>audio.removeEventListener(n,fn));audio.pause();};
}
export async function downloadPipedTrack(track,id,kind){
 const url=safeUrl(track?.url);if(!url)throw Error('URLが無効です。');
 const limit=100*1024*1024;
 const options={credentials:'omit',referrerPolicy:'no-referrer'};
 const chunks=[];
 if(typeof track.downloadUrl==='string'&&track.downloadUrl.startsWith('/api/media-track?')){
  const chunkSize=2*1024*1024;
  let offset=0,total;
  do{
   const end=offset+chunkSize-1;
   const res=await fetch(track.downloadUrl,{...options,headers:{Range:'bytes='+offset+'-'+end}});
   const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('Content-Range')||'');
   const size=Number(range?.[3]);
   const last=Number(range?.[2]);
   if(res.status!==206||Number(range?.[1])!==offset||last<offset||last> end||last>=size||size>limit||(total!==undefined&&size!==total)){
    await res.body?.cancel();
    throw Error('Download range unavailable');
   }
   total=size;
   const chunk=await res.arrayBuffer();
   if(chunk.byteLength!==last-offset+1)throw Error('Incomplete download range');
   chunks.push(chunk);
   offset=last+1;
  }while(offset<total);
 }else{
  const res=await fetch(url,options);
  if(!res.ok||Number(res.headers.get('content-length'))>limit){await res.body?.cancel();throw Error('Download unavailable');}
  const reader=res.body?.getReader();
  if(!reader)throw Error('Download body unavailable');
  let size=0;
  try{
   for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.length;
    if(size>limit)throw Error('Download exceeds size limit');
    chunks.push(value);
   }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 }
 const object=URL.createObjectURL(new Blob(chunks,{type:track.mimeType}));
 const a=document.createElement('a');a.href=object;a.download=id+'-'+kind+'.'+(track.mimeType.includes('webm')?'webm':track.mimeType==='audio/mp4'?'m4a':track.mimeType==='audio/mpeg'?'mp3':'mp4');document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(object),60000);
}

export function attachHls(video,url,onError,quality=0,masterUrl){
 const controller=new AbortController();
 let objectUrl,hls;
 async function setup(){
  let source=url;
  if(masterUrl&&providerOrigins.includes(new URL(masterUrl).origin)){
   try{
    const response=await fetch(masterUrl,{credentials:'omit',redirect:'error',signal:controller.signal});
    if(response.ok){
     const manifest=rewriteHlsPlaylist(await response.text(),masterUrl,window.location.origin);
     if(controller.signal.aborted)return;
     objectUrl=URL.createObjectURL(new Blob([manifest],{type:'application/vnd.apple.mpegurl'}));
     source=objectUrl;
    }
   }catch{if(controller.signal.aborted)return;}
  }
  if(controller.signal.aborted)return;
  if(!objectUrl&&video.canPlayType('application/vnd.apple.mpegurl')){
   video.src=source;
   return;
  }
  const {default:Hls}=await import('hls.js');
  if(controller.signal.aborted)return;
  if(!Hls.isSupported()){onError();return;}
  hls=new Hls({enableWorker:false});
  hls.on(Hls.Events.ERROR,(_event,error)=>{if(error.fatal)onError();});
  hls.on(Hls.Events.MANIFEST_PARSED,()=>{
   if(!quality)return;
   const levels=hls.levels.map((level,index)=>({height:level.height,index})).sort((a,b)=>b.height-a.height);
   const level=levels.find(level=>level.height<=quality)||levels.at(-1);
   if(level)hls.currentLevel=level.index;
  });
  hls.loadSource(source);
  hls.attachMedia(video);
 }
 void setup().catch(()=>{if(!controller.signal.aborted)onError();});
 return()=>{
  controller.abort();
  if(hls)hls.destroy();
  else{video.removeAttribute('src');video.load();}
  if(objectUrl)URL.revokeObjectURL(objectUrl);
 };
}
