import { useState } from 'react';
import { SlidersHorizontal, Eye } from 'lucide-react';
import { GlassSelect } from './liquid-glass/glass-select';
import { GlassSearch } from './liquid-glass/glass-search';
import { Switch } from './liquid-glass/controls/Switch';
import { GlassSlideToConfirm } from './liquid-glass/glass-slide-to-confirm';
import { GlassDialog, GlassDialogTrigger, GlassDialogContent, GlassDialogTitle, GlassDialogClose } from './liquid-glass/glass-dialog';
import { GlassToaster, toast } from './liquid-glass/glass-toast';
import ThemeSettings from './ThemeSettings';
import {displayDefaults,updateDisplayPreferences,useDisplayPreferences} from '../lib/displayPreferences';
const sizes=[['thumbnailSize','サムネイルのサイズ'],['playerSize','プレイヤーのサイズ'],['textSize','動画タイトルの文字サイズ'],['density','カードの余白']] as const;
const toggles=[['hideShorts','ショートを非表示'],['hideCategories','カテゴリーバーを非表示'],['hideAvatars','動画カードのチャンネル画像を非表示'],['hideViews','動画カードの再生数を非表示'],['hideDates','動画カードの公開日時を非表示'],['reduceMotion','アニメーションを減らす']] as const;

const options = [{value:'small',label:'小さめ'}, {value:'normal',label:'標準'}, {value:'large',label:'大きめ'}];
const layers = [
  {value:'sizes', label:'サイズ', icon:<SlidersHorizontal/>, items:sizes.map(([value,label])=>({value,label}))},
  {value:'display', label:'表示', icon:<Eye/>, items:toggles.map(([value,label])=>({value,label}))},
];
export default function DisplaySettings() {
  const prefs = useDisplayPreferences();
  const [resetOpen, setResetOpen] = useState(false);
  return <section className="display-settings">
    <header><h1>表示・再生設定</h1><p>このデバイスの表示を、自分の使いやすい形に変更できます。</p></header>
    <GlassSearch label="表示設定を検索" placeholder="表示設定を検索" layers={layers} empty="該当する設定はありません"
      onAction={item=>{const row=document.getElementById('pref-'+item.value);row?.scrollIntoView({block:'center'});row?.querySelector<HTMLElement>('button,input,[tabindex="0"]')?.focus({preventScroll:true});}}/>
    <ThemeSettings/>
    {sizes.map(([key,label])=><div id={'pref-'+key} key={key} className="settings-row"><GlassSelect label={label} options={options} value={prefs[key]} onValueChange={value=>{if(value)updateDisplayPreferences({[key]:value});}}/></div>)}
    {toggles.map(([key,label])=><div id={'pref-'+key} key={key} className="settings-row"><Switch label={label} labelSide="left" checked={prefs[key]} onChange={value=>updateDisplayPreferences({[key]:value})}/></div>)}
    <GlassDialog open={resetOpen} onOpenChange={setResetOpen}>
      <GlassDialogTrigger>表示設定を標準に戻す</GlassDialogTrigger>
      <GlassDialogContent><GlassDialogTitle>表示設定を標準に戻しますか？</GlassDialogTitle>
        <GlassSlideToConfirm successLabel="完了" onConfirm={()=>{updateDisplayPreferences(displayDefaults);setResetOpen(false);toast.success('表示設定を標準に戻しました');}}>スライドして元に戻す</GlassSlideToConfirm>
        <GlassDialogClose>キャンセル</GlassDialogClose>
      </GlassDialogContent>
    </GlassDialog>
    <GlassToaster/>
  </section>;
}
