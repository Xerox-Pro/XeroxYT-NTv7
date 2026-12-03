import ThemeSettings from './ThemeSettings';
import {displayDefaults,updateDisplayPreferences,useDisplayPreferences} from '../lib/displayPreferences';
const sizes=[['thumbnailSize','サムネイルのサイズ'],['playerSize','プレイヤーのサイズ'],['textSize','動画タイトルの文字サイズ'],['density','カードの余白']] as const;
const toggles=[['hideShorts','ショートを非表示'],['hideCategories','カテゴリーバーを非表示'],['hideAvatars','動画カードのチャンネル画像を非表示'],['hideViews','動画カードの再生数を非表示'],['hideDates','動画カードの公開日時を非表示'],['reduceMotion','アニメーションを減らす']] as const;
export default function DisplaySettings(){const prefs=useDisplayPreferences();return <section className="display-settings"><header><h1>表示・再生設定</h1><p>このデバイスの表示を、自分の使いやすい形に変更できます。</p></header><ThemeSettings/>
<label className="settings-row">
  <span>画面の配置</span>
  <select value={prefs.classicLayout ? 'classic' : 'glass'} onChange={event => updateDisplayPreferences({classicLayout: event.target.value === 'classic'})}>
    <option value="glass">Liquid Glass</option>
    <option value="classic">従来の配置</option>
  </select>
</label>
{sizes.map(([key,label])=><label className="settings-row" key={key}><span>{label}</span><select value={prefs[key]} onChange={event=>updateDisplayPreferences({[key]:event.target.value})}><option value="small">小さめ</option><option value="normal">標準</option><option value="large">大きめ</option></select></label>)}{toggles.map(([key,label])=><label className="settings-row" key={key}><span>{label}</span><input type="checkbox" checked={prefs[key]} onChange={event=>updateDisplayPreferences({[key]:event.target.checked})}/></label>)}<button className="settings-reset" onClick={()=>updateDisplayPreferences(displayDefaults)}>表示設定を標準に戻す</button></section>;}
