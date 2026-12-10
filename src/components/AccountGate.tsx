import { GlassControl } from './GlassControl';
import {apiFetch} from '../lib/apiTransport.mjs';
import { useCallback, useEffect, useRef, useState, createContext, useContext, type ReactNode, type FormEvent } from 'react';
import {flushSync} from 'react-dom';
import VisualModes from './VisualModes';
import TermsGate,{RegistrationTerms} from './TermsAgreement';
import '../terms.css';

type Item = { videoId: string; timestamp?: number; [key: string]: unknown };
type User = { mode?: string; monitoring?: boolean; id: string; username: string; admin?: boolean; termsAccepted?: boolean };
type Cache = { history: Item[]; version: number; dirty: boolean; syncAfter?: number };
const historySaveInterval = 60 * 60 * 1000;
type BanRecord = { userId?: string; username?: string; detectedAt: number };
export const AccountContext = createContext<{ username: string; isMaster?: boolean; logout: () => Promise<void> } | null>(null);
export const useSiteAccount = () => useContext(AccountContext);
const LEGACY_KEY = 'xerox_watch_history';
const SESSION_HINT_KEY = 'xerox_site_session_hint';
const BAN_LOCK_KEY = 'xerox_device_ban_v2';
const accountKey = (id: string) => `xerox_account_history_${id}`;
// These values are device-local; keep them separate when accounts share a browser.
const deviceKeys = ['xerox_youtube_linked', 'xerox_short_history', 'xerox_youtube_credentials', 'xerox_user_info', 'xerox_subscriptions', 'xerox_user_playlists', 'xerox_ai_interests', 'xerox_video_cache'];
function switchDeviceAccount(id: string) {
  const previous = localStorage.getItem('xerox_last_account_id');
  if (previous === id) return;
  for (const key of deviceKeys) {
    const old = localStorage.getItem(key);
    if (old !== null) localStorage.setItem(`xerox_device_${previous || 'legacy'}_${key}`, old);
    const next = localStorage.getItem(`xerox_device_${id}_${key}`);
    if (next === null) localStorage.removeItem(key); else localStorage.setItem(key, next);
  }
}

const read = <T,>(key: string, fallback: T): T => { try { return JSON.parse(localStorage.getItem(key) || '') as T; } catch { return fallback; } };
// A ban must stop existing media immediately, not merely prevent the next API request.
// In particular, an iframe can keep playing audio after its containing page is hidden.
function stopAllPlaybackNow(){
  try{
    const iosVideo=document.querySelector('video') as (HTMLVideoElement & {webkitExitFullscreen?:()=>void;webkitSetPresentationMode?:(mode:'inline')=>void})|null;
    try{iosVideo?.webkitExitFullscreen?.();iosVideo?.webkitSetPresentationMode?.('inline');}catch{}
    for(const media of document.querySelectorAll<HTMLMediaElement>('video,audio')){
      try{
        media.pause();
        media.muted=true;
        if('srcObject' in media)media.srcObject=null;
        media.removeAttribute('src');
        media.querySelectorAll('source').forEach(source=>source.removeAttribute('src'));
        media.load();
      }catch{}
    }
    for(const frame of document.querySelectorAll<HTMLIFrameElement>('iframe')){
      try{frame.src='about:blank';}catch{}
    }
    if(document.pictureInPictureElement)void document.exitPictureInPicture().catch(()=>{});
    if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{});
  }catch{}
}

const historyItemKey = (item: Item) => (item.type || 'video') + ':' + item.videoId;
const merge = (...lists: Item[][]): Item[] => {
  const seen = new Map<string, Item>();
  lists.flat().forEach(item => {
    if (!item || typeof item.videoId !== 'string') return;
    const previous = seen.get(historyItemKey(item));
    if (!previous || Number(item.timestamp || 0) > Number(previous.timestamp || 0)) seen.set(historyItemKey(item), item);
  });
  const sorted = [...seen.values()].sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
  return [...sorted.filter(item => item.type !== 'short').slice(0, 50), ...sorted.filter(item => item.type === 'short').slice(0, 50)];
};
function registrationDevice(): string | null {
  try {
    const key = 'xerox_registration_device_v1';
    const saved = localStorage.getItem(key);
    if (saved && /^[a-f0-9]{32}$/.test(saved)) return saved;
    const value = crypto.randomUUID().replace(/-/g,'');
    localStorage.setItem(key,value);
    return localStorage.getItem(key);
  } catch { return null; }
}

async function api(path: string, method = 'GET', body?: unknown) {
  const response = await apiFetch(`/api/account${path}`, { method, credentials: 'same-origin', cache: 'no-store', ...(path.startsWith('/session') ? { signal: AbortSignal.timeout(7000) } : {}), ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error=Object.assign(new Error(data.error || '通信に失敗しました。'), { status: response.status, code:data.code });
    throw error;
  }
  return data;
}

export default function AccountGate({ children }: { children: ReactNode }) {
  const [timeoutUntil,setTimeoutUntil]=useState(0);
  useEffect(()=>{const listener=(event:Event)=>setTimeoutUntil(Number((event as CustomEvent).detail?.suspendedUntil)||Date.now()+600000);window.addEventListener('xerox-account-timeout',listener);const timer=setInterval(()=>setTimeoutUntil(value=>value&&value<=Date.now()?0:value),1000);return()=>{window.removeEventListener('xerox-account-timeout',listener);clearInterval(timer);};},[]);
  const [initialBan] = useState<BanRecord | null>(()=>read<BanRecord|null>(BAN_LOCK_KEY,null));
  const [cachedUser] = useState<User | null>(() => { const handoff=(window as any).__XEROX_ACCOUNT_HANDOFF__;if(handoff&&Date.now()-handoff.savedAt<30000&&handoff.user?.id&&handoff.user?.username)return handoff.user;const hint = read<User | null>(SESSION_HINT_KEY, null); return hint && typeof hint.id === 'string' && typeof hint.username === 'string' && localStorage.getItem('xerox_last_account_id') === hint.id ? hint : null; });
  const [user, setUser] = useState<User | null>(cachedUser);
  const [phase, setPhase] = useState<'checking' | 'login' | 'loading' | 'ready' | 'error' | 'banned'>(initialBan?'checking':cachedUser ? 'ready' : 'login');
  const [banRecord,setBanRecord]=useState<BanRecord|null>(initialBan);
  const banRef=useRef(banRecord);banRef.current=banRecord;
  const [register,setRegister]=useState(false);
  const [agreedVersion,setAgreedVersion]=useState('');
  const [confirm,setConfirm]=useState('');
  const canRegister=!banRecord&&!cachedUser&&!localStorage.getItem('xerox_last_account_id');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [migrate, setMigrate] = useState(false);
  const [message, setMessage] = useState('');
  const cache = useRef<Cache>(cachedUser ? read<Cache>(accountKey(cachedUser.id), { history: [], version: 0, dirty: false }) : { history: [], version: 0, dirty: false });
  const active = useRef<User | null>(cachedUser);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sending = useRef(false);
  const serverAuthenticated=useRef(Boolean(cachedUser&&!initialBan));
  const authEpoch = useRef(0);
  const sync = useRef<() => Promise<void>>(async () => {});
  useEffect(()=>{const prepare=async()=>{const current=active.current;if(current)(window as any).__XEROX_ACCOUNT_HANDOFF__={user:current,savedAt:Date.now()};return true;};(window as any).__XEROX_GAS_BEFORE_UPDATE__=prepare;return()=>{if((window as any).__XEROX_GAS_BEFORE_UPDATE__===prepare)delete (window as any).__XEROX_GAS_BEFORE_UPDATE__;};},[]);
  const lockBanned=useCallback(()=>{
    // Stop sound and blank embedded players synchronously, before React replaces the UI.
    stopAllPlaybackNow();
    authEpoch.current++; // Ignore any in-flight session/history response that predates this BAN.
    const current=active.current||cachedUser;
    const record={...(current?.id?{userId:current.id}:{}),...(current?.username?{username:current.username}:{}),detectedAt:Date.now()};
    banRef.current=record;
    try{localStorage.setItem(BAN_LOCK_KEY,JSON.stringify(record));}catch{}
    serverAuthenticated.current=false;
    flushSync(()=>{setBanRecord(record);setPhase('banned');});
  },[cachedUser]);

  useEffect(()=>{
    const banned=()=>lockBanned();
    const storage=(event:StorageEvent)=>{
      if(event.key!==BAN_LOCK_KEY||!event.newValue)return;
      try{
        const record=JSON.parse(event.newValue) as BanRecord;
        if(record.userId&&record.userId===active.current?.id&&banRef.current?.userId!==record.userId)lockBanned();
      }catch{}
    };
    window.addEventListener('xerox-account-banned',banned);
    window.addEventListener('storage',storage);
    return()=>{window.removeEventListener('xerox-account-banned',banned);window.removeEventListener('storage',storage);};
  },[lockBanned]);

  const persist = (u: User) => localStorage.setItem(accountKey(u.id), JSON.stringify({...cache.current, savedAt: new Date().toISOString()}));
  const scheduleHistorySave = () => {
    clearTimeout(timer.current);
    const u = active.current;
    if (!u || !serverAuthenticated.current || !cache.current.dirty) return;
    if (!Number.isFinite(cache.current.syncAfter)) {
      cache.current.syncAfter = Date.now() + historySaveInterval;
      persist(u);
    }
    timer.current = setTimeout(() => void sync.current(), Math.max(0, cache.current.syncAfter! - Date.now()));
  };
  const initialize = useCallback(async (u: User, importLegacy = false, background = false) => {
    if (!background) setPhase('loading'); setMessage('');
    const epoch = authEpoch.current;
    try {
      const remote = await api('/history');
      u = { ...u, termsAccepted: true, mode:remote.mode, monitoring:remote.monitoring };
      if (epoch !== authEpoch.current) return;
      const saved = active.current?.id === u.id ? cache.current : read<Cache | null>(accountKey(u.id), null);
      let history: Item[] = Array.isArray(remote.history) ? remote.history : [];
      let dirty = false;
      if (saved?.dirty) { history = saved.version === remote.version ? saved.history : merge(saved.history, history); dirty = true; }
      const legacy = read<Item[]>(LEGACY_KEY, []);
      if (!localStorage.getItem('xerox_last_account_id') && !localStorage.getItem('xerox_legacy_history_backup')) {
        localStorage.setItem('xerox_legacy_history_backup', JSON.stringify(legacy));
      }
      if (importLegacy) {
        history = merge(history, Array.isArray(legacy) ? legacy : []); dirty = true;
      }
      switchDeviceAccount(u.id);
      cache.current = { history, version: remote.version, dirty, syncAfter: saved?.syncAfter };
      localStorage.setItem(LEGACY_KEY, JSON.stringify(history.filter(item => item.type !== 'short')));
      localStorage.setItem('xerox_short_history', JSON.stringify(history.filter(item => item.type === 'short')));
      localStorage.setItem('xerox_last_account_id', u.id);
      localStorage.setItem(SESSION_HINT_KEY, JSON.stringify(u));
      active.current = u; persist(u); setUser(u); setPhase('ready');
      if (background) window.dispatchEvent(new CustomEvent('xerox-history-remote', { detail: history }));
      scheduleHistorySave();
    } catch (err: any) {
      if(epoch!==authEpoch.current)return; // BAN or logout occurred while loading.
      if(err.code==='TERMS_REQUIRED'){if(active.current?.id!==u.id)cache.current=read<Cache>(accountKey(u.id),{history:[],version:0,dirty:false});const pending={...u,termsAccepted:false};active.current=pending;localStorage.setItem(SESSION_HINT_KEY,JSON.stringify(pending));setUser(pending);setPhase('ready');return;}
      if (err.status === 401) {
        authEpoch.current++;
        serverAuthenticated.current=false;
        active.current=null;
        localStorage.removeItem(SESSION_HINT_KEY);
        stopAllPlaybackNow();
        setUser(null);
        setMessage('ログインの有効期限が切れました。もう一度ログインしてください。');
        setPhase('login');
      } else if (background) { setMessage('クラウドの履歴を確認できません。端末内の履歴を表示しています。'); }
      else { setUser(u); setMessage(err instanceof Error ? err.message : '履歴を読み込めませんでした。'); setPhase('error'); }
    }
  }, []);

  sync.current = async () => {
    const u = active.current;
    if (!u || !serverAuthenticated.current || sending.current || !cache.current.dirty) return;
    sending.current = true;
    const epoch = authEpoch.current;
    const isCurrent = () => authEpoch.current === epoch && active.current?.id === u.id;
    const cooldownKey = accountKey(u.id) + '_next_save';
    const save = async () => {
      if (!isCurrent() || !serverAuthenticated.current || !cache.current.dirty) return;
      const stored = read<Cache | null>(accountKey(u.id), null);
      if (stored && Array.isArray(stored.history)) {
        const changed = JSON.stringify(cache.current.history) !== JSON.stringify(stored.history);
        cache.current = stored;
        if (changed) window.dispatchEvent(new CustomEvent('xerox-history-remote', { detail: stored.history }));
        if (!stored.dirty) return;
      }
      const sharedDeadline = read<number>(cooldownKey, 0);
      const deadline = Math.max(cache.current.syncAfter ?? 0, Number.isFinite(sharedDeadline) ? sharedDeadline : 0);
      if (deadline > Date.now()) {
        cache.current.syncAfter = deadline;
        persist(u);
        return;
      }
      const snapshot = cache.current;
      // Reserve the next write before releasing this browser's account lock.
      cache.current = {...snapshot, syncAfter: Date.now() + historySaveInterval};
      localStorage.setItem(cooldownKey, JSON.stringify(cache.current.syncAfter));
      persist(u);
      try {
        const result = await api('/history', 'PUT', { history: snapshot.history, version: snapshot.version });
        if (!isCurrent()) return;
        const latest = read<Cache | null>(accountKey(u.id), null) || cache.current;
        const changed = JSON.stringify(latest.history) !== JSON.stringify(snapshot.history);
        cache.current = { ...latest, version: result.version, dirty: changed };
        if (changed) window.dispatchEvent(new CustomEvent('xerox-history-remote', { detail: latest.history }));
        persist(u); setMessage('');
      } catch (err: any) {
        if (!isCurrent()) return;
        if(err.status===401)serverAuthenticated.current=false;
        if (err.status === 409) {
          try {
            const remote = await api('/history');
            if (!isCurrent()) return;
            cache.current = { ...cache.current, history: merge(cache.current.history, remote.history), version: remote.version, dirty: true };
            localStorage.setItem(LEGACY_KEY, JSON.stringify(cache.current.history)); persist(u);
            window.dispatchEvent(new CustomEvent('xerox-history-remote', { detail: cache.current.history }));
            setMessage('他の端末の履歴と統合しました。更新すると表示に反映されます。');
          } catch { if (isCurrent()) setMessage('履歴は端末に保存されています。同期を再試行します。'); }
        } else setMessage('履歴は端末に保存されています。同期を再試行します。');
      }
    };
    try {
      if (navigator.locks) await navigator.locks.request(cooldownKey, save);
      else await save();
    } finally {
      sending.current = false;
      scheduleHistorySave();
    }
  };

  useEffect(() => {
    if(cachedUser)active.current=cachedUser;
    let cancelled=false,busy=false;
    const verify=async()=>{
      if(cancelled||busy)return;
      busy=true;const epoch=authEpoch.current;
      try{
        const device=registrationDevice();
        const {user:existing}=await api('/session'+(device?'?device='+device:''));
        if(cancelled||authEpoch.current!==epoch)return;
        if(!existing?.id)throw new Error('Invalid session response');
        if(banRef.current){localStorage.removeItem(BAN_LOCK_KEY);banRef.current=null;setBanRecord(null);}
        const wasAuthenticated=serverAuthenticated.current;
        serverAuthenticated.current=true;
        await initialize(existing,false,wasAuthenticated&&active.current?.id===existing.id);
      }catch(err:any){
        if(cancelled||authEpoch.current!==epoch)return;
        if(err.code==='ACCOUNT_BANNED'){lockBanned();return;}
        if(err.status===401||err.status===423){
          serverAuthenticated.current=false;
          stopAllPlaybackNow();
          setPhase('login');
          setMessage(err.status===423?'このアカウントの通信は停止されています。':banRef.current?'解除状況の確認には、同じアカウントで本人確認してください。':'ログインが必要です。アカウントにログインしてください。');
          return;
        }
        // A temporary network failure must not log out a previously verified session.
        if(serverAuthenticated.current){
          setMessage('通信が不安定です。ログイン情報を保持したまま再確認します。');
        }else{
          setMessage('サーバーのログイン状態を確認できません。通信環境を確認してください。');
          setPhase('error');
        }
      }finally{busy=false;}
    };
    const recheck=()=>void verify();
    if(initialBan)void verify();
    else if(cachedUser)void initialize(cachedUser,false,true);
    const sessionChanged=(event:StorageEvent)=>{
      if(event.key===SESSION_HINT_KEY&&event.oldValue!==event.newValue){
        try {
          const previous=event.oldValue?JSON.parse(event.oldValue):null;
          const next=event.newValue?JSON.parse(event.newValue):null;
          if(previous?.id!==next?.id)window.location.reload();
        } catch { window.location.reload(); }
      }
    };
    window.addEventListener('storage',sessionChanged);
    window.addEventListener('xerox-ban-check',recheck);
    return ()=>{cancelled=true;window.removeEventListener('storage',sessionChanged);window.removeEventListener('xerox-ban-check',recheck);if(timer.current)clearTimeout(timer.current);};
  },[initialize,cachedUser,initialBan,lockBanned]);

  useEffect(()=>{
    const update=(event:Event)=>{
      const detail=(event as CustomEvent).detail;
      if(!serverAuthenticated.current||!active.current||detail?.id!==active.current.id)return;
      if(active.current.mode===detail.mode)return;
      active.current={...active.current,mode:detail.mode};
      setUser(previous=>previous?.id===detail.id?{...previous,mode:detail.mode}:previous);
    };
    window.addEventListener('xerox-account-mode',update);
    return()=>window.removeEventListener('xerox-account-mode',update);
  },[]);
  useEffect(() => {
    const changed = (event: Event) => {
      const u = active.current;
      if (!u) return;
      const history = (event as CustomEvent<Item[]>).detail;
      if (!Array.isArray(history)) return;
      if (JSON.stringify(history) === JSON.stringify(cache.current.history)) return;
      const stored = read<Cache | null>(accountKey(u.id), null) || cache.current;
      const previous = new Map(cache.current.history.map(item => [historyItemKey(item), item]));
      const remaining = new Set(history.map(historyItemKey));
      const updated = history.filter(item => JSON.stringify(item) !== JSON.stringify(previous.get(historyItemKey(item))));
      const changes = new Set(updated.map(historyItemKey));
      const kept = stored.history.filter(item => {
        const key = historyItemKey(item);
        return !changes.has(key) && (!previous.has(key) || remaining.has(key));
      });
      const reconciled = merge(kept, updated);
      cache.current = { ...stored, history: reconciled, dirty: true };
      persist(u);
      if (JSON.stringify(reconciled) !== JSON.stringify(history)) {
        window.dispatchEvent(new CustomEvent('xerox-history-remote', { detail: reconciled }));
      }
      scheduleHistorySave();
    };
    window.addEventListener('xerox-history-change', changed);
    return () => { clearTimeout(timer.current); window.removeEventListener('xerox-history-change', changed); };
  }, []);

  if(timeoutUntil>Date.now()&&phase!=='banned')return <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center p-5"><section role="alert" className="max-w-md rounded-3xl border border-amber-700 bg-gray-900 p-8 text-center"><h1 className="text-2xl font-bold">警告：一時的に利用を停止しています</h1><p className="mt-4 text-sm">過剰なリクエストを検出しました。{new Date(timeoutUntil).toLocaleTimeString('ja-JP')}までお待ちください。解除後に再発するとBANされます。</p></section></main>;
  async function submit(e: FormEvent) {
    e.preventDefault(); setMessage('');
    if(register&&(!canRegister||!agreedVersion))return;
    if(register&&password!==confirm){setMessage('パスワードが一致しません。');return;}
    const device=registrationDevice();
    if(register&&!device){setMessage('このブラウザのサイトデータを保存できません。');return;}
    try {
      authEpoch.current++;
      setPhase('loading');
      sessionStorage.removeItem('xerox_guest');
      const result = await api(register?'/register':'/login', 'POST', {username,password,device,...(register?{termsAccepted:true,termsVersion:agreedVersion}:{})});
      // Successful authentication is authoritative after a BAN is lifted. Clear the persistent device lock.
      localStorage.removeItem(BAN_LOCK_KEY);banRef.current=null;setBanRecord(null);
      serverAuthenticated.current=true;setPassword(''); await initialize(result.user, migrate);
    } catch (err:any) { if(err?.code==='ACCOUNT_BANNED'){lockBanned();return;}setMessage(err instanceof Error ? err.message : 'ログインに失敗しました。'); setPhase('login'); }
  }
  async function logout() {
    try { authEpoch.current++; await api('/logout', 'POST', {});serverAuthenticated.current=false; active.current = null; localStorage.removeItem(SESSION_HINT_KEY); setUser(null); setPhase('login'); setMessage(''); }
    catch { setMessage('ログアウトできませんでした。'); }
  }
  if (phase === 'checking') return <main className="min-h-screen bg-gray-50 flex items-center justify-center p-5"><p role="status" className="text-sm text-gray-600">ログイン状態を確認しています…</p></main>;
  if (phase === 'ready' && user && serverAuthenticated.current) return <AccountContext.Provider value={{ username: user.username, ...(user.admin?{isMaster:true}:{}), logout }}><TermsGate key={user.id} alreadyAccepted={user.termsAccepted===true} onAccepted={()=>{if(active.current)void initialize(active.current,false,true);}} onLogout={()=>void logout()}><VisualModes initialMode={user.mode}/>{children}{message && <div role="status" className="fixed top-16 right-4 z-[200] bg-gray-900 text-white text-xs p-3 rounded-xl max-w-xs shadow-lg">{message}{!serverAuthenticated.current&&<button type="button" className="block mt-2 underline" onClick={()=>{setPassword('');setPhase('login');setMessage('端末内のデータを保持したまま再接続します。');}}>再ログインして同期を再開</button>}</div>}</TermsGate></AccountContext.Provider>;

  if(phase==='banned')return <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center p-5"><section className="w-full max-w-md rounded-3xl border border-red-900 bg-gray-900 p-8 text-center shadow-2xl" role="alert"><div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-red-950 text-3xl" aria-hidden="true">!</div><h1 className="mt-5 text-2xl font-bold">このアカウントはBANされています</h1><p className="mt-3 text-sm leading-6 text-gray-300">この端末では、新しいアカウントの作成、ログアウト、アカウント切り替えなどの操作はできません。</p>{banRecord?.username&&<p className="mt-4 text-xs text-gray-500">対象アカウント: @{banRecord.username}</p>}<p className="mt-5 text-xs text-gray-500">BAN解除後は下のボタンで状態を再確認できます。認証が期限切れの場合は再ログインが必要です。</p><button type="button" className="mt-4 w-full rounded-lg bg-white px-4 py-2 text-sm font-semibold text-gray-900" onClick={()=>window.dispatchEvent(new Event('xerox-ban-check'))}>BAN解除状況を確認</button></section></main>;

  return <main className="min-h-screen bg-gray-50 flex items-center justify-center p-5"><section className="w-full max-w-md bg-white rounded-3xl shadow-lg border border-gray-100 p-7 sm:p-9"><h1 className="text-2xl font-bold text-gray-900">XeroxYT-NTv7</h1><p className="text-sm text-gray-500 mt-2">アカウントにログインして、視聴履歴を端末とクラウドに保存します。</p>{phase === 'error' ? <><p className="mt-6 text-red-700" role="alert">{message}</p><GlassControl className="mt-4 rounded-xl bg-gray-900 text-white px-4 py-2" onClick={() => window.dispatchEvent(new Event('xerox-ban-check'))}>再試行</GlassControl></> : null}<form onSubmit={submit} className="mt-7 space-y-4"><h2 className="text-lg font-semibold">{register?'新規アカウント作成':'ログイン'}</h2><label className="block text-sm">ユーザー名<input autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} required minLength={3} maxLength={32} pattern="[A-Za-z0-9_]+" className="mt-1 w-full rounded-xl border border-gray-300 px-3 py-2.5" placeholder="英数字と _" /></label><label className="block text-sm">パスワード<input type="password" autoComplete={register?'new-password':'current-password'} value={password} onChange={e => setPassword(e.target.value)} required minLength={12} maxLength={128} className="mt-1 w-full rounded-xl border border-gray-300 px-3 py-2.5" placeholder="12文字以上" /></label>{register&&<><label className="block text-sm">パスワード（確認）<input className="mt-1 w-full rounded-xl border border-gray-300 px-3 py-2.5" type="password" autoComplete="new-password" required value={confirm} onChange={e=>setConfirm(e.target.value)}/></label><RegistrationTerms onChange={setAgreedVersion}/></>}{!localStorage.getItem('xerox_last_account_id') && <label className="flex items-start gap-2 text-sm text-gray-600"><input type="checkbox" checked={migrate} onChange={e => setMigrate(e.target.checked)} className="mt-1" />この端末にある以前の視聴履歴を取り込む</label>}{message && <p className="text-sm text-red-700" role="alert">{message}</p>}<GlassControl disabled={phase === 'loading'||(register&&!agreedVersion)} className="w-full bg-gray-900 disabled:opacity-60 text-white rounded-xl py-3 font-semibold">{phase === 'loading' ? '処理中…' : register?'アカウントを作成':'ログイン'}</GlassControl>{canRegister&&<GlassControl type="button" className="w-full text-sm text-blue-700 py-2" onClick={()=>{setRegister(!register);setConfirm('');setAgreedVersion('');setMessage('');}}>{register?'既存アカウントでログイン':'新規アカウント作成'}</GlassControl>}</form></section></main>;
}
