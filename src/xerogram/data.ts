import { createStore, del, delMany, get, keys, set } from 'idb-keyval';

export type Person = { id: string; username: string; name?: string; avatar?: string; bio?: string; links?: {id?: string; url: string; title?: string}[]; followers?: number; following?: number; follows?: boolean; followRequested?: boolean; blocked?: boolean; closeFriend?: boolean; postsMuted?: boolean; storiesMuted?: boolean; private?: boolean };
export type Account = { slot: string; user: Person; cache: string };
export type Place = { id: string; title: string; detail?: string };
export type Asset = { image?: string; video?: string };
export type Post = Asset & { id: string; pk: string; publishedAt?: string | null; code?: string | null; product?: string; music?: { id?: string; title?: string; artist?: string; original: boolean }; user?: Person; caption?: string; taggedPeople?: Person[]; storyLinks?: string[]; storyHashtags?: string[]; storySharedPosts?: string[]; storyPolls?: {id: string; question: string; choices: string[]; canVote: boolean}[]; place?: Place; liked?: boolean; saved?: boolean; likes?: number; items?: Asset[]; expires?: string };
export type Message = Asset & { id: string; audio?: string; link?: { url: string; title?: string }; user: string; text?: string; type?: string; revision?: string; date: string; reply?: string; shared?: Post; reactions?: { user: string; emoji: string }[] };
export type Thread = { id: string; title: string; group?: boolean; unread?: boolean; preview?: string; person?: Person };
export type TextRow = { id: string; text: string; unread?: boolean; user?: Person; liked?: boolean; likes?: number };
export type Page = { items: unknown[]; cursor: string; title?: string; coverImage?: string; group?: boolean; callsMuted?: boolean; messagesMuted?: boolean; user?: Person; users?: Person[]; admins?: string[]; seen?: Record<string, string>; order?: string[] };
export type Args = Record<string, unknown>;

const errors: Record<string, string> = {
  SITE_LOGIN: 'XeroxYTにログインしてください。',
  SITE_UNAVAILABLE: 'XeroxYTの認証サーバーに接続できません。',
  UNCONFIGURED: 'この環境ではXerogramのAPIが設定されていません。',
  ORIGIN: 'このページからAPIに接続できません。',
  TWO_FACTOR: 'Instagramの二段階認証コードを入力してください。',
  VERIFY_EXPIRED: '認証の有効期限が切れました。ログインからやり直してください。',
  VERIFY_REJECTED: '認証コードを確認できませんでした。最新のコードを入力してください。',
  LOGIN_FAILED: 'Instagramへのログインに失敗しました。入力内容を確認してください。',
  IG_SESSION: 'Instagramのセッションが切れました。アカウントを接続し直してください。',
  ACCOUNT_LIMIT: 'この端末で接続できるのは3アカウントまでです。',
  CHALLENGE: 'Instagram公式アプリで本人確認を完了してから接続し直してください。',
  RATE_LIMIT: 'アクセスが集中しています。時間をおいてから操作してください。',
  STORY_UNAVAILABLE: 'ストーリーを表示できません。期限が切れたか、閲覧できないストーリーです。',
  NOT_FOUND: '指定されたコンテンツやアカウントが見つかりません。削除されたか、閲覧できない可能性があります。',
  INPUT: '入力内容を確認してください。',
  PROFILE_LINK_EXISTS: 'プロフィールにリンクが登録されています。ページを更新してください。',
  SCHEDULE_INPUT: '予約日時は現在より後の日時を指定してください。',
  STORY_POLL_INPUT: '投票の質問と、異なる2つの選択肢を入力してください。',
  STORY_LINK_INPUT: 'ストーリーに付けるリンクは、https:// または http:// で始まるURLを入力してください。',
  AUDIO_INPUT: '2.7 MB以下のM4A音声（AAC）を選択してください。',
  VIDEO_INPUT: '60秒以内・2.7 MB以下のMP4（H.264推奨）を選択してください。',
  SESSION_SIZE: 'このアカウントのセッションを端末に保存できませんでした。',
  REPLY_UNAVAILABLE: '返信先のメッセージを取得できませんでした。',
  IG_CLIENT_UPGRADE: 'InstagramがXerogramのログイン方式を拒否しました。現在の接続ライブラリでは認証を続けられません。',
  IG_LOGIN_UPSTREAM: 'Instagramの認証APIに接続できませんでした。少し時間をおいてからお試しください。',
  INTERNAL: 'Xerogramのサーバーでエラーが発生しました。',
  API_UNAVAILABLE: 'XerogramのAPIに接続できませんでした。',
  API_TIMEOUT: 'XerogramのAPIから時間内に応答がありませんでした。',
  UPSTREAM: 'Instagramとの通信に失敗しました。時間をおいてお試しください。',
};

export class XerogramError extends Error {
  constructor(public code: string, public passwordRequired = true, retryAfter?: number) {
    super(code === 'RATE_LIMIT' && retryAfter
      ? `リクエストが多すぎます。あと約${retryAfter}秒おいてから操作してください。`
      : errors[code] || 'サーバーに接続できませんでした。');
  }
}

const pending = new Map<string, Promise<unknown>>();
let active = 0;
const blockedUntil = {all: 0, login: 0, upload: 0};
const uploadOperations = new Set([
  'upload_post', 'upload_album', 'upload_story', 'send_photo', 'change_avatar', 'change_highlight_cover',
  'upload_video', 'upload_reel', 'upload_story_video', 'send_video', 'send_voice',
]);
const queue: (() => void)[] = [];

export function request<T>(op: string, args: Args = {}, dedupe = false): Promise<T> {
  const body = JSON.stringify({ op, ...args });
  if (dedupe && pending.has(body)) return pending.get(body) as Promise<T>;
  const run = new Promise<void>(resolve => {
    if (active < 2) { active++; resolve(); }
    else queue.push(resolve);
  }).then(async () => {
    const scope = op === 'login' ? 'login' : uploadOperations.has(op) ? 'upload' : 'all';
    const remaining = Math.ceil((Math.max(blockedUntil.all, blockedUntil[scope]) - Date.now()) / 1000);
    if (remaining > 0 && op !== 'status' && op !== 'logout') throw new XerogramError('RATE_LIMIT', true, remaining);
    if (!navigator.onLine) throw new Error('オフラインです。保存済みのデータを表示できます。');
    const timeout = AbortSignal.timeout(45000);
    const response = await fetch('/api/xerogram', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body, signal: timeout,
    }).catch(() => {
      throw new XerogramError(timeout.aborted ? 'API_TIMEOUT' : 'API_UNAVAILABLE');
    });
    const data = await response.json().catch(() => null);
    if (response.status === 429) {
      const delay = Number(response.headers.get('Retry-After'));
      const retryAfter = Number.isSafeInteger(delay) && delay > 0 ? Math.min(delay, 86400) : 60;
      const retryScope = data?.retryScope === 'login' ? 'login' : data?.retryScope === 'upload' ? 'upload' : 'all';
      blockedUntil[retryScope] = Math.max(blockedUntil[retryScope], Date.now() + 1000 * retryAfter);
      throw new XerogramError('RATE_LIMIT', true, retryAfter);
    }
    if (!response.ok || !data) {
      const apiError = response.status === 504 || timeout.aborted ? 'API_TIMEOUT' : 'API_UNAVAILABLE';
      throw new XerogramError(data?.error || apiError, data?.passwordRequired !== false);
    }
    return data as T;
  }).finally(() => {
    const next = queue.shift();
    if (next) next();
    else active--;
    if (dedupe) pending.delete(body);
  });
  if (dedupe) pending.set(body, run);
  return run;
}

const store = createStore('xerogram-local-v1', 'cache');
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const accountKeys = new WeakMap<Account, Promise<{ prefix: string; key: CryptoKey }>>();

const cacheMutations = new Map<string, Promise<void>>();

function mutateCache(account: Account, operation: () => Promise<void>) {
  const previous = cacheMutations.get(account.cache) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(operation).finally(() => {
    if (cacheMutations.get(account.cache) === next) cacheMutations.delete(account.cache);
  });
  cacheMutations.set(account.cache, next);
  return next;
}

function accountKey(account: Account) {
  let entry = accountKeys.get(account);
  if (!entry) {
    const raw = Uint8Array.from(atob(account.cache.replaceAll('-', '+').replaceAll('_', '/') + '='), c => c.charCodeAt(0));
    entry = Promise.all([crypto.subtle.digest('SHA-256', raw), crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])])
      .then(([hash, key]) => ({ prefix: Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join(''), key }));
    accountKeys.set(account, entry);
  }
  return entry;
}

async function pageKey(op: string, args: Args) {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify([op, args])));
  return '|' + Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
}

export async function readCache(account: Account, op: string, args: Args): Promise<{page: Page; savedAt: number} | null> {
  try {
    const { prefix, key } = await accountKey(account);
    const name = prefix + await pageKey(op, args);
    const entry = await get<{ iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer; savedAt?: number }>(name, store);
    if (!entry) return null;
    const json = decoder.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: entry.iv, additionalData: encoder.encode(name) }, key, entry.data));
    return {page:JSON.parse(json) as Page, savedAt:entry.savedAt || 0};
  } catch { return null; }
}

export async function writeCache(account: Account, op: string, args: Args, page: Page) {
  try {
    await mutateCache(account, async () => {
      const { prefix, key } = await accountKey(account);
      const name = prefix + await pageKey(op, args);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(name) }, key, encoder.encode(JSON.stringify(page)));
      await set(name, { iv, data, savedAt:Date.now() }, store);
    });
  } catch { /* The current view remains usable when quota or storage is unavailable. */ }
}

export async function forgetPage(account: Account, op: string, args: Args) {
  try {
    await mutateCache(account, async () => {
      const { prefix } = await accountKey(account);
      await del(prefix + await pageKey(op, args), store);
    });
  } catch { /* IndexedDB may be unavailable. */ }
}

export function clearCache(account: Account) {
  return mutateCache(account, async () => {
    const { prefix } = await accountKey(account);
    const accountEntries = (await keys(store)).filter(key => String(key).startsWith(prefix));
    await delMany(accountEntries, store);
  });
}

export function mergePage(previous: Page | null, incoming: Page, older: boolean): Page {
  if (!older || !previous) return incoming;
  const indexed = new Map(previous.items.map(item => [(item as { id: string }).id, item]));
  for (const item of incoming.items) {
    const id = (item as { id: string }).id;
    if (!indexed.has(id)) indexed.set(id, item);
  }
  const user = incoming.user?.id === previous.user?.id && incoming.user
    ? {...previous.user, ...incoming.user}
    : incoming.user;
  return { ...incoming, user, items: [...indexed.values()] };
}

export function reconcileThread(previous: Page | null, incoming: Page): Page {
  const latest = incoming.items as Message[];
  if (!previous || !incoming.cursor || !latest.length) return incoming;
  const boundary = latest.at(-1)!;
  const prior = previous.items as Message[];
  const index = prior.findIndex(item => item.id === boundary.id);
  const older = index >= 0 ? prior.slice(index + 1) : prior.filter(item => Date.parse(item.date) < Date.parse(boundary.date));
  const current = new Set(latest.map(item => item.id));
  return { ...incoming, items: [...latest, ...older.filter(item => !current.has(item.id))] };
}

export function restoreThreadDelta(previous: Page | null, incoming: Page): Page {
  if (!incoming.order) return incoming;
  const old = new Map((previous?.items as Message[] || []).map(item => [item.id, item]));
  const updated = new Map((incoming.items as Message[]).map(item => [item.id, item]));
  return { ...incoming, items: incoming.order.map(id => updated.get(id) || old.get(id)).filter(Boolean) };
}
