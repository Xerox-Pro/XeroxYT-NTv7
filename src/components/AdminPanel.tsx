import {apiFetch,getApiPreference,setApiPreference} from '../lib/apiTransport.mjs';
import {Fragment,useCallback,useEffect,useRef,useState} from 'react';
import {useSiteAccount} from './AccountGate';
import ReleaseStatus from './ReleaseStatus';
import AdminActionHistory,{modeLabels,type Entry} from './AdminActionHistory';
import SystemLogPanel from './SystemLogPanel';

const accountDate=new Intl.DateTimeFormat('ja-JP',{dateStyle:'short',timeStyle:'medium',timeZone:'Asia/Tokyo'});

type Account={id:string;username:string;created_at:number;banned:number;traffic_stopped:number;requests:number;videos:number;searches:number;last_seen?:number;visual_mode?:string;monitoring?:boolean;is_master?:boolean;viewing?:boolean;viewing_last_seen?:number;viewing_page?:string;viewing_title?:string};
async function request(path:string,method='GET',body?:unknown){
 const response=await apiFetch(path,{method,credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(25000),...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
 const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'操作に失敗しました。');return data;
}
export default function AdminPanel(){
 const [preferredApi,setPreferredApi]=useState(getApiPreference);
 const [clock,setClock]=useState(Date.now);
 const [sort,setSort]=useState('communication');
 const loadSeq=useRef(0);
 const [search,setSearch]=useState(''),[statusFilter,setStatusFilter]=useState('all'),[modeFilter,setModeFilter]=useState('all');
 const [view,setView]=useState<'users'|'logs'|'history'|'reports'|'releases'>('users');
 const [selectedUserId,setSelectedUserId]=useState('');
 const [logMode,setLogMode]=useState<'manual'|'live'>('manual');
 const [logUserId,setLogUserId]=useState('');
 const [auditRevision,setAuditRevision]=useState(0);
 const refreshAudit=()=>setAuditRevision(value=>value+1);
 const account=useSiteAccount(),[accountRows,setAccounts]=useState<Account[]>([]),[passwords,setPasswords]=useState<Record<string,string>>({}),[message,setMessage]=useState(''),[busy,setBusy]=useState(''),[source,setSource]=useState<{configured:boolean;user?:{name?:string}}|null>(null);
 const isOwner=account?.username?.toLowerCase()==='xerox0521';
 const load=useCallback(async(silent=false):Promise<Account[]>=>{
   if(!account?.isMaster)return [];
   const seq=++loadSeq.current;
   let rows:Account[];
   try{
     const list=await request('/api/account/admin/accounts');
     if(!Array.isArray(list.accounts))throw new Error('ユーザー一覧の形式が不正です。');
     rows=list.accounts;
     if(seq===loadSeq.current){setClock(Date.now());setAccounts(rows);if(!silent)setMessage('');}
   }catch(error){
     if(!silent&&seq===loadSeq.current)setMessage(error instanceof Error?error.message:'管理情報を取得できません。');
     throw error;
   }
   if(!silent&&account.username.toLowerCase()==='xerox0521'){
     try{const next=await request('/api/user/admin/recommendation-source');if(seq===loadSeq.current)setSource(next);}
     catch{if(seq===loadSeq.current)setSource(null);}
   }
   return rows;
 },[account?.isMaster,account?.username]);
 useEffect(()=>{void load().catch(()=>{});},[load]);

 useEffect(()=>{
  const next=accountRows.reduce((earliest,row)=>{
   const expiry=(row.viewing_last_seen??0)+90000;
   return expiry>clock?Math.min(earliest,expiry):earliest;
  },Infinity);
  if(!Number.isFinite(next))return;
  const timer=setTimeout(()=>setClock(Date.now()),Math.max(1,next-Date.now()));
  return()=>clearTimeout(timer);
 },[accountRows,clock]);

 const accounts=accountRows.map(row=>row.viewing_last_seen&&row.viewing_last_seen+90000<=clock?{...row,viewing:false,viewing_page:'',viewing_title:''}:row).sort((a,b)=>sort==='viewing'?Number(!!b.viewing)-Number(!!a.viewing)||(b.last_seen||0)-(a.last_seen||0):sort==='communication'?(b.last_seen||0)-(a.last_seen||0)||b.created_at-a.created_at:sort==='oldest'?a.created_at-b.created_at:b.created_at-a.created_at);
 const searchText=search.trim().toLowerCase();
 const filteredAccounts=accounts.filter(item=>(!searchText||item.username.toLowerCase().includes(searchText))&&(statusFilter==='all'||(statusFilter==='banned'&&!!item.banned)||(statusFilter==='traffic'&&!!item.traffic_stopped)||(statusFilter==='active'&&!item.banned&&!item.traffic_stopped)||(statusFilter==='master'&&!!item.is_master)||(statusFilter==='viewing'&&!!item.viewing)||(statusFilter==='offline'&&!item.viewing))&&(modeFilter==='all'||(item.visual_mode||'off')===modeFilter));
 const item=filteredAccounts.find(item=>item.id===selectedUserId);
 if(!account?.isMaster)return null;
 const openUserLogs=(id:string)=>{
   setLogUserId(id);
   setLogMode('live');
   setView('logs');
 };
 const action=async(item:Account,body:Record<string,unknown>)=>{
   if(busy)return;
   const key=item.id+String(body.action);setBusy(key);setMessage('');
   ++loadSeq.current; // Discard a stale presence refresh that started before the change.
   let saved=false;
   try{
     const result=await request('/api/account/admin/accounts/'+item.id,'POST',body);
     if(result.ok!==true)throw new Error('APIが保存完了を確認できませんでした。');
     saved=true;
     refreshAudit();
     setPasswords(value=>({...value,[item.id]:''}));
     if(body.action==='visualMode')window.dispatchEvent(new Event('xerox-visual-mode-updated'));
     const rows=await load(true);
     const current=rows.find(row=>row.id===item.id);
     const expected=body.action==='ban'?current?.banned===Number(body.enabled===true)
       :body.action==='traffic'?current?.traffic_stopped===Number(body.enabled===true)
       :body.action==='visualMode'?current?.visual_mode===body.mode
       :body.action==='monitoring'?current?.monitoring===body.enabled
       :body.action==='master'?current?.is_master===body.enabled
       :body.action==='delete'?!current:true;
     setMessage(result.auditRecorded===false?'設定を保存しましたが、操作履歴を記録できませんでした。':expected?'更新しました。':'保存処理は成功しましたが、一覧への反映を確認できません。更新ボタンで再確認してください。');
   }catch(error){
     const reason=error instanceof Error?error.message:'不明なエラー';
     setMessage(saved?'変更は保存されましたが、一覧の再取得に失敗しました。更新ボタンで確認してください。('+reason+')':'設定を変更できませんでした。'+reason);
   }finally{setBusy('');}
 };
 const sourceAction=async(action:'useCurrent'|'remove')=>{
   if(busy)return;
   setBusy('source');setMessage('');
   try{
     const next=await request('/api/user/admin/recommendation-source','POST',{action});
     setSource(next);refreshAudit();
     setMessage(next.auditRecorded===false?'設定を保存しましたが、操作履歴を記録できませんでした。':'推薦用アカウントの設定を更新しました。');
   }catch(error){setMessage(error instanceof Error?error.message:'推薦用アカウントを更新できませんでした。');}
   finally{setBusy('');}
 };
 const canApply=(entry:Entry,value:Entry['before'])=>{
   if(value===null)return false;
   if(entry.action==='systemMonitor')return typeof value==='boolean';
   if(entry.action==='recommendationSource')return isOwner&&value===false;
   const target=accountRows.find(row=>row.id===entry.target_id);
   if(!target)return false;
   if(entry.action==='monitoring')return typeof value==='boolean';
   if(target.username.toLowerCase()==='xerox0521')return false;
   if(entry.action==='visualMode')return typeof value==='string';
   if(entry.action==='master')return target.username!==account.username&&(isOwner||value===false);
   return ['ban','traffic'].includes(entry.action)&&(!target.is_master||value===false);
 };
 const applyHistory=async(entry:Entry,value:Entry['before'])=>{
   if(busy||!canApply(entry,value))return;
   if(entry.action==='recommendationSource'){await sourceAction('remove');return;}
   if(entry.action==='systemMonitor'){
     setBusy('systemMonitor');setMessage('');
     try{
       const next=await request('/api/account/admin/system-monitor','POST',{enabled:value});
       window.dispatchEvent(new Event('xerox-system-monitor-updated'));refreshAudit();
       setMessage(next.auditRecorded===false?'設定を保存しましたが、操作履歴を記録できませんでした。':'通信モニター設定を更新しました。');
     }catch(error){setMessage(error instanceof Error?error.message:'通信モニター設定を変更できませんでした。');}
     finally{setBusy('');}
     return;
   }
   const target=accountRows.find(row=>row.id===entry.target_id);
   if(target)await action(target,{action:entry.action,...(entry.action==='visualMode'?{mode:value}:{enabled:value})});
 };
 return <section className="my-section rounded-2xl border border-gray-200 p-5" aria-label="システム管理">
  <div className="my-section-heading"><h2>システム管理</h2>{view==='users'&&<button disabled={!!busy} onClick={()=>void load().catch(()=>{})}>更新</button>}</div>
  <label className="my-3 flex flex-wrap items-center gap-2 text-sm">
   接続先
   <select className="rounded-lg border px-2 py-1" value={preferredApi} disabled={!!busy}
    onChange={event=>{
     setApiPreference(event.target.value);setPreferredApi(getApiPreference());
     void load().catch(()=>{});refreshAudit();
    }}>
    <option value="auto">自動</option><option value="2">予備APIを優先</option>
   </select>
  </label>
  <nav className="my-4 flex flex-wrap gap-2" aria-label="管理画面の表示">
   {([['users','ユーザー管理'],['logs','通信ログ'],['history','操作履歴'],['reports','要望・バグ報告'],['releases','連携状況']] as const).map(([value,label])=>
    <button key={value} type="button" aria-pressed={view===value} onClick={()=>{setView(value);if(value==='logs'&&view!=='logs')setLogMode('manual');}}
     className="rounded-lg border px-3 py-2 text-sm aria-pressed:border-indigo-400 aria-pressed:bg-indigo-100">{label}</button>)}
  </nav>
  {message&&<p role="status" className="my-3 text-sm">{message}</p>}
  {view==='users'&&<>
  <div className="my-4 flex flex-wrap items-end gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm" role="search" aria-label="管理対象アカウントの絞り込み">
   <label className="flex min-w-[170px] flex-1 flex-col gap-1">ユーザー名検索<input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="ユーザー名の一部を入力" className="w-full rounded-lg border bg-white p-2"/></label>
   <label className="flex flex-col gap-1">アカウント状態<select value={statusFilter} onChange={event=>setStatusFilter(event.target.value)} className="rounded-lg border bg-white p-2"><option value="all">すべて</option><option value="banned">BAN中</option><option value="traffic">通信停止中</option><option value="active">有効</option><option value="master">マスター</option><option value="viewing">閲覧中</option><option value="offline">オフライン</option></select></label>
   <label className="flex flex-col gap-1">画面モード<select value={modeFilter} onChange={event=>setModeFilter(event.target.value)} className="rounded-lg border bg-white p-2"><option value="all">すべて</option><option value="off">通常</option><option value="chaos">カオス</option><option value="chaos2">カオス2</option><option value="jelly">ゼリー</option><option value="spin">スピン</option><option value="quake">地震</option><option value="zero">無重力</option><option value="mirror">ミラー</option><option value="burning">バーニング</option><option value="cleaning">クリーニング</option></select></label>
   <label className="flex flex-col gap-1">表示順<select value={sort} onChange={event=>setSort(event.target.value)} className="rounded-lg border bg-white p-2"><option value="viewing">閲覧中を先に表示</option><option value="communication">最終通信が新しい順</option><option value="registered">登録が新しい順</option><option value="oldest">登録が古い順</option></select></label>
   <button type="button" className="rounded-lg border bg-white px-3 py-2 disabled:opacity-40" disabled={!search&&statusFilter==='all'&&modeFilter==='all'} onClick={()=>{setSearch('');setStatusFilter('all');setModeFilter('all');}}>絞り込み解除</button>
  </div>
  <p className="text-xs text-gray-500" role="status">{filteredAccounts.length} / {accountRows.length} アカウント表示</p>
  <label className="my-3 flex max-w-md flex-col gap-1 text-sm">管理対象ユーザー
   <select value={item?.id||''} onChange={event=>setSelectedUserId(event.target.value)}
    disabled={!filteredAccounts.length} className="rounded-lg border bg-white p-2">
    <option value="">ユーザーを選択</option>
    {filteredAccounts.map(item=><option key={item.id} value={item.id}>@{item.username}</option>)}
   </select>
  </label>
  {!!filteredAccounts.length&&<div className="mb-4 max-h-[65vh] overflow-auto rounded-xl border">
   <table className="w-full min-w-[38rem] text-left text-xs" aria-label="アカウント一覧">
    <thead className="sticky top-0 bg-gray-100 text-gray-800">
     <tr>
      <th scope="col" className="px-3 py-2">ユーザー</th>
      <th scope="col" className="px-3 py-2" aria-sort={sort==='registered'?'descending':sort==='oldest'?'ascending':'none'}>
       <button type="button" onClick={()=>setSort(sort==='registered'?'oldest':'registered')}>
        登録日時 {sort==='registered'?'↓':sort==='oldest'?'↑':''}
       </button>
      </th>
      <th scope="col" className="px-3 py-2" aria-sort={sort==='communication'?'descending':'none'}>
       <button type="button" onClick={()=>setSort('communication')}>最終通信 {sort==='communication'?'↓':''}</button>
      </th>
      <th scope="col" className="px-3 py-2">状態</th>
      <th scope="col" className="px-3 py-2">操作</th>
     </tr>
    </thead>
    <tbody>
     {filteredAccounts.map(item=>{
      const selected=item.id===selectedUserId;
      return <Fragment key={item.id}>
       <tr className={selected?'border-t bg-indigo-50 text-gray-900':'border-t'}>
        <th scope="row" className="px-3 py-2 font-semibold">
         @{item.username}
         {item.is_master&&<small className="ml-1 rounded bg-purple-100 px-1 text-purple-800">マスター</small>}
        </th>
        <td className="whitespace-nowrap px-3 py-2">{accountDate.format(item.created_at)}</td>
        <td className="whitespace-nowrap px-3 py-2">{item.last_seen?accountDate.format(item.last_seen):'記録なし'}</td>
        <td className="whitespace-nowrap px-3 py-2">
         {item.banned?'BAN中':item.traffic_stopped?'通信停止中':'有効'}
         {item.viewing&&<span className="ml-2 text-green-700">閲覧中</span>}
        </td>
        <td className="whitespace-nowrap px-3 py-2">
         <button type="button" aria-expanded={selected} aria-label={item.username+' の操作を'+(selected?'閉じる':'開く')}
          className="rounded-md border px-2 py-1" onClick={()=>setSelectedUserId(selected?'':item.id)}>{selected?'閉じる':'操作'}</button>
         <button type="button" aria-label={item.username+' のリアルタイムログ'}
          className="ml-2 rounded-md border px-2 py-1" onClick={()=>openUserLogs(item.id)}>ログ</button>
        </td>
       </tr>
       {selected&&<tr className="border-t"><td colSpan={5} className="p-3">
        <div className="text-sm">
         {item.username.toLowerCase()==='xerox0521'&&<small className="rounded bg-amber-100 px-2 py-0.5 text-amber-900">保護対象</small>}
         <p className="text-xs">通信 {item.requests||0}・動画 {item.videos||0}・検索 {item.searches||0}</p>
         {item.viewing&&<p className="mt-1 break-words text-xs">{item.viewing_page||'ページ情報を取得中'}{item.viewing_title&&' ／ '+item.viewing_title}</p>}
   <div className="mt-4 flex flex-wrap gap-2"><button type="button" role="switch" aria-checked={!!item.monitoring} disabled={!!busy} className="rounded-lg border px-3 py-2 aria-checked:bg-amber-200 aria-checked:text-black" onClick={()=>void action(item,{action:'monitoring',enabled:!item.monitoring})}>1分監視 {item.monitoring?'オン':'オフ'}</button><select aria-label="画面モード" value={item.visual_mode||'off'} disabled={!!busy||item.username.toLowerCase()==='xerox0521'}
      className="rounded-lg border px-2 py-2" onChange={event=>void action(item,{action:'visualMode',mode:event.target.value})}>
      {Object.entries(modeLabels).map(([mode,label])=><option key={mode} value={mode}>{label}</option>)}
     </select><button type="button" className="rounded-lg bg-indigo-100 px-3 py-2" onClick={()=>window.dispatchEvent(new CustomEvent('xerox-open-dm',{detail:{target:item.username}}))}>会話</button></div>
   <div className="mt-3"><div className="flex flex-wrap gap-2"><button title={!item.is_master&&account?.username?.toLowerCase()!=='xerox0521'?'マスター付与はXerox0521のみ実行できます':undefined} disabled={!!busy||item.username===account?.username||item.username.toLowerCase()==='xerox0521'||(!item.is_master&&account?.username?.toLowerCase()!=='xerox0521')} className="rounded-lg bg-purple-100 px-3 py-1.5 disabled:cursor-not-allowed disabled:opacity-40" onClick={()=>{if(confirm(`${item.username} のマスター権限を${item.is_master?'取り消し':'付与'}しますか？`))void action(item,{action:'master',enabled:!item.is_master});}}>{item.is_master?'マスター解除':'マスター付与'}</button><button disabled={!!busy||item.username.toLowerCase()==='xerox0521'||(!!item.is_master&&!item.traffic_stopped)} className="rounded-lg bg-amber-100 px-3 py-1.5" onClick={()=>void action(item,{action:'traffic',enabled:!item.traffic_stopped})}>{item.traffic_stopped?'通信再開':'通信停止'}</button><button disabled={!!busy||item.username.toLowerCase()==='xerox0521'||(!!item.is_master&&!item.banned)} className="rounded-lg bg-red-100 px-3 py-1.5" onClick={()=>void action(item,{action:'ban',enabled:!item.banned})}>{item.banned?'BAN解除':'BAN'}</button><button disabled={!!busy||item.username.toLowerCase()==='xerox0521'||!!item.is_master} className="rounded-lg border border-red-300 px-3 py-1.5 text-red-700" onClick={()=>{if(confirm(`${item.username} を削除しますか？この操作は元に戻せません。`))void action(item,{action:'delete'});}}>削除</button></div></div>
   <details className="mt-3">
    <summary className="cursor-pointer">パスワード再設定</summary>
    <div className="mt-2 flex max-w-sm"><input aria-label="新しいパスワード" type="password" minLength={12} value={passwords[item.id]||''} onChange={event=>setPasswords(value=>({...value,[item.id]:event.target.value}))} placeholder="新しいパスワード（12文字以上）" className="w-full min-w-0 flex-1 rounded-lg border px-2 py-1.5"/><button disabled={(passwords[item.id]||'').length<12||!!busy||item.username.toLowerCase()==='xerox0521'||!!item.is_master} className="ml-2 rounded-lg bg-gray-200 px-3 py-1.5 disabled:opacity-40" onClick={()=>void action(item,{action:'resetPassword',password:passwords[item.id]})}>変更</button></div>
   </details>
        </div>
       </td></tr>}
      </Fragment>;
     })}
    </tbody>
   </table>
  </div>}
 {!filteredAccounts.length&&<p className="mt-3 text-sm text-gray-500">条件に一致するアカウントはありません。</p>}
  {isOwner&&<div className="rounded-xl bg-gray-50 p-4 text-sm"><h3 className="font-bold">推薦用Googleアカウント</h3><p className="mt-2 text-xs text-gray-600">一般アカウントには接続情報を公開せず、ホームとShortsの読み取りだけに使用します。高評価・登録・コメントなどの操作には使用されません。</p><p className="mt-2">{source?.configured?`${source.user?.name||'Googleアカウント'}を使用中`:'未設定'}</p><div className="mt-3 flex flex-wrap gap-2"><button disabled={busy==='source'} className="rounded-full bg-gray-900 px-4 py-2 text-xs text-white disabled:opacity-50" onClick={()=>void sourceAction('useCurrent')}>現在のGoogle連携を推薦用に設定</button>{source?.configured&&<button disabled={busy==='source'} className="rounded-full bg-gray-200 px-4 py-2 text-xs disabled:opacity-50" onClick={()=>void sourceAction('remove')}>解除</button>}</div></div>}
 </>}
 {view==='history'&&<AdminActionHistory revision={auditRevision} busy={!!busy} canApply={canApply} apply={(entry,value)=>void applyHistory(entry,value)}/>}
 {view==='logs'&&<SystemLogPanel key={preferredApi} identity={account.username} initialMode={logMode} onSettingChange={refreshAudit} accounts={accountRows} selectedUserId={logUserId} onUserChange={setLogUserId}/>}
 {view==='reports'&&<ReportInbox/>}
 {view==='releases'&&<ReleaseStatus/>}</section>;
}

type PublicIssue = {
  number: number;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  updated_at: string;
  pull_request?: unknown;
};

const issueList = 'https://github.com/Xerox-Pro/XeroxYT-NTv7/issues';

function ReportInbox() {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{items: PublicIssue[]; more: boolean}>();
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setResult(undefined);
    async function load() {
      const response = await fetch(
        'https://api.github.com/search/issues?q=repo%3AXerox-Pro%2FXeroxYT-NTv7+is%3Aissue&sort=updated&order=desc&per_page=20&page=' + page,
        {credentials: 'omit', referrerPolicy: 'no-referrer',
         signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])}
      );
      if (!response.ok) throw new Error(String(response.status));
      const {items: rows}: {items: PublicIssue[]} = await response.json();
      if (!controller.signal.aborted) setResult({
        items: rows.filter(row => !row.pull_request),
        more: !!response.headers.get('link')?.includes('rel="next"')
      });
    }
    load().catch(reason => {
      if (!controller.signal.aborted) setError(['403','429'].includes(reason.message)
        ? 'GitHubのアクセス制限中です。時間をおいて再試行してください。'
        : '投稿を取得できませんでした。GitHubでも確認できます。');
    });
    return () => controller.abort();
  }, [page, revision]);

  const loading = !result && !error;
  const button = 'rounded-lg border bg-white px-3 py-2 disabled:opacity-50';
  return <section className="grid min-w-0 gap-3 text-sm" aria-label="要望・バグ報告">
    <div className="flex flex-wrap items-center gap-3">
      <h3 className="font-bold">公開された要望・バグ報告</h3>
      <a className="text-blue-700 underline" href={issueList} target="_blank" rel="noopener noreferrer">GitHubで一覧を見る ↗</a>
      <button className={button} disabled={loading} onClick={() => setRevision(n => n + 1)}>更新</button>
    </div>
    <p role="status">{loading ? '読み込み中…' : error || (result?.items.length
      ? 'GitHub Issues ・ 更新日時順（日本時間）' : 'このページに投稿はありません。')}</p>
    {result?.items.map(issue => <details key={issue.number} className="min-w-0 rounded-xl border bg-white p-4">
      <summary className="cursor-pointer break-words">
        <span className={issue.state === 'open' ? 'text-green-700' : 'text-purple-700'}>
          {issue.state === 'open' ? 'オープン' : 'クローズ'}
        </span> <strong>#{issue.number} {issue.title}</strong>
        <span className="ml-2 text-xs text-gray-600">{accountDate.format(new Date(issue.updated_at))}</span>
      </summary>
      <p className="my-3 whitespace-pre-wrap [overflow-wrap:anywhere]">{issue.body || '本文なし'}</p>
      <a href={issueList + '/' + issue.number} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">コメントを確認・返信 ↗</a>
    </details>)}
    {(page > 1 || result?.more) && <div className="flex items-center gap-3">
      <button className={button} disabled={loading || page === 1} onClick={() => setPage(n => n - 1)}>前へ</button>
      {page} ページ
      <button className={button} disabled={!result?.more} onClick={() => setPage(n => n + 1)}>次へ</button>
    </div>}
  </section>;
}
