import { GlassTabs } from './liquid-glass/glass-tabs';
import { sweepPage } from './liquid-glass/glass-sweep';
import {useEffect,useState} from 'react';
import {readTheme,setTheme} from '../lib/theme.mjs';
export default function ThemeSettings(){const [mode,setMode]=useState(readTheme);useEffect(()=>{const changed=()=>setMode(readTheme());window.addEventListener('xerox-theme-changed',changed);return()=>window.removeEventListener('xerox-theme-changed',changed);},[]);return <section className="transport-settings"><h2>表示テーマ</h2><GlassTabs aria-label="表示テーマ" value={mode} options={[{value:'system',label:'自動'},{value:'light',label:'ライト'},{value:'dark',label:'ダーク'}]} onValueChange={value=>{
const change=()=>setTheme(value);
const anchor=document.activeElement?.getBoundingClientRect();
if(document.documentElement.dataset.prefReduceMotion==='true'||!sweepPage({at:{x:anchor?anchor.left+anchor.width/2:innerWidth/2,y:anchor?anchor.top+anchor.height/2:innerHeight/2},work:Promise.resolve(),change}))change();
}}/><p>デバイスに合わせる場合、端末のダーク／ライト設定の変更にも自動で追従します。</p></section>;}
