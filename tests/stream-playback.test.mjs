import test from 'node:test';
import assert from 'node:assert/strict';
import {parseStreamUrl,requestStreamUrl,nativePlayerCommand} from '../src/lib/streamPlayback.mjs';
test('360p URL parsing accepts plain and JSON URLs and rejects malformed and non-HTTPS URLs',()=>{
 const url='https://media.example.test/video.mp4?token=x';
 assert.equal(parseStreamUrl(url),url);
 assert.equal(parseStreamUrl(JSON.stringify({url,height:360})),url);
 for(const bad of ['http://media.example.test/a','javascript:alert(1)','<html>error</html>','https://a:b@media.example.test/a',JSON.stringify({url,height:720})])assert.throws(()=>parseStreamUrl(bad));
});
test('streaming requests only the authenticated 360 route and never requests media bytes',async()=>{
 const url='https://media.example.test/video.mp4';
 assert.equal(await requestStreamUrl('abcdefghijk',undefined,async(path,options)=>{assert.equal(path,'/api/360/abcdefghijk');assert.equal(options.cache,'no-store');return new Response(url);}),url);
 await assert.rejects(requestStreamUrl('invalid',undefined,()=>assert.fail('invalid ID must not request')));
 await assert.rejects(requestStreamUrl('abcdefghijk',undefined,async()=>new Response('denied',{status:403})));
 await assert.rejects(requestStreamUrl('abcdefghijk',undefined,async()=>new Response('<html>',{headers:{'content-type':'text/html'}})));
});
test('native commands preserve seek, mute, volume, playback rate and play/pause',()=>{
 const media={duration:100,currentTime:0,volume:1,muted:false,playbackRate:1,paused:true,play(){this.paused=false;return Promise.resolve();},pause(){this.paused=true;}};
 nativePlayerCommand(media,'playVideo');assert.equal(media.paused,false);
 nativePlayerCommand(media,'seekTo',[120]);assert.equal(media.currentTime,100);
 nativePlayerCommand(media,'mute');assert.equal(media.muted,true);
 nativePlayerCommand(media,'setVolume',[35]);assert.equal(media.volume,.35);
 nativePlayerCommand(media,'setPlaybackRate',[1.5]);assert.equal(media.playbackRate,1.5);
 nativePlayerCommand(media,'pauseVideo');assert.equal(media.paused,true);
});
