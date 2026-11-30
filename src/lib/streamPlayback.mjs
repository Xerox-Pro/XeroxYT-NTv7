// Use the existing authenticated 360p route; do not fetch video bytes through Vercel.
// The endpoint may return a legacy plain-text URL or a JSON media descriptor.
import {apiFetch} from './apiTransport.mjs';
export function parseStreamUrl(text){
 if(typeof text!=='string'||text.length>16384)throw Error('動画URLの形式が不正です。');
 let value=text.trim();
 if(value.startsWith('{')){
  const data=JSON.parse(value);
  if(data.height!=null&&Number(data.height)!==360)throw Error('360pの動画を取得できませんでした。');
  value=data.url;
 }
 if(typeof value!=='string'||!value||/[\s<>]/.test(value))throw Error('動画URLの形式が不正です。');
 const url=new URL(value);
 if(url.protocol!=='https:'||url.username||url.password||url.port||!url.hostname.includes('.')||url.hostname==='localhost')throw Error('安全な動画URLを取得できませんでした。');
 return url.href;
}
export async function requestStreamUrl(id,signal,fetcher=apiFetch){
 if(!/^[A-Za-z0-9_-]{11}$/.test(id))throw Error('動画IDが不正です。');
 const response=await fetcher('/api/360/'+encodeURIComponent(id),{signal,cache:'no-store',headers:{Accept:'text/plain, application/json'}});
 if(!response.ok)throw Error('ストリーミングURLを取得できませんでした（'+response.status+'）。');
 if(/text\/html/i.test(response.headers.get('content-type')||''))throw Error('動画URLではなくHTMLが返されました。');
 const reader=response.body?.getReader();if(!reader)throw Error('動画URLが空です。');
 const decoder=new TextDecoder();let text='',size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384)throw Error('動画URLの応答が大きすぎます。');text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 return parseStreamUrl(text);
}
export function nativePlayerCommand(media,command,args=[]){
 switch(command){
 case 'playVideo':void media.play().catch(()=>{});break;
 case 'pauseVideo':media.pause();break;
 case 'seekTo':if(Number.isFinite(args[0]))media.currentTime=Math.max(0,Number.isFinite(media.duration)?Math.min(media.duration,args[0]):args[0]);break;
 case 'mute':media.muted=true;break;
 case 'unMute':media.muted=false;break;
 case 'setVolume':if(Number.isFinite(args[0]))media.volume=Math.max(0,Math.min(1,args[0]/100));break;
 case 'setPlaybackRate':if(Number.isFinite(args[0])&&args[0]>0)media.playbackRate=args[0];break;
 }
}
