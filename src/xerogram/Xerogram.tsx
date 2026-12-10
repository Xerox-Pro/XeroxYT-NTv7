import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Bookmark, Camera, Clapperboard, Compass, Home, MessageCircle, Music2, RefreshCw, Settings, UserRound, Send, Image, ChevronLeft, ChevronRight, MapPin } from 'lucide-react';
import AppPicker, { AppIcon } from './AppPicker';
import { clearCache, forgetPage, mergePage, readCache, reconcileThread, request, restoreThreadDelta, writeCache, XerogramError } from './data';
import type { Account, Args, Asset, Message, Page, Person, Place, Post, TextRow, Thread } from './data';

const tabs = [
  ['feed', 'ホーム', Home], ['search', '検索', Compass], ['reels', 'リール', Clapperboard],
  ['inbox', 'DM', MessageCircle], ['stories', 'ストーリー', Camera], ['profile', 'マイページ', UserRound],
] as const;
type AccountInfo = {verified: boolean; business: boolean; hasEmail: boolean; hasPhone: boolean};
type Screen = { op: string; label: string; args?: Args };
const start: Screen = { op: 'feed', label: 'ホーム' };
const emptyPage: Page = { items: [], cursor: '' };
const cacheFreshnessMs = 60_000;

function describe(error: unknown) { return error instanceof Error ? error.message : '通信に失敗しました。'; }

function instagramMediaScreen(url: string): Screen | undefined {
  const post = url.match(/^https:\/\/(?:www\.|m\.)?instagram\.com\/(?:p|reels?|tv)\/([A-Za-z0-9_-]{1,24})\/?(?:[?#].*)?$/i);
  if (post) return { op: 'post_by_shortcode', label: 'Instagramの投稿', args: { code: post[1] } };
  const highlight = url.match(/^https:\/\/(?:www\.|m\.)?instagram\.com\/stories\/highlights\/([1-9][0-9]{0,29})\/?(?:[?#].*)?$/i);
  if (highlight) return { op: 'highlight', label: 'Instagramのハイライト', args: { id: highlight[1] } };
  const story = url.match(/^https:\/\/(?:www\.|m\.)?instagram\.com\/stories\/([A-Za-z0-9_.]{1,30})\/([0-9]{1,30})\/?(?:[?#].*)?$/i);
  if (story) return { op: 'story_by_id', label: 'Instagramのストーリー', args: { username: story[1], id: story[2] } };
  const place = url.match(/^https:\/\/(?:www\.|m\.)?instagram\.com\/explore\/locations\/([1-9][0-9]{0,29})(?:\/[^/?#]+)?\/?(?:[?#].*)?$/i);
  if (place) return { op: 'place', label: 'Instagramの場所', args: { id: place[1] } };
  const hashtag = url.match(/^https:\/\/(?:www\.|m\.)?instagram\.com\/explore\/tags\/([^/?#]+)\/?(?:[?#].*)?$/i);
  if (hashtag) {
    try {
      const value = decodeURIComponent(hashtag[1]);
      if (/^[\p{L}\p{M}\p{N}_]{1,99}$/u.test(value)) {
        return { op: 'search', label: '#' + value, args: { query: '#' + value } };
      }
    } catch { return undefined; }
  }
  const profile = url.match(/^https:\/\/(?:www\.|m\.)?instagram\.com\/([A-Za-z0-9_.]{1,30})\/?(?:[?#].*)?$/i);
  const username = profile?.[1];
  if (username && !/^(accounts|about|direct|explore|legal|p|reels?|stories|tv)$/i.test(username)) {
    return { op: 'profile', label: '@' + username, args: { username } };
  }
}

function Media({ asset, auto = false, label = 'メディア', onRefresh }: { asset: Asset; auto?: boolean; label?: string; onRefresh?: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [asset.image, asset.video]);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || entry.intersectionRatio < .65) element.pause();
      else if (auto && !document.hidden) void element.play().catch(() => {});
    }, { threshold: [.65] });
    const pause = () => { if (document.hidden) element.pause(); };
    observer.observe(element);
    document.addEventListener('visibilitychange', pause);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', pause); element.pause(); };
  }, [auto, asset.video, broken]);
  if (broken) return <div className="xg-media-error">メディアを読み込めません。{onRefresh && <button onClick={onRefresh}>投稿情報を更新</button>}</div>;
  if (asset.video) return <video ref={video} src={asset.video} poster={asset.image} controls playsInline muted={auto}
    preload={auto ? 'metadata' : 'none'} loop={auto} aria-label={label} onError={() => setBroken(true)} />;
  if (asset.image) return <img src={asset.image} alt={label} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(true)} />;
  return null;
}

function PostAssets({ post, auto, refresh }: {post: Post; auto: boolean; refresh: () => void}) {
  const rail = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const assets = post.items?.length ? post.items : [post];
  const current = Math.min(index, assets.length - 1);
  if (assets.length === 1) {
    return <div className="xg-assets"><Media asset={assets[0]} auto={auto} onRefresh={refresh}/></div>;
  }
  function move(target: number) {
    const element = rail.current;
    if (!element) return;
    element.scrollTo({left: element.clientWidth * target,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  }
  return <div className="xg-carousel" role="group" aria-label="カルーセル投稿">
    <div className="xg-assets" ref={rail} onScroll={event => {
      const element = event.currentTarget;
      if (element.clientWidth) setIndex(Math.max(0, Math.round(element.scrollLeft / element.clientWidth)));
    }}>
      {assets.map((asset, position) => <div key={position} className="xg-carousel-slide" inert={position !== current}>
        <Media asset={asset} label={'メディア ' + (position + 1)} onRefresh={refresh}/>
      </div>)}
    </div>
    <div className="xg-carousel-controls">
      <button type="button" aria-label="前のメディア" disabled={current === 0} onClick={() => move(current - 1)}>
        <ChevronLeft size={18} aria-hidden="true"/>
      </button>
      <output aria-live="polite">{current + 1} / {assets.length}</output>
      <button type="button" aria-label="次のメディア" disabled={current === assets.length - 1} onClick={() => move(current + 1)}>
        <ChevronRight size={18} aria-hidden="true"/>
      </button>
    </div>
  </div>;
}

async function videoThumbnail(file: File) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('動画を開けませんでした。')), 8000);
      video.onloadeddata = () => { clearTimeout(timer); resolve(); };
      video.onerror = () => { clearTimeout(timer); reject(new Error('動画を読み込めませんでした。')); };
      video.preload = 'auto';
      video.src = url;
    });
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.78).split(',')[1];
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

function Avatar({ person }: { person?: Person }) {
  return person?.avatar ? <img className="xg-avatar" src={person.avatar} alt="" loading="lazy" referrerPolicy="no-referrer" /> :
    <span className="xg-avatar xg-avatar-placeholder"><UserRound size={17} /></span>;
}

function Section({ account, screen, back, open, reconnect, activeThread }: { account: Account; screen: Screen; back: () => void; open: (view: Screen) => void; reconnect: (username: string) => void; activeThread?: string }) {
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sessionExpired, setSessionExpired] = useState(false);
  const [draft, setDraft] = useState('');
  const [filter, setFilter] = useState('');
  const [storyPeople, setStoryPeople] = useState<Person[]>([]);
  useEffect(() => {
    if (screen.op !== 'feed' || !navigator.onLine) return;
    let current = true;
    request<Page>('stories', {slot: account.slot}, true).then(data => {
      if (current) setStoryPeople(data.items as Person[]);
    }).catch(() => {});
    return () => { current = false; };
  }, [screen.op, account.slot]);
  const [reply, setReply] = useState<Message | null>(null);
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const [accountInfo, setAccountInfo] = useState<AccountInfo | null>(null);
  const [notificationUpdate, setNotificationUpdate] = useState('');
  const [copiedLink, setCopiedLink] = useState('');
  const [storyVotes, setStoryVotes] = useState<Record<string, number>>({});
  const [knownLikes, setLikes] = useState<Record<string, boolean>>({});
  const [photos, setPhotos] = useState(false);
  const [coverUpdated, setCoverUpdated] = useState(false);
  const [preparingUpload, setPreparingUpload] = useState(false);
  const [scheduledNotice, setScheduledNotice] = useState('');
  const [storyPhotoSelected, setStoryPhotoSelected] = useState(false);
  const [postPlace, setPostPlace] = useState<Place | null>(null);
  const [placeResults, setPlaceResults] = useState<Place[] | null>(null);
  const [placeQuery, setPlaceQuery] = useState('');
  const [editingPlaceFor, setEditingPlaceFor] = useState('');
  const [group, setGroup] = useState(false);
  const [members, setMembers] = useState<Person[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const status = useRef({ alive: true, busy: false, sending: false, preparingUpload: false, page: null as Page | null });
  const gestures = useRef<{ x: number; y: number } | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const args = screen.args || {};
  const inviting = screen.op==='search' && typeof args.threadId==='string';
  const searchingTag = screen.op === 'search' && !group && !inviting && String(args.query || '').startsWith('#');
  const excluded = Array.isArray(args.excluded) ? args.excluded : [];
  const thread = screen.op === 'thread';
  const ownProfile = screen.op === 'profile' && (args.id || page?.user?.id) === account.user.id;
  const ownHighlight = screen.op === 'highlight' && !!args.own;
  const singlePhoto = ownProfile || ownHighlight;
  const newChat = screen.op === 'new_chat';
  const searchScreen = ['search', 'search_places', 'search_hashtags'].includes(screen.op);
  const searchLabel = screen.op === 'search_places' ? '場所名' : screen.op === 'search_hashtags' ? 'ハッシュタグ名' : 'アカウントまたはハッシュタグ';
  const enabled = !newChat && (!searchScreen || !!args.query);
  const cacheable = !['stories', 'story', 'story_by_id', 'highlight', 'notes', 'notifications', 'pending_inbox', 'hidden_inbox', 'share_post_targets', 'archived_posts', 'archived_stories', 'search_messages', 'collection_targets', 'thread_media'].includes(screen.op);
  const scrollKey = JSON.stringify([account.user.id, screen.op, args.id || '', args.query || '']);

  function install(value: Page) {
    if (!status.current.alive) return;
    status.current.page = value;
    setPage(value);
  }

  function showRequestError(error: unknown) {
    if (!status.current.alive) return;
    setSessionExpired(error instanceof XerogramError && error.code === 'IG_SESSION');
    setError(describe(error));
  }

  async function load(older = false, firstOpen = false) {
    if (!enabled || status.current.busy) return;
    status.current.busy = true;
    setBusy(true);
    setError('');
    setSessionExpired(false);
    try {
      const cursor = older ? status.current.page?.cursor : undefined;
      const known = thread && !older ? Object.fromEntries(((status.current.page?.items || []) as Message[])
        .slice(0, 20).filter(item => item.revision).map(item => [item.id, item.revision])) : undefined;
      const seenPosts = screen.op === 'feed' && cursor ? ((status.current.page?.items || []) as Post[])
        .slice(-100).map(post => post.id).filter(id => /^[0-9]{1,30}(?:_[0-9]{1,30})?$/.test(id)) : undefined;
      const incoming = await request<Page>(screen.op, {
        ...args, slot: account.slot, cursor, seenPosts, ...(thread && !older ? { seen: firstOpen, known } : {}),
      }, true);
      const next = thread ? restoreThreadDelta(status.current.page, incoming) : incoming;
      if (!status.current.alive) return;
      const result = thread && !older ? reconcileThread(status.current.page, next) : mergePage(status.current.page, next, older);
      install(result);
      if (cacheable) void writeCache(account, screen.op, args, result);
    } catch (error) {
      showRequestError(error);
    } finally {
      status.current.busy = false;
      if (status.current.alive) setBusy(false);
    }
  }

  useEffect(() => {
    status.current.alive = true;
    let current = true;
    void (async () => {
      const hit = cacheable ? await readCache(account, screen.op, args) : null;
      if (!current) return;
      if (hit) install(hit.page);
      if (screen.op === 'search') {
        const log = await readCache(account, 'search-history', {});
        if (!current) return;
        const query = String(args.query || '');
        const history = (log?.page.items || []) as string[];
        const next = query ? [query, ...history.filter(item => item !== query)].slice(0, 12) : history;
        setRecent(next);
        if (query) void writeCache(account, 'search-history', {}, { ...emptyPage, items: next });
      }
      const stale = !hit || Date.now() - hit.savedAt >= cacheFreshnessMs;
      if (enabled && (stale || thread) && navigator.onLine) void load(false, thread);
      else if (!hit && enabled && !navigator.onLine) setError('オフラインです。この画面の保存データがありません。');
      else if (!enabled) install(emptyPage);
    })();
    const view = scroll.current;
    return () => {
      current = false;
      status.current.alive = false;
      if (view) scrollPositions.set(scrollKey, view.scrollTop);
    };
  }, []);

  const restored = useRef(false);
  useEffect(() => {
    const view = scroll.current;
    if (!view || !page || restored.current) return;
    restored.current = true;
    view.scrollTop = scrollPositions.get(scrollKey) ?? (thread ? view.scrollHeight : 0);
  }, [page, scrollKey, thread]);

  async function action<T>(op: string, params: Args, done?: (data: T) => void) {
    if (!status.current.alive || status.current.sending) return;
    status.current.sending = true;
    setSending(true);
    setError('');
    setSessionExpired(false);
    try {
      const data = await request<T>(op, { ...params, slot: account.slot });
      if (data && typeof data === 'object' && 'ok' in data && data.ok === false) throw new XerogramError('UPSTREAM');
      if (status.current.alive) done?.(data);
    } catch (error) {
      showRequestError(error);
    } finally {
      status.current.sending = false;
      if (status.current.alive) setSending(false);
    }
  }

  function updateProfileFields(fields: Partial<Person>) {
    const current = status.current.page;
    if (!current?.user) return;
    const updated = {...current, user: {...current.user, ...fields}};
    install(updated);
    void writeCache(account, screen.op, args, updated);
  }

  function updateThreadMute(field: 'callsMuted' | 'messagesMuted', value: boolean) {
    const current = status.current.page;
    if (!current) return;
    const updated = {...current, [field]:value};
    install(updated);
    void writeCache(account, screen.op, args, updated);
  }

  function updateItems(next: (items: unknown[]) => unknown[]) {
    const current = status.current.page || emptyPage;
    const nextPage = { ...current, items: next(current.items) };
    install(nextPage);
    if (cacheable) void writeCache(account, screen.op, args, nextPage);
  }

  function profile(person: Person) { open({ op: 'profile', label: '@' + person.username, args: { id: person.id } }); }
  function show(op: string, label: string, id: string) { open({ op, label, args: { id } }); }
  function send(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim()) return;
    if (newChat) void action<{ id: string; message: Message }>('send_to', { id: args.id, text: draft }, result => {
      setDraft('');
      if (result.id) show('thread', screen.label, result.id);
      else { setError('送信しました。受信トレイを更新すると会話を開けます。'); }
    });
    else if (thread) void action<Message>('send', { id: args.id, text: draft, reply: reply?.id }, result => {
      updateItems(items => [result, ...items.filter(item => (item as Message).id !== result.id)]);
      setDraft(''); setReply(null);
      requestAnimationFrame(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; });
    });
    else if (screen.op === 'comments' || screen.op === 'comment_replies') void action<TextRow>('comment', {
      id: args.id, parent: args.parent, text: draft,
    }, result => {
      updateItems(items => [result, ...items]); setDraft('');
    });
    else void action('note', { text: draft }, () => { setDraft(''); void load(); });
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status.current.preparingUpload || status.current.sending) return;
    const values = new FormData(event.currentTarget);
    const files = values.getAll('photos').filter((file): file is File => file instanceof File && file.size > 0);
    const hasAudio = thread && files.some(file => /\.m4a$/i.test(file.name) || ['audio/mp4', 'audio/x-m4a'].includes(file.type));
    const isVideo = (file: File) => file.type === 'video/mp4' || (!file.type && /\.mp4$/i.test(file.name));
    const hasVideo = files.some(isVideo);
    const album = screen.op === 'feed' && files.length > 1 && hasVideo;
    const count = screen.op === 'feed' ? 6 : 1;
    if ((singlePhoto && hasVideo) || files.length > count || files.reduce((size, file) => size + file.size, 0) > ((hasVideo || hasAudio) ? 2_700_000 : 3_000_000)) {
      setError(album ? '動画を含む投稿は最大6件、合計2.7 MBまで選べます。' : hasAudio ? '音声は1本、2.7 MBまで選べます。' : hasVideo ? '動画は1本、2.7 MBまで選べます。' : '写真は合計3 MBまで選べます。'); return;
    }
    const scheduleValue = String(values.get('scheduleAt') || '');
    const scheduleDate = scheduleValue ? new Date(scheduleValue) : null;
    if (scheduleDate && (!Number.isFinite(scheduleDate.getTime()) || scheduleDate.getTime() <= Date.now())) {
      setError('予約日時は現在より後の日時を指定してください。');
      return;
    }
    const sharedPostUrl = String(values.get('sharedPostUrl') || '').trim();
    const sharedPost = sharedPostUrl ? instagramMediaScreen(sharedPostUrl) : undefined;
    if (sharedPostUrl && sharedPost?.op !== 'post_by_shortcode') {
      setError('共有するInstagram投稿のリンクを入力してください。');
      return;
    }
    if (!files.length || !window.confirm(ownProfile ? 'Instagramのプロフィール写真を変更しますか？' : ownHighlight ? 'ハイライトのカバーを変更しますか？' : thread ? 'このメディアを送信しますか？' : scheduleDate ? scheduleDate.toLocaleString('ja-JP') + ' に投稿を予約しますか？' : 'Instagramに公開しますか？')) return;
    status.current.preparingUpload = true;
    setPreparingUpload(true);
    try {
      const payload = await Promise.all(files.map(file => new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('ファイルを読み込めませんでした。'));
        reader.readAsDataURL(file);
      })));
      if (ownHighlight) {
        await action('change_highlight_cover', {id:args.id, photos:payload}, () => {
          setPhotos(false);
          setCoverUpdated(true);
          void load();
        });
        return;
      }
      if(ownProfile) {
        await action<{user: Person}>('change_avatar',{photos:payload},result=>{
          setPhotos(false);
          const current = status.current.page;
          if(current?.user && result.user.avatar) {
            const updated={...current,user:{...current.user,avatar:result.user.avatar}};
            install(updated);
            void writeCache(account,screen.op,args,updated);
          } else void load();
        });
        return;
      }
      const op = album ? 'upload_album' : hasAudio ? 'send_voice' : hasVideo
        ? thread ? 'send_video' : screen.op === 'stories' ? 'upload_story_video' : screen.op === 'reels' ? 'upload_reel' : 'upload_video'
        : thread ? 'send_photo' : screen.op === 'stories' ? 'upload_story' : 'upload_post';
      const items = album ? await Promise.all(files.map(async (file, index) => isVideo(file)
        ? {kind:'video', data:payload[index], cover:await videoThumbnail(file)}
        : {kind:'photo', data:payload[index]})) : undefined;
      if (items && JSON.stringify(items).length > 4_000_000) {
        setError('投稿データが大きすぎます。写真や動画のサイズを小さくしてください。');
        return;
      }
      const uploadData = items ? {items} : hasAudio ? {audio: payload[0]} : hasVideo ? {video: payload[0], cover: thread ? undefined : await videoThumbnail(files[0])} : {photos: payload};
      setScheduledNotice('');
      await action<Message | Post | {scheduled: true}>(op, {
        scheduleAt: scheduleDate ? String(Math.floor(scheduleDate.getTime() / 1000)) : undefined,
        ...uploadData, text: values.get('caption') || '', id: args.id,
        location: ['feed', 'stories', 'reels'].includes(screen.op) ? postPlace?.id : undefined,
        taggedUsername: String(values.get('taggedUsername') || '').trim() || undefined,
        ...(screen.op === 'stories' ? {
          resizeMode: hasVideo ? undefined : values.get('storyResizeMode') || undefined,
          sharedPostCode: sharedPost?.args?.code,
          link: String(values.get('storyLink') || '').trim(),
          mention: String(values.get('storyMention') || '').trim(),
          hashtag: String(values.get('storyHashtag') || '').trim(),
          pollQuestion: String(values.get('pollQuestion') || '').trim(),
          pollFirst: String(values.get('pollFirst') || '').trim(),
          pollSecond: String(values.get('pollSecond') || '').trim(),
        } : {}),
      }, result => {
        setPhotos(false);
        setPostPlace(null);
        setPlaceResults(null);
        if ('scheduled' in result) setScheduledNotice('投稿を予約しました。');
        else if (screen.op === 'stories') void load();
        else updateItems(items => [result, ...items.filter(item => (item as Message | Post).id !== result.id)]);
      });
    } catch (error) {
      if (status.current.alive) setError(describe(error));
    } finally {
      status.current.preparingUpload = false;
      if (status.current.alive) setPreparingUpload(false);
    }
  }

  function resetPlaceSearch() {
    setPlaceQuery('');
    setPlaceResults(null);
  }

  function placeSearch(onChoose: (place: Place) => void) {
    return <div>
      <div className="xg-inbox-tools">
        <input aria-label="投稿に付ける場所" maxLength={100} placeholder="場所を追加"
          value={placeQuery} onChange={event => setPlaceQuery(event.target.value)}/>
        <button type="button" disabled={sending || !placeQuery.trim()} onClick={() => {
          void action<Page>('search_places', {query:placeQuery.trim()}, result => setPlaceResults(result.items as Place[]));
        }}>場所を検索</button>
      </div>
      {placeResults?.length === 0 && <p role="status">場所が見つかりませんでした。</p>}
      {placeResults?.map(place => <button className="xg-row" type="button" key={place.id}
        disabled={sending} onClick={() => onChoose(place)}>
        <strong>{place.title}</strong> {place.detail && <small>{place.detail}</small>}
      </button>)}
    </div>;
  }

  function changePostPlace(post: Post, place?: Place) {
    void action('edit_post_location', {id:post.id, location:place?.id || ''}, () => {
      updateItems(items => (items as Post[]).map(item => item.id === post.id ? {...item, place} : item));
      setEditingPlaceFor('');
      resetPlaceSearch();
    });
  }

  async function copyInstagramLink(path: string) {
    setCopiedLink('');
    setError('');
    try {
      await navigator.clipboard.writeText('https://www.instagram.com' + path);
      setCopiedLink(path);
    } catch {
      setError('リンクをクリップボードにコピーできませんでした。');
    }
  }

  function postCard(post: Post) {
    const liked = knownLikes[post.id] ?? (screen.op==='liked' || post.liked);
    const activeStory = screen.op === 'story' || screen.op === 'story_by_id';
    const isStory = activeStory || ['highlight', 'archived_stories'].includes(screen.op);
    let link = '';
    if (activeStory && post.user?.username && /^[A-Za-z0-9_.]{1,30}$/.test(post.user.username) && /^[1-9][0-9]{0,29}$/.test(post.pk)) {
      link = '/stories/' + post.user.username + '/' + post.pk + '/';
    } else if (!isStory && post.code && /^[A-Za-z0-9_-]{1,24}$/.test(post.code)) {
      link = (post.product === 'clips' ? '/reel/' : '/p/') + post.code + '/';
    }
    const musicId = post.music?.id;
    const musicTitle = post.music?.title || 'オリジナル音源';
    const musicLabel = musicTitle + (post.music?.artist ? ' · ' + post.music.artist : '');
    const canEditTags = !isStory && post.user?.id === account.user.id && !post.items?.length && post.product !== 'igtv';
    const changeTag = (op: 'add_post_tag' | 'remove_post_tag', params: Args) =>
      void action<{taggedPeople: Person[]}>(op, {id: post.id, ...params}, result =>
        updateItems(items => items.map(item => (item as Post).id === post.id
          ? {...(item as Post), taggedPeople: result.taggedPeople} : item)));
    if (activeStory && post.expires && Date.parse(post.expires) < Date.now()) return null;
    return <article className={'xg-post' + (screen.op === 'reels' ? ' xg-reel' : '')} key={post.id}>
      {post.user && <button className="xg-person" onClick={() => profile(post.user)}><Avatar person={post.user}/><strong>@{post.user.username}</strong></button>}
      <PostAssets key={post.id} post={post} auto={screen.op === 'reels'} refresh={() => void load()}/>
      {post.place && <button className="xg-post-place" onClick={() => {
        if (post.place) show('place', post.place.title, post.place.id);
      }}><MapPin size={14} aria-hidden="true"/>{post.place.title}</button>}
      {post.music && <p className="xg-music">
        <Music2 size={15} aria-hidden="true"/>
        {musicId ? <button type="button" onClick={() => show('reel_audio', musicTitle, musicId)}>{musicLabel}</button>
          : <span>{musicLabel}</span>}
      </p>}
      {post.caption && <p>{post.caption}</p>}
      {isStory && !!post.storyLinks?.length && <ul className="xg-profile-links">
        {post.storyLinks.map(url => <li key={url}><a href={url} target="_blank" rel="noopener noreferrer">{url}</a></li>)}
      </ul>}
      {isStory && !!post.storyHashtags?.length && <div className="xg-actions">
        {post.storyHashtags.map(tag => <button key={tag} onClick={() => open({op:'search', label:'検索', args:{query:'#' + tag}})}>
          #{tag}
        </button>)}
      </div>}
      {isStory && !!post.storySharedPosts?.length && <div className="xg-actions">
        {post.storySharedPosts.map((id, index) => <button key={id} onClick={() => show('post', '共有された投稿', id)}>
          共有された投稿を開く{(post.storySharedPosts?.length ?? 0) > 1 ? ' ' + (index + 1) : ''}
        </button>)}
      </div>}
      {isStory && post.storyPolls?.map(poll => {
        const voteKey = post.id + ':' + poll.id;
        const selection = storyVotes[voteKey];
        const canVote = activeStory && poll.canVote && post.user?.id !== account.user.id;
        return <fieldset className="xg-story-poll" key={poll.id}>
          <legend>{poll.question || '投票'}</legend>
          <div className="xg-actions">{poll.choices.map((choice, index) =>
            canVote ? <button key={index} disabled={sending || selection !== undefined}
              aria-pressed={selection === index} onClick={() => {
                void action('story_poll_vote', {id:post.id, poll:poll.id, vote:index}, () =>
                  setStoryVotes(previous => ({...previous, [voteKey]:index})));
              }}>{choice}</button> : <span key={index}>{choice}</span>
          )}</div>
          {selection !== undefined && <small role="status">投票しました</small>}
        </fieldset>;
      })}
      {(canEditTags || !!post.taggedPeople?.length) && <details className="xg-post-tags">
        <summary>タグ付けされた人 {post.taggedPeople?.length || 0}人</summary>
        <div className="xg-actions">{post.taggedPeople?.map(person => (
          <div className="xg-actions" key={person.id}>
            <button className="xg-person" onClick={() => show('profile', '@' + person.username, person.id)}>
              <Avatar person={person}/>@{person.username}
            </button>
            {canEditTags && <button disabled={sending} aria-label={'@' + person.username + ' のタグを外す'}
              onClick={() => {
                if (window.confirm('@' + person.username + ' のタグを外しますか？')) changeTag('remove_post_tag', {user:person.id});
              }}>外す</button>}
          </div>
        ))}
          {canEditTags && <button disabled={sending} onClick={() => {
            const username = window.prompt('タグ付けするユーザー名')?.trim();
            if (username) changeTag('add_post_tag', {taggedUsername:username});
          }}>タグを追加</button>}
        </div>
      </details>}
      <div className="xg-actions">
        {link && <button onClick={() => void copyInstagramLink(link)}>リンクをコピー</button>}
        {link && copiedLink === link && <small role="status">リンクをコピーしました</small>}
        {isStory ? <>
          {activeStory && <button onClick={() => open({
            op:'share_post_targets', label:'ストーリーをDMで共有', args:{id:post.id, kind:'story'},
          })}>DMで共有</button>}
          {activeStory && <button disabled={sending} onClick={() => void action('story_seen', {id: post.id})}>閲覧済みにする</button>}
          {screen.op !== 'archived_stories' && <button disabled={sending} onClick={() => void action(liked ? 'story_unlike' : 'story_like', {id: post.id}, () => setLikes(previous => ({ ...previous, [post.id]: !liked })))}>{liked ? 'リアクション済み' : '♥ リアクション'}</button>}
          {(activeStory || screen.op === 'archived_stories') && post.user?.id===account.user.id && <button onClick={() => open({
            op:'highlights', label:'ハイライトに追加', args:{id:account.user.id, story:post.id},
          })}>ハイライトに追加</button>}
          {screen.op==='highlight' && !!args.own && <button disabled={sending} onClick={() => {
            if(window.confirm('このストーリーをハイライトから外しますか？'))
              void action('remove_highlight_story',{id:args.id,story:post.id},()=>updateItems(items=>items.filter(item=>(item as Post).id!==post.id)));
          }}>ハイライトから外す</button>}
          {activeStory && post.user?.id === account.user.id && <>
            <button onClick={() => show('story_viewers', '閲覧者', post.pk)}>閲覧者</button>
            <button onClick={() => show('story_likers', 'ストーリーのいいね', post.pk)}>いいね一覧</button>
            <button disabled={sending} onClick={() => {
              if (window.confirm('このストーリーを削除しますか？')) void action('delete_story', {id: post.pk}, () => updateItems(items => items.filter(item => (item as Post).id !== post.id)));
            }}>削除</button>
          </>}
        </> : <>
          <button disabled={sending} aria-pressed={!!liked} onClick={() => void action(liked ? 'unlike' : 'like', { id: post.id }, () => {
            setLikes(previous => ({ ...previous, [post.id]: !liked }));
            updateItems(items => screen.op==='liked' && liked ? items.filter(item => (item as Post).id !== post.id) :
              items.map(item => (item as Post).id === post.id ? { ...(item as Post), liked: !liked } : item));
          })}>{liked ? '♥ いいね済み' : '♡ いいね'}</button>
          <button onClick={() => open({op:'comments', label:'コメント', args:{id:post.id, ownPost:post.user?.id===account.user.id}})}>コメント</button>
          <button onClick={() => show('post_likers', 'いいね一覧', post.id)}>いいね一覧</button>
          <button onClick={() => open({op:'share_post_targets', label:'DMで共有', args:{
            id:post.id, type:post.video ? 'video' : 'photo',
          }})}>DMで共有</button>
          <button disabled={sending} aria-pressed={!!(saved[post.id] ?? (post.saved || screen.op === 'saved'))} onClick={() => {
            const value = saved[post.id] ?? (post.saved || screen.op === 'saved');
            void action(value ? 'unsave' : 'save', { id: post.id }, () => {
              setSaved(previous => ({ ...previous, [post.id]: !value }));
              updateItems(items => screen.op === 'saved' && value ? items.filter(item => (item as Post).id !== post.id) :
                items.map(item => (item as Post).id === post.id ? { ...(item as Post), saved: !value } : item));
            });
          }}>{(saved[post.id] ?? (post.saved || screen.op === 'saved')) ? '保存済み' : '保存'}</button>
          <button onClick={() => open({op:'collection_targets', label:'保存先のコレクション', args:{id:post.id}})}>
            コレクションに保存
          </button>
          {post.user?.id === account.user.id && <details className="xg-post-management">
            <summary><Settings size={14} aria-hidden="true"/> 投稿の管理</summary>
            <div className="xg-actions">
              <button disabled={sending} onClick={() => {
                const restore = screen.op === 'archived_posts';
                if (window.confirm(restore ? 'この投稿をプロフィールに戻しますか？' : 'この投稿をアーカイブしますか？')) {
                  void action(restore ? 'restore_post' : 'archive_post', {id:post.id},
                    () => updateItems(items => items.filter(item => (item as Post).id !== post.id)));
                }
              }}>{screen.op === 'archived_posts' ? 'プロフィールに戻す' : 'アーカイブ'}</button>
              <button disabled={sending || screen.op === 'archived_posts'} onClick={() => void action('pin_post', {id:post.pk})}>固定</button>
              <button disabled={sending || screen.op === 'archived_posts'} onClick={() => void action('unpin_post', {id:post.pk})}>固定解除</button>
              <button disabled={sending} onClick={() => {
                const text = window.prompt('キャプションを編集', post.caption || '');
                if (text !== null) void action('edit_post', { id: post.id, text }, () => updateItems(items => items.map(item => (item as Post).id === post.id ? { ...(item as Post), caption: text } : item)));
              }}>編集</button>
              <button disabled={sending} onClick={() => {
                resetPlaceSearch();
                setPhotos(false);
                setEditingPlaceFor(editingPlaceFor === post.id ? '' : post.id);
              }}>{editingPlaceFor === post.id ? '場所タグの編集を閉じる' : '場所タグを編集'}</button>
              {post.place && <button disabled={sending} onClick={() => {
                if (window.confirm('この投稿から場所タグを外しますか？')) changePostPlace(post);
              }}>場所タグを外す</button>}
              <button disabled={sending} onClick={() => {
                if (window.confirm('Instagramからこの投稿を削除しますか？')) void action('delete_post', { id: post.id }, () => updateItems(items => items.filter(item => (item as Post).id !== post.id)));
              }}>削除</button>
            </div>
            {editingPlaceFor === post.id && placeSearch(place => changePostPlace(post, place))}
          </details>}
        </>}
      </div>
    </article>;
  }

  function gallery(posts: Post[]) {
    return <div className="xg-gallery">{posts.map(post => {
      const cover = post.image || post.items?.[0]?.image;
      return <button key={post.id} onClick={() => show('post', '投稿', post.pk)} aria-label={post.caption || '投稿を開く'}>
        {cover ? <img src={cover} alt="" loading="lazy" referrerPolicy="no-referrer"/> : <Image size={24}/>}
        {post.video && <Clapperboard className="xg-tile-video" size={19}/>}
      </button>;
    })}</div>;
  }

  function content(): ReactNode {
    if (!page) return busy ? <div aria-label="読み込み中" role="status" className="xg-skeleton" /> : null;
    const rows = page.items;
    if (screen.op === 'thread_media') return rows.map((item, index) => {
      const asset = item as Post;
      return <article className="xg-post" key={`${asset.id}:${index}`}>
        <div className="xg-assets"><Media asset={asset} label="共有された写真・動画" onRefresh={() => void load()}/></div>
      </article>;
    });
    if (screen.op === 'search_messages') return rows.map(item => {
      const row = item as {id: string; thread: string; title: string; text: string};
      return <button className="xg-row xg-inbox-row" key={`${row.thread}:${row.id}`}
        onClick={() => show('thread', row.title || 'チャット', row.thread)}>
        <span><strong>{row.title || 'チャット'}</strong><small>{row.text}</small></span>
      </button>;
    });
    if (['pending_inbox', 'hidden_inbox'].includes(screen.op)) return rows.map(item => {
      const row = item as Thread;
      return <article className="xg-text-row" key={row.id}>
        <div className="xg-person"><Avatar person={row.person}/><strong>{row.title || row.person?.username || 'メッセージ'}</strong></div>
        <p>{row.preview}</p>
        <div className="xg-inbox-tools">
          <button className="xg-shortcut" disabled={sending}
            onClick={() => void action('approve_chat', {id:row.id}, () => show('thread', row.title || 'チャット',row.id))}>承認して開く</button>
          <button className="xg-shortcut" disabled={sending} onClick={() => {
            if (window.confirm('このメッセージリクエストを一覧から非表示にしますか？')) {
              void action('hide_thread', {id:row.id}, () => updateItems(items => items.filter(item => (item as Thread).id !== row.id)));
            }
          }}>非表示</button>
          {screen.op === 'pending_inbox' && <button className="xg-shortcut" disabled={sending} onClick={() => {
            if (window.confirm('この会話からの今後のリクエストを非表示のリクエストに移しますか？')) {
              void action('move_request_to_hidden', {id:row.id}, () =>
                updateItems(items => items.filter(item => (item as Thread).id !== row.id)));
            }
          }}>今後のリクエストを非表示</button>}
        </div>
      </article>;
    });
    if (screen.op === 'share_post_targets') return rows.map(item => {
      const row = item as Thread;
      return <button className="xg-row xg-inbox-row" key={row.id} disabled={sending} onClick={() => {
        const title=row.title || row.person?.username || 'この会話';
        const kind = args.kind;
        const operation = kind === 'profile' ? 'share_profile' : kind === 'story' ? 'share_story' : 'share_post';
        const subject = kind === 'profile' ? 'プロフィール' : kind === 'story' ? 'ストーリー' : '投稿';
        if (window.confirm(title + 'に' + subject + 'を共有しますか？')) {
          void action(operation, {id:args.id, type:args.type, thread:row.id}, back);
        }
      }}><Avatar person={row.person}/><strong>{row.title || row.person?.username || 'チャット'}</strong></button>;
    });
    if (screen.op === 'search_hashtags') return rows.map(item => {
      const tag = item as {id: string; name: string; count?: number};
      const query = '#' + tag.name;
      return <button className="xg-row" key={tag.name} onClick={() => open({op:'search', label:query, args:{query}})}>
        <strong>{query}</strong>
        {typeof tag.count === 'number' && <small>{tag.count.toLocaleString('ja-JP')}件</small>}
      </button>;
    });
    if (screen.op === 'search_places') return rows.map(item => {
      const place = item as Place;
      return <button className="xg-row" key={place.id} onClick={() => show('place', place.title, place.id)}>
        <strong>{place.title}</strong><small>{place.detail}</small>
      </button>;
    });
    if (screen.op === 'inbox') return rows.filter(item => ((item as Thread).title || '').toLowerCase().includes(filter.toLowerCase())).map(item => {
      const row = item as Thread;
      return <button className="xg-row xg-inbox-row" key={row.id} aria-current={activeThread === row.id ? 'true' : undefined} onClick={() => show('thread', row.title || 'チャット', row.id)}>
        <Avatar person={row.person}/><span><strong>{row.title || 'チャット'}</strong><small>{row.preview || (row.group ? 'グループ' : '会話を開く')}</small></span>{row.unread && <span aria-label="未読" className="xg-unread"/>}
      </button>;
    });
    if (thread) return [...rows].reverse().map(item => {
      const row = item as Message;
      const mediaScreen = row.link ? instagramMediaScreen(row.link.url) : undefined;
      const mine = row.user === account.user.id;
      const myReaction = row.reactions?.find(item => item.user === account.user.id);
      const react = (emoji: string) => {
        const remove = myReaction?.emoji === emoji;
        void action(remove ? 'remove_reaction' : 'reaction', {id:args.id, message:row.id, emoji}, () => {
          updateItems(items => (items as Message[]).map(item => {
            if(item.id!==row.id)return item;
            const reactions=(item.reactions || []).filter(value=>value.user!==account.user.id);
            if(!remove)reactions.push({user:account.user.id,emoji});
            return {...item,reactions};
          }));
        });
      };
      const sender = page.users?.find(value => value.id === row.user);
      const original = rows.find(item => (item as Message).id === row.reply) as Message | undefined;
      const isRead = Object.entries(page.seen || {}).some(([user, id]) => user !== account.user.id && id === row.id);
      return <article key={row.id} className={'xg-message ' + (mine ? 'mine' : '')}
        onPointerDown={event => { gestures.current = { x: event.clientX, y: event.clientY }; }}
        onPointerCancel={() => { gestures.current = null; }}
        onPointerUp={event => {
          const origin = gestures.current;
          gestures.current = null;
          if (origin && event.clientX - origin.x > 52 && Math.abs(event.clientY - origin.y) < 40) setReply(row);
        }}>
        {!mine && <small>{sender?.username || 'メンバー'}</small>}
        {row.reply && <blockquote>{original?.text || 'メッセージへの返信'}</blockquote>}
        {(row.text && row.text.trim() !== row.link?.url) &&
          <p>{row.text}</p>}
        {!row.text && !row.link && !row.image && !row.video && !row.audio && !row.shared &&
          <p>このメッセージ形式は表示できません</p>}
        {row.link && <p><a className="xg-message-link" href={row.link.url} target="_blank" rel="noopener noreferrer">
          {row.link.title || row.link.url}
        </a></p>}
        {row.audio && <audio controls preload="none" src={row.audio} aria-label="音声メッセージ" />}
        <Media asset={row.shared || row} label="DMの添付メディア" onRefresh={() => void load()} />
        <div className="xg-actions">
          {mediaScreen && <button onClick={() => open(mediaScreen)}>Xerogramで開く</button>}
          <button onClick={() => setReply(row)}>返信</button>
          <details className="xg-reaction-picker">
            <summary aria-label="リアクションを選択">{myReaction?.emoji || 'リアクション'} {row.reactions?.length || ''}</summary>
            <div className="xg-actions">{['❤️','👍','😂','😮','😢','🔥'].map(emoji =>
              <button key={emoji} disabled={sending} aria-pressed={myReaction?.emoji===emoji}
                aria-label={myReaction?.emoji===emoji ? emoji+' を取り消す' : emoji+' を送る'}
                onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');react(emoji);}}>{emoji}</button>)}</div>
          </details>
          {mine && <button disabled={sending} onClick={() => {
            if (window.confirm('このメッセージの送信を取り消しますか？')) void action('unsend', { id: args.id, message: row.id }, () => {
              if (reply?.id === row.id) setReply(null);
              updateItems(items => items.filter(item => (item as Message).id !== row.id));
            });
          }}>送信取消</button>}
          {mine && isRead && <small>既読</small>}
        </div>
      </article>;
    });
    if (['comments', 'comment_replies', 'notes', 'notifications'].includes(screen.op)) return rows.map(item => {
      const row = item as TextRow;
      const remove = () => updateItems(items => items.filter(item => (item as TextRow).id !== row.id));
      return <article className="xg-text-row" key={row.id}>
        {row.user && <button className="xg-person" onClick={() => profile(row.user)}><Avatar person={row.user}/>@{row.user.username}</button>}
        <p>{row.unread && <span className="xg-unread" role="img" aria-label="未読"/>}{row.text}</p>
        {['comments', 'comment_replies'].includes(screen.op) && <div className="xg-actions">
          {screen.op === 'comments' && <button onClick={() => open({
            op:'comment_replies', label:'コメントへの返信', args:{id:args.id,parent:row.id,ownPost:args.ownPost},
          })}>返信を見る</button>}
          <button disabled={sending} aria-pressed={!!row.liked} onClick={() => void action(row.liked ? 'comment_unlike' : 'comment_like', {id:row.id},
            () => updateItems(items => (items as TextRow[]).map(item => item.id === row.id ? {...item, liked:!row.liked, likes:Math.max(0,(row.likes || 0)+(row.liked?-1:1))} : item))
          )} aria-label={row.liked ? 'コメントのいいねを取り消す' : 'コメントにいいね'}>{row.liked ? '♥' : '♡'}</button>
          {!!row.likes && <button onClick={() => show('comment_likers', 'コメントのいいね', row.id)}>いいね {row.likes}件</button>}
          {screen.op === 'comments' && !!args.ownPost && <>
            <button disabled={sending} onClick={() => void action('pin_comment', {id:args.id, comment:row.id})}>固定</button>
            <button disabled={sending} onClick={() => void action('unpin_comment', {id:args.id, comment:row.id})}>固定解除</button>
          </>}
          {(!!args.ownPost || row.user?.id === account.user.id) && <button disabled={sending} onClick={() => {
            if (window.confirm('このコメントを削除しますか？')) void action('delete_comment', {id:args.id, comment:row.id}, remove);
          }}>削除</button>}
        </div>}
        {screen.op==='notes' && row.user?.id===account.user.id && <button className="xg-shortcut" disabled={sending} onClick={() => {
          if (window.confirm('このノートを削除しますか？')) void action('delete_note', {id:row.id}, remove);
        }}>削除</button>}
      </article>;
    });
    if (['collections', 'collection_targets'].includes(screen.op)) return rows.map(item => {
      const collection = item as {id:string; title:string; count:number};
      return <button className="xg-row" key={collection.id} disabled={sending} onClick={() => {
        if (screen.op === 'collections') {
          show('collection', collection.title, collection.id);
          return;
        }
        void action('save_to_collection', {id:args.id, collection:collection.id}, () => {
          void Promise.all([
            forgetPage(account, 'collection', {id:collection.id}),
            forgetPage(account, 'collections', {}),
            forgetPage(account, 'saved', {}),
          ]).then(() => {
            if (status.current.alive) show('collection', collection.title, collection.id);
          });
        });
      }}>
        {collection.title} <small>{collection.count} 件</small>
      </button>;
    });
    if (screen.op === 'follow_requests') return rows.map(item => {
      const person = item as Person;
      const decide = (operation: 'approve_follow' | 'decline_follow') => void action(operation,{id:person.id},
        () => updateItems(items => items.filter(item => (item as Person).id !== person.id)));
      return <article className="xg-text-row" key={person.id}>
        <button className="xg-person" onClick={() => profile(person)}><Avatar person={person}/>@{person.username}</button>
        <div className="xg-actions"><button disabled={sending} onClick={() => decide('approve_follow')}>承認</button>
          <button disabled={sending} onClick={() => decide('decline_follow')}>削除</button></div>
      </article>;
    });
    if (screen.op === 'highlights') return rows.map(item => {
      const row = item as {id: string; title: string; coverImage?: string};
      return <article className="xg-text-row" key={row.id}>
        <button className="xg-row" disabled={sending} onClick={() => {
          if(args.story) {
            void action('add_highlight_story',{id:row.id,story:args.story}, () => open({op:'highlight',label:row.title,args:{id:row.id,own:true}}));
          } else open({op:'highlight',label:row.title,args:{id:row.id,own:args.id===account.user.id}});
        }}>{row.coverImage && <img className="xg-highlight-cover" src={row.coverImage} alt="" loading="lazy"
          referrerPolicy="no-referrer"/>}{row.title}</button>
        {!args.story && args.id===account.user.id && <div className="xg-actions">
          <button disabled={sending} onClick={() => {
            const title=window.prompt('ハイライト名',row.title);
            if(title?.trim())void action('rename_highlight',{id:row.id,title},()=>void load());
          }}>名前を変更</button>
          <button disabled={sending} onClick={() => {
            if(window.confirm('このハイライトを削除しますか？'))void action('delete_highlight',{id:row.id},()=>void load());
          }}>削除</button>
        </div>}
      </article>;
    });
    if (['suggestions', 'related_profiles', 'followers', 'following', 'stories', 'story_viewers', 'story_likers', 'post_likers', 'comment_likers'].includes(screen.op) || (screen.op === 'search' && !String(args.query).startsWith('#'))) return rows.map(item => {
      const person = item as Person;
      if ((group || inviting) && screen.op === 'search') {
        if (person.id===account.user.id || excluded.includes(person.id)) return null;
        const checked = members.some(member => member.id === person.id);
        return <label key={person.id} className="xg-row"><input type="checkbox" checked={checked} disabled={!checked && members.length >= 8}
          onChange={() => setMembers(previous => checked ? previous.filter(member => member.id !== person.id) : [...previous, person])}/><Avatar person={person}/>@{person.username}</label>;
      }
      const profileButton = <button className="xg-row xg-person" key={person.id}
        onClick={() => screen.op === 'stories' ? show('story', '@' + person.username, person.id) : profile(person)}>
        <Avatar person={person}/><span><strong>@{person.username}</strong><small>{person.name}</small></span>
      </button>;
      if (screen.op !== 'followers' || args.id !== account.user.id || person.id === account.user.id) return profileButton;
      return <div className="xg-follower-row" key={person.id}>
        {profileButton}
        <button className="xg-shortcut" disabled={sending} aria-label={'@' + person.username + ' をフォロワーから削除'}
          onClick={() => {
            if (window.confirm('@' + person.username + ' をフォロワーから削除しますか？')) {
              void action('remove_follower', {id:person.id}, () =>
                updateItems(items => items.filter(item => (item as Person).id !== person.id)));
            }
          }}>削除</button>
      </div>;
    });
    if (screen.op === 'reel_audio' || screen.op === 'profile' || (screen.op === 'search' && String(args.query).startsWith('#'))) return gallery(rows as Post[]);
    if (screen.op === 'archived_stories') {
      const days = new Map<string, Post[]>();
      const format = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'long' });
      for (const post of rows as Post[]) {
        const timestamp = Date.parse(post.publishedAt || '');
        const label = Number.isFinite(timestamp) ? format.format(timestamp) : '日付不明';
        const stories = days.get(label) || [];
        stories.push(post);
        days.set(label, stories);
      }
      return [...days].map(([day, stories]) => <section className="xg-archive-day" key={day}>
        <h3>{day}</h3>
        {stories.map(postCard)}
      </section>);
    }
    return rows.map(row => postCard(row as Post));
  }

  return <section className="xg-section" data-view={screen.op}>
    <header className="xg-toolbar">
      <button onClick={back} aria-label="前の画面"><ChevronLeft size={21}/></button><h2>{page?.title || screen.label}</h2>
      <button onClick={() => void load()} disabled={busy || !enabled} aria-label="更新"><RefreshCw size={18}/></button>
    </header>
    {error && <p className="xg-error" role="alert">{error}</p>}
    {error && sessionExpired && <button className="xg-shortcut" onClick={() => reconnect(account.user.username)}>
      Instagramに再接続
    </button>}
    {searchScreen && <form className="xg-search" onSubmit={event => {
      event.preventDefault();
      const query = String(new FormData(event.currentTarget).get('query') || '').trim();
      const mediaScreen = screen.op === 'search' && !group && !inviting ? instagramMediaScreen(query) : undefined;
      if (mediaScreen) open(mediaScreen);
      else if (query && query !== args.query) {
        const {tagTab, ...searchArgs} = args;
        open({ op: screen.op, label: screen.label, args: { ...searchArgs, query } });
      }
    }}>
      <input aria-label={searchLabel} name="query" type="search" placeholder={screen.op !== 'search' ? searchLabel : group || inviting ? 'アカウント名' : 'アカウント名・#タグ・Instagramリンク'}
        defaultValue={String(args.query || '')} maxLength={screen.op === 'search' && !group && !inviting ? 512 : 100} required/>
      <button type="submit">検索</button>
    </form>}
    {screen.op === 'place' && <div className="xg-actions" role="group" aria-label="場所の投稿を絞り込む">
      {([['ranked', '人気'], ['recent', '新着']] as const).map(([key, label]) => {
        const selected = (args.placeTab || 'ranked') === key;
        return <button key={key} aria-pressed={selected} onClick={() => {
          if (!selected) open({op:'place', label:screen.label, args:{...args, placeTab:key}});
        }}>{label}</button>;
      })}
    </div>}
    {searchingTag && <div className="xg-actions" role="group" aria-label="ハッシュタグの投稿を絞り込む">
      {([['recent', '新着'], ['top', '人気'], ['clips', 'リール']] as const).map(([key, label]) => {
        const selected = (args.tagTab || 'recent') === key;
        return <button key={key} aria-pressed={selected} onClick={() => {
          if (!selected) open({op:'search', label:screen.label, args:{...args, tagTab:key}});
        }}>{label}</button>;
      })}
    </div>}
    {screen.op === 'search' && <>
      <button className="xg-shortcut" onClick={() => open({op:'suggestions', label:'おすすめアカウント'})}>おすすめアカウント</button>
      {!args.query && recent.length > 0 && <div className="xg-actions">{recent.map(query => <button key={query} onClick={() => open({op:'search', label:'検索', args:{query}})}>{query}</button>)}</div>}
      {!inviting && !!args.query && !String(args.query).startsWith('#') && <button className="xg-shortcut" onClick={() => { setGroup(!group); setMembers([]); }}>{group ? '選択をやめる' : '検索結果からグループを作成'}</button>}
      {inviting && <button className="xg-shortcut" disabled={!members.length || sending} onClick={() => {
        if(window.confirm('選択したユーザーをこのグループに追加しますか？'))
          void action('add_thread_members',{id:args.threadId,users:members.map(person=>person.id)},()=>{
            open({op:'thread',label:String(args.threadTitle || 'グループ'),args:{id:args.threadId}});
          });
      }}>{members.length} 人を追加</button>}
      {group && <button className="xg-shortcut" disabled={members.length < 2 || sending} onClick={() => {
        const title = window.prompt('グループ名', '');
        if (title !== null) void action<{id: string}>('start_chat', {users:members.map(member => member.id), title}, result => show('thread', title || 'グループ', result.id));
      }}>選択した {members.length} 人でグループ作成</button>}
    </>}
    {screen.op === 'search' && !group && !inviting && <button className="xg-shortcut"
      onClick={() => open({op:'search_hashtags', label:'ハッシュタグを探す'})}>ハッシュタグを探す</button>}
    {screen.op==='search' && <button className="xg-shortcut" onClick={() => open({op:'search_places',label:'場所を検索'})}>場所を検索</button>}
    {['feed', 'stories', 'reels'].includes(screen.op) && <button className="xg-shortcut" onClick={() => {
      setPostPlace(null);
      setStoryPhotoSelected(false);
      setEditingPlaceFor('');
      resetPlaceSearch();
      setPhotos(!photos);
    }}>{screen.op === 'stories' ? 'ストーリーを投稿' : screen.op === 'reels' ? 'リールを投稿' : '投稿を作成'}</button>}
    {screen.op==='stories' && <button className="xg-shortcut" onClick={()=>show('story','自分のストーリー',account.user.id)}>自分のストーリーを見る</button>}
    {screen.op === 'notifications' && page?.items.some(item => (item as TextRow).unread) &&
      <button className="xg-shortcut" disabled={sending} onClick={() => {
        void action<Page>('mark_notifications_seen', {}, result => install(result));
      }}>すべて既読にする</button>}
    {screen.op === 'pending_inbox' && <button className="xg-shortcut"
      onClick={() => open({op:'hidden_inbox', label:'非表示のリクエスト'})}>非表示のリクエスト</button>}
    {screen.op === 'inbox' && <form className="xg-inbox-tools" onSubmit={event => {
      event.preventDefault();
      const query = String(new FormData(event.currentTarget).get('query') || '').trim();
      if (query) open({op:'search_messages', label:'メッセージ検索', args:{query}});
    }}>
      <input name="query" type="search" maxLength={120} aria-label="メッセージ本文" placeholder="メッセージ本文を検索" required />
      <button className="xg-shortcut" type="submit">検索</button>
    </form>}
    {screen.op === 'inbox' && <div className="xg-inbox-tools"><input type="search" aria-label="会話を検索" placeholder="会話を検索" value={filter} onChange={event => setFilter(event.target.value)} /><button className="xg-shortcut" onClick={() => open({ op: 'notes', label: 'ノート' })}>ノート</button><button className="xg-shortcut" onClick={() => open({op:'pending_inbox',label:'メッセージリクエスト'})}>リクエスト</button></div>}
    {screen.op === 'highlight' && page?.coverImage && <img className="xg-highlight-cover xg-highlight-detail-cover"
      src={page.coverImage} alt="ハイライトのカバー" referrerPolicy="no-referrer"/>}
    {ownHighlight && <button className="xg-shortcut" onClick={() => {
      setCoverUpdated(false);
      setPhotos(value => !value);
    }}>ハイライトのカバーを変更</button>}
    {coverUpdated && <p className="xg-shortcut" role="status">カバーを変更しました。</p>}
    {screen.op==='highlights' && !!args.story && <button className="xg-shortcut" disabled={sending} onClick={() => {
      const title=window.prompt('新しいハイライトの名前');
      if(title?.trim())void action<{id:string; title:string}>('create_highlight',{title,story:args.story},
        result=>open({op:'highlight',label:result.title,args:{id:result.id,own:true}}));
    }}>新しいハイライトを作成</button>}
    {thread && <details className="xg-thread-settings">
      <summary><Settings size={16} aria-hidden="true"/> 会話の設定</summary>
      <div className="xg-actions">
        <button onClick={() => show('thread_media', '最近共有された写真・動画', String(args.id))}>共有された写真・動画</button>
        {page?.group && <button onClick={() => open({op:'search',label:'メンバーを追加',args:{
          threadId:args.id,threadTitle:page.title || screen.label,excluded:page.users?.map(person=>person.id),
        }})}>メンバーを追加</button>}
        {typeof page?.messagesMuted === 'boolean' && <button disabled={sending} aria-pressed={page.messagesMuted} onClick={() => {
          const messagesMuted = !page.messagesMuted;
          void action(messagesMuted ? 'mute_thread' : 'unmute_thread', {id:args.id}, () => updateThreadMute('messagesMuted', messagesMuted));
        }}>{page.messagesMuted ? 'メッセージ通知のミュートを解除' : 'メッセージ通知をミュート'}</button>}
        {typeof page?.callsMuted === 'boolean' && <button disabled={sending} aria-pressed={page.callsMuted} onClick={() => {
          const callsMuted = !page.callsMuted;
          void action(callsMuted ? 'mute_calls' : 'unmute_calls', {id:args.id}, () => updateThreadMute('callsMuted', callsMuted));
        }}>{page.callsMuted ? '通話通知のミュートを解除' : '通話通知をミュート'}</button>}
        <button disabled={sending} onClick={() => void action('mark_thread_unread', {id:args.id}, back)}>未読にする</button>
        <button disabled={sending} onClick={() => {
          const title=window.prompt('会話名',page?.title || screen.label);
          if(title?.trim())void action('rename_thread', {id:args.id,title}, () => void load());
        }}>会話名を変更</button>
        <button disabled={sending} onClick={() => {
          if(window.confirm('受信箱からこの会話を非表示にしますか？'))void action('hide_thread', {id:args.id}, back);
        }}>非表示</button>
      </div>
      {page?.group && !!page.users?.length && <details className="xg-thread-members">
        <summary>参加者</summary>
        <ul>{page.users.map(member => <li key={member.id}>
          <button className="xg-person" onClick={() => profile(member)}>
            <Avatar person={member}/><span>@{member.username}</span>
          </button>
          {page.admins?.includes(member.id) && <small>管理者</small>}
        </li>)}</ul>
      </details>}
    </details>}
    <div ref={scroll} className={'xg-scroll' + (screen.op === 'reels' ? ' xg-reels' : '')}>
      {screen.op === 'feed' && storyPeople.length > 0 && <div className="xg-story-strip" aria-label="ストーリー">
        {storyPeople.slice(0, 12).map(person => <button key={person.id} onClick={() => show('story', '@' + person.username, person.id)}><span><Avatar person={person}/></span><small>{person.username}</small></button>)}
      </div>}
      {page?.user && <article className="xg-profile-card">
        <Avatar person={page.user}/><h3>{page.user.name || page.user.username}</h3>
        <p>@{page.user.username}</p><p>{page.user.bio}</p>
        {!!page.user.links?.length && <ul className="xg-profile-links">
          {page.user.links.map((link, index) => <li key={link.id || `${link.url}:${index}`}>
            <a href={link.url} target="_blank" rel="noopener noreferrer">{link.title || link.url}</a>
            {account.user.id === page.user.id && link.id && <button className="xg-shortcut" disabled={sending}
              aria-label={`${link.title || link.url} を削除`}
              onClick={() => {
                if (window.confirm('プロフィールからこのリンクを削除しますか？')) {
                  void action('remove_profile_link', {id:link.id}, () => void load());
                }
              }}>削除</button>}
          </li>)}
        </ul>}
        <div className="xg-actions">
          <button onClick={() => show('followers', 'フォロワー', page.user.id)}>フォロワー {page.user.followers}</button>
          <button onClick={() => show('following', 'フォロー中', page.user.id)}>フォロー中 {page.user.following}</button>
          <button onClick={() => show('highlights', 'ハイライト', page.user.id)}>ハイライト</button>
          <button onClick={() => show('user_reels', 'リール', page.user.id)}>リール</button>
          <button onClick={() => show('tagged', 'タグ付けされた投稿', page.user.id)}>タグ付け</button>
          {!ownProfile && <button onClick={() => show('related_profiles', '関連アカウント', page.user.id)}>関連アカウント</button>}
          <button onClick={() => open({
            op:'share_post_targets', label:'プロフィールをDMで共有', args:{id:page.user.id, kind:'profile'},
          })}>DMで共有</button>
          {account.user.id === page.user.id ? <>
            {page.user.links?.length === 0 && <button disabled={sending} onClick={() => {
              const url = window.prompt('プロフィールに表示するURL（https:// または http://）')?.trim();
              if (url) void action('add_profile_link', {url}, () => void load());
            }}>外部リンクを追加</button>}
            <button disabled={sending} onClick={()=>setPhotos(value=>!value)}>プロフィール写真を変更</button>
            <button onClick={()=>show('story','自分のストーリー',account.user.id)}>自分のストーリー</button>
            <button disabled={sending} onClick={() => {
              if (accountInfo) setAccountInfo(null);
              else void action<AccountInfo>('account_info', {}, result => setAccountInfo(result));
            }}>{accountInfo ? 'アカウント情報を閉じる' : 'アカウント情報'}</button>
            <button onClick={()=>open({op:'archived_stories',label:'アーカイブ済みストーリー'})}>アーカイブ済みストーリー</button>
            <button onClick={()=>open({op:'archived_posts',label:'アーカイブ済みの投稿'})}>アーカイブ済みの投稿</button>
            <button onClick={()=>open({op:'liked',label:'いいねした投稿'})}>いいねした投稿</button>
            <button onClick={() => open({ op: 'saved', label: '保存済み投稿' })}><Bookmark size={16}/> 保存済み</button>
            <button onClick={() => open({op:'collections', label:'コレクション'})}>コレクション</button>
            <button onClick={() => open({op:'follow_requests', label:'フォローリクエスト'})}>フォローリクエスト</button>
            <button onClick={() => open({ op: 'notifications', label: '通知' })}>通知</button>
            <button disabled={sending} onClick={() => {
              const makePrivate=!page.user.private;
              if (window.confirm(makePrivate?'Instagramアカウントを非公開にしますか？':'Instagramアカウントを公開しますか？'))
                void action(makePrivate?'account_private':'account_public', {}, () => void load());
            }}>{page.user.private?'公開にする':'非公開にする'}</button>
            <button disabled={sending} onClick={() => {
              const name = window.prompt('表示名', page.user.name || '');
              if (!name?.trim()) return;
              const bio = window.prompt('自己紹介', page.user.bio || '');
              if (bio !== null) void action<{ user: Person }>('edit_profile', { name, bio }, result => {
                const updated = { ...page, user: { ...page.user, ...result.user } };
                install(updated); void writeCache(account, screen.op, args, updated);
              });
            }}>プロフィール編集</button>
          </> : <>
            <button disabled={sending} onClick={() => {
              const { id, follows, followRequested } = page.user;
              void action<{ follows?: boolean; followRequested?: boolean }>(follows || followRequested ? 'unfollow' : 'follow', {id}, result => {
                if (typeof result.follows === 'boolean') {
                  updateProfileFields({follows:result.follows, followRequested:result.followRequested});
                } else void load();
              });
            }}>{page.user.followRequested ? 'フォローリクエストを取り消す' : page.user.follows ? 'フォロー解除' : 'フォロー'}</button>
            <button disabled={sending} onClick={() => {
              const blocked=page.user.blocked;
              if (window.confirm(blocked?'このアカウントのブロックを解除しますか？':'このアカウントをブロックしますか？'))
                void action(blocked?'unblock_user':'block_user', {id:page.user.id}, () => void load());
            }}>{page.user.blocked?'ブロック解除':'ブロック'}</button>
            <button disabled={sending} onClick={() => show('new_chat', '@' + page.user.username, page.user.id)}>メッセージ</button>
            {typeof page.user.closeFriend==='boolean' && <button disabled={sending} aria-pressed={page.user.closeFriend} onClick={() => {
              const next=!page.user.closeFriend;
              void action(next?'close_add':'close_remove',{id:page.user.id},()=>updateProfileFields({closeFriend:next}));
            }}>{page.user.closeFriend?'親しい友達から削除':'親しい友達に追加'}</button>}
            {page.user.follows && <>
              <details className="xg-profile-notifications">
                <summary>このアカウントの通知</summary>
                <form onSubmit={event => {
                  event.preventDefault();
                  const values = new FormData(event.currentTarget);
                  const kind = String(values.get('kind'));
                  const enabled = values.get('enabled') === 'on';
                  setNotificationUpdate('');
                  void action('profile_notifications', {id:page.user.id, kind, enabled}, () => {
                    setNotificationUpdate(enabled ? '通知をオンにしました。' : '通知をオフにしました。');
                  });
                }}>
                  <span><label htmlFor="xg-notification-kind">通知の種類</label> <select id="xg-notification-kind" name="kind">
                    <option value="posts">投稿</option><option value="stories">ストーリー</option>
                    <option value="reels">リール</option><option value="videos">動画</option>
                  </select></span>
                  <span><label htmlFor="xg-notification-enabled">変更内容</label> <select id="xg-notification-enabled" name="enabled" defaultValue="" required>
                    <option value="" disabled>選択</option><option value="on">オン</option><option value="off">オフ</option>
                  </select></span>
                  <button type="submit" disabled={sending}>保存</button>
                </form>
                {notificationUpdate && <p role="status">{notificationUpdate}</p>}
              </details>
              {typeof page.user.postsMuted==='boolean' && <button disabled={sending} aria-pressed={page.user.postsMuted} onClick={() => {
                const next=!page.user.postsMuted;
                void action(next?'mute_posts':'unmute_posts',{id:page.user.id},()=>updateProfileFields({postsMuted:next}));
              }}>{page.user.postsMuted?'投稿のミュートを解除':'投稿をミュート'}</button>}
              {typeof page.user.storiesMuted==='boolean' && <button disabled={sending} aria-pressed={page.user.storiesMuted} onClick={() => {
                const next=!page.user.storiesMuted;
                void action(next?'mute_stories':'unmute_stories',{id:page.user.id},()=>updateProfileFields({storiesMuted:next}));
              }}>{page.user.storiesMuted?'ストーリーのミュートを解除':'ストーリーをミュート'}</button>}
            </>}
          </>}
        </div>
        {ownProfile && accountInfo && <dl className="xg-account-info">
          <div><dt>認証バッジ</dt><dd>{accountInfo.verified ? 'あり' : 'なし'}</dd></div>
          <div><dt>ビジネスアカウント</dt><dd>{accountInfo.business ? 'はい' : 'いいえ'}</dd></div>
          <div><dt>メールアドレス</dt><dd>{accountInfo.hasEmail ? '登録済み' : '未登録'}</dd></div>
          <div><dt>電話番号</dt><dd>{accountInfo.hasPhone ? '登録済み' : '未登録'}</dd></div>
        </dl>}
      </article>}
      {thread && !!page?.cursor && <button className="xg-more" disabled={busy} onClick={() => void load(true)}>以前のメッセージ</button>}
      {content()}
      {enabled && page && !page.items.length && !busy && <p className="xg-empty">表示するデータがありません。</p>}
      {!thread && !!page?.cursor && <button className="xg-more" disabled={busy} onClick={() => void load(true)}>{busy ? '読み込み中…' : '続きを表示'}</button>}
    </div>
    {scheduledNotice && <p className="xg-shortcut" role="status">{scheduledNotice}</p>}
    {photos && <form className="xg-compose" onSubmit={upload}>
      <input name="photos" type="file" accept={singlePhoto ? 'image/jpeg,image/png,image/webp' : thread ? 'image/jpeg,image/png,image/webp,video/mp4,audio/mp4,audio/x-m4a,.m4a' : screen.op === 'reels' ? 'video/mp4' : 'image/jpeg,image/png,image/webp,video/mp4'} multiple={screen.op === 'feed'} required aria-label={ownProfile ? 'プロフィール写真を選択' : ownHighlight ? 'カバー写真を選択' : thread ? '写真・動画・音声を選択' : '写真または動画を選択'} onChange={event => {
        if (screen.op !== 'stories') return;
        const file = event.currentTarget.files?.[0];
        setStoryPhotoSelected(!!file && !/\.mp4$/i.test(file.name) && file.type !== 'video/mp4');
      }}/>
      {!thread && !singlePhoto && <input name="caption" maxLength={2200} placeholder="キャプション" aria-label="キャプション"/>}
      {screen.op === 'feed' && <details>
        <summary>投稿を予約</summary>
        <label htmlFor="xg-post-schedule">予約日時（端末の時刻）</label>{' '}
        <input id="xg-post-schedule" name="scheduleAt" type="datetime-local"/>
      </details>}
      {['feed', 'reels'].includes(screen.op) && <input name="taggedUsername" maxLength={31}
        placeholder="@タグ付けするユーザー（任意）" aria-label="タグ付けするユーザー"/>}
      {screen.op === 'stories' && <>
        {storyPhotoSelected && <div>
          <label htmlFor="xg-story-resize">写真の表示</label>{' '}
          <select id="xg-story-resize" name="storyResizeMode">
            <option value="fill">画面いっぱい</option>
            <option value="fit">全体を収める</option>
          </select>
        </div>}
        <input name="sharedPostUrl" type="url" maxLength={2048} placeholder="共有する投稿のリンク（任意）" aria-label="ストーリーで共有する投稿"/>
        <input name="storyLink" type="url" maxLength={2048} placeholder="リンク（任意）" aria-label="ストーリーに付けるリンク"/>
        <input name="storyMention" maxLength={31} placeholder="@ユーザー名（任意）" aria-label="ストーリーのメンション"/>
        <input name="storyHashtag" maxLength={100} placeholder="#ハッシュタグ（任意）" aria-label="ストーリーのハッシュタグ"/>
        <details>
          <summary>投票を追加</summary>
          <input name="pollQuestion" maxLength={80} placeholder="質問" aria-label="投票の質問"/>
          <input name="pollFirst" maxLength={40} placeholder="選択肢 1" aria-label="投票の選択肢 1"/>
          <input name="pollSecond" maxLength={40} placeholder="選択肢 2" aria-label="投票の選択肢 2"/>
        </details>
      </>}
      {['feed', 'stories', 'reels'].includes(screen.op) && (postPlace ? <div className="xg-actions">
        <span><MapPin size={14} aria-hidden="true"/> {postPlace.title}</span>
        <button type="button" disabled={sending} onClick={() => { setPostPlace(null); setPlaceResults(null); }}>場所タグを外す</button>
      </div> : placeSearch(place => {
        setPostPlace(place);
        resetPlaceSearch();
      }))}
      <div><button type="submit" disabled={sending || preparingUpload}>{preparingUpload ? '処理中…' : singlePhoto ? '変更を保存' : thread ? '添付を送信' : '投稿'}</button> <button type="button" disabled={sending || preparingUpload} onClick={() => setPhotos(false)}>閉じる</button></div>
    </form>}
    {(thread || newChat || ['comments', 'comment_replies', 'notes'].includes(screen.op)) && <form className="xg-compose" onSubmit={send}>
      {thread && !photos && <button type="button" className="xg-shortcut" onClick={() => setPhotos(true)}>写真・動画・音声を添付</button>}
      {reply && <div><span>返信先 {reply.text || '添付メディア'}</span> <button type="button" onClick={() => setReply(null)}>解除</button></div>}
      <label className="xg-composer-row"><input value={draft} onChange={event => setDraft(event.target.value)} aria-label="本文"
        placeholder={thread || newChat ? 'メッセージを入力' : screen.op === 'notes' ? 'ノートを入力' : screen.op === 'comment_replies' ? '返信を入力' : 'コメントを入力'}
        maxLength={screen.op === 'notes' ? 60 : 2000} /><button disabled={sending || !draft.trim()} type="submit">{sending ? '送信中…' : '送信'}</button></label>
    </form>}
  </section>;
}

const scrollPositions = new Map<string, number>();
function readPreference(key: string, fallback: string) {
  try { return localStorage.getItem('xerogram-' + key) || fallback; } catch { return fallback; }
}
function writePreference(key: string, value: string) {
  try { localStorage.setItem('xerogram-' + key, value); } catch { /* Private mode can disable storage. */ }
}

export default function Xerogram() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [slot, setSlot] = useState(() => readPreference('slot', 'a'));
  const [theme, setTheme] = useState(() => readPreference('theme', 'auto'));
  const [stack, setStack] = useState([start]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [verification, setVerification] = useState(false);
  const [passwordRequired, setPasswordRequired] = useState(true);
  const [loginName, setLoginName] = useState('');
  const [settings, setSettings] = useState(false);
  const [storageStatus, setStorageStatus] = useState('');
  const shell = useRef<HTMLDivElement>(null);
  const account = accounts.find(value => value.slot === slot) || accounts[0];
  const screen = stack.at(-1);
  const selected = stack[0]?.op;
  const dmLayout = screen.op === 'inbox' || screen.op === 'thread' && selected === 'inbox';
  function open(view: Screen) {
    setStack(previous => view.op === 'thread' && previous[0].op === 'inbox' ? [previous[0], view] : [...previous, view]);
  }
  function back() { setStack(previous => previous.length > 1 ? previous.slice(0, -1) : [start]); }

  async function status(preferred?: string) {
    const data = await request<{accounts: Account[]}>('status', {}, true);
    setAccounts(data.accounts);
    const selected = data.accounts.find(value => value.slot === preferred)?.slot;
    if (selected) { setSlot(selected); writePreference('slot', selected); }
  }
  useEffect(() => {
    let live = true;
    status().catch(error => { if (live) setError(describe(error)); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    const viewport = window.visualViewport;
    const measure = () => shell.current?.style.setProperty('--xg-height', (viewport?.height || window.innerHeight) + 'px');
    measure();
    viewport?.addEventListener('resize', measure);
    return () => viewport?.removeEventListener('resize', measure);
  }, []);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const username = String(values.get('username') || '').trim();
    const password = String(values.get('password') || '');
    const code = String(values.get('code') || '').replace(/[\s-]/g, '');
    if (verification && !/^(?:[0-9]{6}|[0-9]{8})$/.test(code)) {
      setError('認証コードは6桁または8桁の数字を入力してください。');
      form.querySelector<HTMLInputElement>('[name="code"]')?.focus();
      return;
    }
    form.reset();
    setLoginName(username);
    setConnecting(true);
    setBusy(true);
    setError('');
    try {
      const result = await request<{ slot: string }>('login', { username, password, code });
      await status(result.slot);
      setStack([start]);
      setConnecting(false);
      setVerification(false);
    } catch (error) {
      if (error instanceof XerogramError) {
        if (error.code === 'TWO_FACTOR' || error.code === 'VERIFY_REJECTED') {
          setVerification(true);
          setPasswordRequired(error.passwordRequired);
        } else if (error.code === 'VERIFY_EXPIRED') {
          setVerification(false);
        }
      }
      setError(describe(error));
    } finally { setBusy(false); }
  }

  function connectAccount(username = '') {
    setConnecting(true);
    setSettings(false);
    setVerification(false);
    setLoginName(username);
    setError('');
  }

  function switchAccount(target: string) {
    setSlot(target);
    writePreference('slot', target);
    setStack([start]);
    setConnecting(false);
    setSettings(false);
    setStorageStatus('');
    setError('');
  }

  async function logout() {
    if (!account) return;
    setBusy(true); setError('');
    try {
      const result = await request<{instagramLoggedOut?: boolean}>('logout', { slot: account.slot });
      setAccounts(previous => previous.filter(value => value.slot !== account.slot));
      setStack([start]); setSettings(false);
      await clearCache(account);
      if (result.instagramLoggedOut === false) {
        setError('このブラウザで接続を解除しました。Instagram側のログアウトは確認できませんでした。');
      }
    } catch (error) { setError(describe(error)); }
    finally { setBusy(false); }
  }

  return <div className="xg-shell" data-theme={theme} ref={shell}>
    <aside className="xg-rail">
      <div className="xg-brand"><AppIcon/><span>Xerogram</span></div>
      <nav aria-label="Xerogram">
        {tabs.map(([op, label, Icon], index) => <div key={op}>
          <button type="button" aria-current={selected === op && !settings ? 'page' : undefined} disabled={!account || connecting} onClick={() => {
            setSettings(false); setStack([{ op, label, args: op === 'profile' ? { id: account.user.id } : undefined }]);
          }}><Icon size={21}/><span>{label}</span></button>
          {index === 0 && <div className="xg-picker-desktop"><AppPicker current="xerogram" /></div>}
        </div>)}
      </nav>
      {account && <button type="button" className="xg-rail-account" onClick={() => {
        setSettings(false); setStack([{op:'profile', label:'マイページ', args:{id:account.user.id}}]);
      }}>
        <Avatar person={account.user}/><span>@{account.user.username}</span>
      </button>}
      <button type="button" className="xg-settings-button" onClick={() => setSettings(!settings)} aria-label="設定"><Settings size={20}/><span>設定</span></button>
    </aside>
    <main className="xg-main" data-screen={screen.op}>
      <header className="xg-mobile">
        <strong><AppIcon/>Xerogram</strong><AppPicker current="xerogram"/><button onClick={() => setSettings(!settings)} aria-label="設定"><Settings size={19}/></button>
      </header>
      {error && <p className="xg-error xg-global-error" role="alert">{error}</p>}
      {busy && !account && !connecting && <div className="xg-skeleton" role="status" aria-label="接続確認中" />}
      {settings ? <div className="xg-panel">
        <h2>設定</h2>
        <label>外観 <select value={theme} onChange={event => {
          setTheme(event.target.value); writePreference('theme', event.target.value);
        }}><option value="auto">端末の設定に合わせる</option><option value="light">ライト</option><option value="dark">ダーク</option></select></label>
        {account && <>
          <label>アカウント <select value={account.slot} onChange={event => switchAccount(event.target.value)}>
            {accounts.map(value => <option value={value.slot} key={value.slot}>@{value.user.username}</option>)}
          </select></label>
          <button onClick={() => connectAccount()}>アカウントを追加・再接続</button>
          <button onClick={() => void navigator.storage?.estimate().then(data => setStorageStatus('このサイトの使用量 ' + Math.round((data.usage || 0) / (1024 * 1024)) + ' MB')).catch(() => setStorageStatus('使用量を取得できませんでした。'))}>端末の使用量を確認</button>
          <button onClick={() => {
            void clearCache(account).then(() => { scrollPositions.clear(); setStorageStatus('このアカウントのキャッシュを削除しました。'); }).catch(error => setStorageStatus(describe(error)));
          }}>キャッシュを削除</button>
          {storageStatus && <p role="status">{storageStatus}</p>}
          <button disabled={busy} onClick={() => void logout()}>Instagramからログアウト</button>
        </>}
      </div> : (connecting || (!account && !busy)) ? <div className="xg-connect"><form className="xg-panel xg-login" onSubmit={login}>
        <div className="xg-connect-heading"><AppIcon/><h2>Instagramに接続</h2></div>
        <label>ユーザー名<input key={loginName} name="username" autoComplete="username" defaultValue={loginName} readOnly={verification} maxLength={30} required/></label>
        {(!verification || passwordRequired) && <label>パスワード<input name="password" type="password" autoComplete="current-password" required/></label>}
        {verification && <label>認証コード<input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={16} required/></label>}
        <button type="submit" disabled={busy}>{busy ? '接続中…' : verification ? '認証コードを確認' : '接続'}</button>
        {verification && <button type="button" disabled={busy} onClick={() => {setVerification(false); setError('');}}>ログインからやり直す</button>}
        <Link className="xg-guest-link" to="/xerogram/guest">ログインせず公開投稿・リールを見る</Link>
        {account && <button type="button" onClick={() => { setConnecting(false); setError(''); }}>戻る</button>}
      </form></div> : account && (dmLayout ? <div className="xg-dm-layout" data-thread={screen.op === 'thread'}>
        <Section key={account.slot + '-inbox'} account={account} screen={stack[0]} back={back} open={open} reconnect={connectAccount} activeThread={screen.op === 'thread' ? String(screen.args?.id) : undefined}/>
        {screen.op === 'thread'
          ? <Section key={account.slot + String(screen.args?.id)} account={account} screen={screen} back={back} open={open} reconnect={connectAccount}/>
          : <div className="xg-dm-placeholder"><Send size={30}/><h2>メッセージ</h2><p>会話を選ぶとここに表示されます。</p></div>}
      </div> : <Section key={account.slot + account.user.id + JSON.stringify(screen)} account={account} screen={screen} back={back} open={open} reconnect={connectAccount}/>)}
    </main>
  </div>;
}
