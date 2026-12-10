import {apiFetch} from './apiTransport.mjs';
function safeUrl(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.hostname.includes('.')?u.href:null;}catch{return null;}}
export function normalizePiped(data,canPlay=()=>true){
 const normalize=s=>{const url=safeUrl(s?.url);return url?{...s,url}:null;};
 const playable=s=>canPlay(s.mimeType,s.codec);
 const audio=(data.audioStreams||[]).map(normalize).filter(s=>s&&playable(s)).sort((a,b)=>b.bitrate-a.bitrate);
 const tracks=(data.videoStreams||[]).map(normalize).filter(s=>s&&playable(s)&&(!s.videoOnly||audio.length)).sort((a,b)=>b.height-a.height||b.fps-a.fps||Number(a.videoOnly)-Number(b.videoOnly)||b.bitrate-a.bitrate);
 const hlsUrl=safeUrl(data.hls);
 return {tracks,audio,...(hlsUrl?{hlsUrl}:{})};
}
export function choosePiped(manifest,quality=0){
 const tracks=manifest.tracks;
 const v=(quality?tracks.find(s=>s.height===quality)||tracks.find(s=>s.height<quality):tracks[0])||tracks.at(-1);
 if(!v&&manifest.hlsUrl)return {url:manifest.hlsUrl,hls:true,height:0,video:null,audio:null,audioUrl:null};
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
 throw Error('Stream lookup failed ('+res.status+')');
}
export function attachAudioSync(video,audio,onError=()=>{}){
 let disposed=false,waiting=false,pending=false;
 const seek=()=>{
  const target=video.currentTime;
  if(audio.readyState<1||audio.seeking||Math.abs(audio.currentTime-target)<=.15)return;
  const ranges=audio.seekable;
  for(let index=0;index<ranges.length;index++){
   if(target>=ranges.start(index)&&target<=ranges.end(index)){
    try{audio.currentTime=target;}catch{}
    break;
   }
  }
 };
 const settings=()=>{audio.volume=video.volume;audio.muted=video.muted;audio.playbackRate=video.playbackRate;};
 const sync=()=>{
  if(disposed)return;
  settings();
  seek();
  if(video.paused||video.ended||video.seeking||waiting){
   audio.pause();
   return;
  }
  if(!audio.paused||pending)return;
  pending=true;
  void audio.play().catch(failure=>{
   if(disposed||video.paused||video.ended||video.seeking||waiting||failure?.name==='AbortError')return;
   video.pause();
   onError();
  }).finally(()=>{pending=false;});
 };
 const pause=()=>audio.pause(),wait=()=>{waiting=true;audio.pause();},playing=()=>{waiting=false;sync();},error=()=>{if(!disposed){video.pause();onError();}};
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

export function attachHls(video,url,onError,quality=0){
 const controller=new AbortController();
 let hls;
 async function setup(){
  if(video.canPlayType('application/vnd.apple.mpegurl')){
   video.src=url;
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
  hls.loadSource(url);
  hls.attachMedia(video);
 }
 void setup().catch(()=>{if(!controller.signal.aborted)onError();});
 return()=>{
  controller.abort();
  if(hls)hls.destroy();
  else{video.removeAttribute('src');video.load();}
 };
}
