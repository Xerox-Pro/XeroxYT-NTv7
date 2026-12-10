import test from 'node:test';import assert from 'node:assert/strict';import{mkdtemp,rm}from'node:fs/promises';import path from'node:path';import{pathToFileURL}from'node:url';import{build}from'esbuild';import React,{act}from'react';import{createRoot}from'react-dom/client';import{JSDOM}from'jsdom';
test('player settings persist without ambient lighting, effects preserve playback and search controls apply every group',async()=>{
 const dir=await mkdtemp(path.resolve('node_modules/.player-settings-'));const outfile=path.join(dir,'ui.mjs');
 await build({stdin:{contents:"export {default as Settings} from './src/components/PlaybackSettings';export {default as Filters} from './src/components/SearchFilters';export * from './src/lib/playerPreferences';export * from './src/hooks/useSleepTimer';",resolveDir:process.cwd(),loader:'tsx'},outfile,bundle:true,packages:'external',platform:'node',format:'esm',jsx:'automatic'});
 const ui=await import(pathToFileURL(outfile));const dom=new JSDOM('<div id="root"></div>',{url:'https://example.test',pretendToBeVisual:true});const props=['window','document','HTMLElement','HTMLButtonElement','HTMLInputElement','HTMLSelectElement','HTMLTextAreaElement','AbortController','AbortSignal','HTMLFieldSetElement','Element','Event','MouseEvent','localStorage','getComputedStyle','MutationObserver','requestAnimationFrame','cancelAnimationFrame','ResizeObserver'];const old=new Map(props.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));for(const k of props)Object.defineProperty(globalThis,k,{value:k==='ResizeObserver'?class {observe(){} unobserve(){} disconnect(){}}:dom.window[k],configurable:true});dom.window.HTMLCanvasElement.prototype.getContext=()=>null;dom.window.HTMLElement.prototype.scrollIntoView=()=>{};globalThis.IS_REACT_ACT_ENVIRONMENT=true;dom.window.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
 const root=createRoot(document.getElementById('root'));let result,stops=0;
 function Probe(){ui.useSleepTimer(()=>stops++);const p=ui.usePlayerPreferences();return React.createElement('iframe',{title:'unchanged player',style:ui.videoEffectsStyle(p)});}
 try{
  await act(async()=>root.render(React.createElement(React.Fragment,null,React.createElement(Probe),React.createElement(Probe),React.createElement(ui.Settings),React.createElement(ui.Filters,{params:new URLSearchParams(),onApply:p=>result=p}))));
  const frame=document.querySelector('iframe');
  await act(async()=>document.querySelector('[aria-label="再生設定を開く"]').click());assert.ok(document.querySelector('dialog[open]'));assert.equal(document.querySelector('dialog').textContent.includes('アンビエント'),false);assert.equal(document.querySelector('.ambient-concert'),null);assert.equal(document.querySelectorAll('iframe').length,2,'no background video is created');
  await act(async()=>[...document.querySelectorAll('button')].find(n=>n.textContent==='ストリーミング（360p）').click());assert.equal(ui.readPlayerPreferences().mode,'stream');assert.equal(JSON.parse(localStorage.getItem('xerox_player_preferences_v1')).mode,'stream');
  await act(async()=>[...document.querySelectorAll('button')].find(n=>n.textContent==='埋め込み（自動画質）').click());assert.equal(ui.readPlayerPreferences().mode,'embed');
  await act(async()=>[...document.querySelectorAll('button')].find(n=>n.textContent==='シネマ').click());assert.match(frame.style.filter,/contrast\(115%\)/);assert.equal(document.querySelector('iframe'),frame,'effects do not restart playback');
  await act(async()=>[...document.querySelectorAll('button')].find(n=>n.textContent.trim()==='停止までの時間').click());
  await act(async()=>[...document.querySelectorAll('[role=menuitem]')].find(n=>n.textContent.trim()==='30分').click());assert.ok(ui.readPlayerPreferences().sleepUntil>Date.now());assert.match(document.querySelector('.sleep-status').textContent,/30分/);
  await act(async()=>ui.updatePlayerPreferences({sleepUntil:Date.now()-1}));assert.equal(stops,2,'timer expiry pauses every mounted player, including a preloaded embed');
  await act(async()=>document.querySelector('[aria-label="再生設定を閉じる"]').click());assert.equal(document.querySelector('dialog'),null);assert.equal(document.activeElement.getAttribute('aria-label'),'再生設定を開く');
  // GAS Shorts exposes the same persisted player preference as the watch page.
  window.__XEROX_GAS_ASSETS__={};
  await act(async()=>root.render(React.createElement(ui.Settings,{short:true})));
  await act(async()=>document.querySelector('[aria-label="再生設定を開く"]').click());
  await act(async()=>[...document.querySelectorAll('button')].find(n=>n.textContent==='ストリーミング（Piped・高画質）').click());
  assert.equal(ui.readPlayerPreferences().mode,'stream');
  const quality=document.querySelector('[aria-label="ショートの優先画質"]');assert.ok(quality);
  await act(async()=>{quality.value='1080';quality.dispatchEvent(new dom.window.Event('change',{bubbles:true}));});assert.equal(ui.readPlayerPreferences().quality,1080);
  await act(async()=>[...document.querySelectorAll('button')].find(n=>n.textContent==='埋め込み（自動画質）').click());
  assert.equal(ui.readPlayerPreferences().mode,'embed');delete window.__XEROX_GAS_ASSETS__;
  await act(async()=>root.render(React.createElement(ui.Filters,{params:new URLSearchParams(),onApply:p=>result=p})));
  await act(async()=>document.querySelector('.search-filter-trigger').click());assert.equal(document.querySelectorAll('.search-filter-grid fieldset').length,5);
  for(const label of ['1時間以内','再生リスト','20分超','視聴回数']){
   const option=[...document.querySelectorAll('.search-filter-grid button')].find(node=>node.textContent.trim()===label);
   assert.ok(option,label);
   await act(async()=>option.click());
  }
  await act(async()=>document.querySelector('.search-feature-options [role=checkbox]').click());
  await act(async()=>document.querySelector('.search-filter-panel button[aria-label="適用"]').click());
  assert.equal(result.get('upload_date'),'hour');assert.equal(result.get('type'),'playlist');assert.equal(result.get('duration'),'over_twenty_mins');assert.equal(result.get('sort'),'view_count');assert.equal(result.get('features'),'live');
 }finally{await act(async()=>root.unmount());dom.window.close();for(const[k,v]of old){if(v)Object.defineProperty(globalThis,k,v);else delete globalThis[k];}delete globalThis.IS_REACT_ACT_ENVIRONMENT;await rm(dir,{recursive:true,force:true});}
});
