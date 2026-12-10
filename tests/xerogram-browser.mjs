import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

await access(new URL('../dist/index.html', import.meta.url));
const fixture = fileURLToPath(new URL('./xerogram_browser_server.py', import.meta.url));
const server = spawn(process.env.XEROGRAM_PYTHON || 'python', [fixture], {
  stdio: ['ignore', 'pipe', 'inherit'],
});
const output = createInterface({ input: server.stdout });
let browser;

try {
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The Xerogram fixture server did not start.')), 15000);
    const fail = error => {
      clearTimeout(timer);
      reject(error);
    };
    server.once('error', fail);
    server.once('exit', code => fail(new Error('The Xerogram fixture server exited with code ' + code)));
    output.on('line', line => {
      const match = line.match(/^XEROGRAM_FIXTURE_PORT=([0-9]+)$/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
  });
  const origin = 'https://127.0.0.1:' + port;
  browser = await chromium.launch({
    executablePath: process.env.XEROGRAM_BROWSER_EXECUTABLE,
    args: ['--ignore-certificate-errors'],
  });
  const context = await browser.newContext({ timezoneId: 'Asia/Tokyo' });
  const bootstrap = await context.newPage();
  await context.addCookies([{
    name: '__Host-xy_session',
    value: 'a'.repeat(64),
    url: origin + '/',
    secure: true,
    httpOnly: true,
    sameSite: 'Lax',
  }]);
  await context.addInitScript(() => {
    window.__XEROX_ACCOUNT_HANDOFF__ = {
      savedAt: Date.now(),
      user: { id: 'test', username: 'test', termsAccepted: true },
    };
  });
  const endpoint = origin + '/api/xerogram';
  const cookieName = '__Secure-xerogram-a';
  const cookie = async () => (await context.cookies(endpoint)).find(item => item.name === cookieName);

  await bootstrap.addInitScript(() => {
    sessionStorage.setItem('fixture-navigation-count',
      String(Number(sessionStorage.getItem('fixture-navigation-count')) + 1));
  });
  await bootstrap.goto(origin + '/xerogram', { waitUntil: 'domcontentloaded' });
  await bootstrap.waitForFunction(() => navigator.serviceWorker?.controller?.state === 'activated');
  assert.equal(await bootstrap.evaluate(() => sessionStorage.getItem('fixture-navigation-count')), '1');
  const page = await context.newPage();
  await page.goto(origin + '/xerogram', { waitUntil: 'domcontentloaded' });
  await bootstrap.close();
  await page.getByLabel('ユーザー名', { exact: true }).fill('sample');
  await page.getByLabel('パスワード', { exact: true }).fill('fixture-only');
  await page.getByRole('button', { name: '接続', exact: true }).click();

  const post = page.getByText('Real API fixture item', { exact: true });
  await post.waitFor();
  const session = await cookie();
  assert.ok(session?.secure && session.httpOnly);
  assert.equal(session.sameSite, 'Strict');
  assert.equal(session.path, '/api/xerogram');
  assert.ok(!session.value.includes('fixture-only'));

  const restored = page.waitForResponse(response =>
    response.url() === endpoint && response.request().postDataJSON()?.op === 'status');
  await page.reload({ waitUntil: 'domcontentloaded' });
  const status = await restored;
  assert.equal(status.status(), 200);
  assert.match(status.headers()['cache-control'], /(?:^|, )no-store(?:$|,)/);
  const precache = await page.evaluate(async () => {
    const names = await caches.keys();
    const entries = await Promise.all(names.map(async name => (await caches.open(name)).keys()));
    return entries.flat().map(request => new URL(request.url).pathname);
  });
  assert.ok(precache.includes('/index.html'));
  assert.ok(!precache.some(path => path.startsWith('/api/')));

  assert.equal((await status.json()).accounts[0]?.user.id, '33');
  await post.waitFor();
  await page.getByRole('button', { name: '設定', exact: true }).first().click();
  await page.getByRole('button', { name: 'Instagramからログアウト', exact: true }).click();
  await page.getByRole('heading', { name: 'Instagramに接続', exact: true }).waitFor();
  assert.equal(await cookie(), undefined);
  const username = page.getByLabel('ユーザー名', { exact: true });
  const password = page.getByLabel('パスワード', { exact: true });
  const code = page.getByLabel('認証コード', { exact: true });
  await username.fill('sample_2fa');
  await password.fill('fixture-only');
  await page.getByRole('button', {name: '接続', exact: true}).click();
  await code.waitFor();
  assert.equal(await username.inputValue(), 'sample_2fa');
  const pendingCookie = async () => (await page.context().cookies(endpoint))
    .find(item => item.name === '__Secure-xerogram-verify');
  assert.ok((await pendingCookie())?.httpOnly);
  assert.equal(await cookie(), undefined);

  const confirm = page.getByRole('button', { name: '認証コードを確認', exact: true });
  await password.fill('fixture-only');
  await code.fill('000000');
  await confirm.click();
  await page.getByText('認証コードを確認できませんでした。最新のコードを入力してください。', { exact: true }).waitFor();
  assert.ok(await pendingCookie());

  await password.fill('fixture-only');
  await code.fill('123-456');
  await confirm.click();
  await post.waitFor();
  assert.ok(await cookie());
  assert.equal(await pendingCookie(), undefined);
  await page.getByRole('button', { name: '投稿を作成', exact: true }).click();
  const fixturePhoto = {
    name: 'fixture.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAFElEQVR4nGO0qTjxnwEKmGAMEA0AOUwCf0rN9a4AAAAASUVORK5CYII=', 'base64'),
  };
  const mediaPicker = page.getByLabel('写真または動画を選択', { exact: true });
  await mediaPicker.setInputFiles(fixturePhoto);
  await page.getByLabel('キャプション', { exact: true }).fill('Integration test photo');
  const upload = page.waitForResponse(response =>
    response.url() === endpoint && response.request().postDataJSON()?.op === 'upload_post');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '投稿', exact: true }).click();
  const uploadResponse = await upload;
  assert.equal(uploadResponse.status(), 200);
  assert.equal((await uploadResponse.json()).id, '78_33');
  await page.getByText('Integration test photo', { exact: true }).waitFor();
  await page.getByRole('button', { name: '投稿を作成', exact: true }).click();
  await mediaPicker.setInputFiles([fixturePhoto, {
    name: 'fixture.mp4',
    mimeType: 'video/mp4',
    buffer: await readFile(new URL('./fixtures/xerogram-sample.mp4', import.meta.url)),
  }]);
  await page.getByLabel('キャプション', { exact: true }).fill('Scheduled mixed album');
  await page.getByText('投稿を予約', { exact: true }).click();
  const date = await page.evaluate(() => {
    const local = new Date(Date.now() + 60 * 60 * 1000);
    return new Date(local.getTime() - local.getTimezoneOffset() * 60 * 1000).toISOString().slice(0, 16);
  });
  await page.getByLabel('予約日時（端末の時刻）', { exact: true }).fill(date);
  const scheduled = page.waitForResponse(response =>
    response.url() === endpoint && response.request().postDataJSON()?.op === 'upload_album');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '投稿', exact: true }).click();
  const scheduledResponse = await scheduled;
  assert.equal(scheduledResponse.status(), 200);
  assert.deepEqual(await scheduledResponse.json(), { scheduled: true });
  await page.getByText('投稿を予約しました。', { exact: true }).waitFor();
  assert.equal(await page.getByText('Scheduled mixed album', { exact: true }).count(), 0);
  await page.getByRole('button', { name: 'DM', exact: true }).first().click();
  await page.getByRole('button', { name: /Fixture conversation/ }).click();
  await page.getByText('Fixture incoming message', { exact: true }).waitFor();
  const conversationSettings = page.getByText('会話の設定', { exact: true });
  await conversationSettings.click();
  await page.getByText('参加者', { exact: true }).click();
  await page.getByRole('button', { name: '@sample_contact', exact: true }).waitFor();
  await page.getByText('管理者', { exact: true }).waitFor();
  await conversationSettings.click();
  await page.getByRole('button', { name: '返信', exact: true }).click();
  await page.getByPlaceholder('メッセージを入力', { exact: true }).fill('Fixture reply');
  const sent = page.waitForResponse(response =>
    response.url() === endpoint && response.request().postDataJSON()?.op === 'send');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  const sendResponse = await sent;
  assert.equal(sendResponse.status(), 200);
  assert.equal((await sendResponse.json()).id, '8');
  await page.getByText('Fixture reply', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'マイページ', exact: true }).first().click();
  await page.getByRole('button', { name: '通知', exact: true }).click();
  const unread = page.getByRole('img', { name: '未読', exact: true });
  await unread.waitFor();
  assert.equal(await unread.count(), 1);
  const markSeen = page.getByRole('button', { name: 'すべて既読にする', exact: true });
  const marked = page.waitForResponse(response =>
    response.url() === endpoint && response.request().postDataJSON()?.op === 'mark_notifications_seen');
  await markSeen.click();
  assert.equal((await marked).status(), 200);
  await unread.waitFor({ state: 'detached' });
  await markSeen.waitFor({ state: 'detached' });
  await page.getByText('Fixture notification', { exact: true }).waitFor();
  const updateStatus = await page.evaluate(async () =>
    (await fetch('/__fixture__/update-worker', { method: 'POST' })).status);
  assert.equal(updateStatus, 200);
  const refreshed = page.waitForEvent('framenavigated', {
    predicate: frame => frame === page.mainFrame(),
    timeout: 15000,
  });
  await Promise.all([refreshed, page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    await registration.update();
  })]);
  await post.waitFor();
  assert.ok(await cookie());
  const settingsButton = page.getByRole('button', { name: '設定', exact: true }).first();
  await settingsButton.click();
  await page.getByRole('button', { name: 'アカウントを追加・再接続', exact: true }).click();
  await username.fill('other');
  await password.fill('fixture-only');
  await page.getByRole('button', { name: '接続', exact: true }).click();
  const otherPost = page.getByText('Other account fixture item', { exact: true });
  await otherPost.waitFor();
  assert.equal(await post.count(), 0);
  const otherCookie = async () => (await context.cookies(endpoint))
    .find(item => item.name === '__Secure-xerogram-b');
  assert.ok(await otherCookie());

  await settingsButton.click();
  await page.getByLabel(/アカウント/).selectOption('a');
  await post.waitFor();
  assert.equal(await otherPost.count(), 0);

  await settingsButton.click();
  await page.getByLabel(/アカウント/).selectOption('b');
  await otherPost.waitFor();
  await settingsButton.click();
  await page.getByRole('button', { name: 'Instagramからログアウト', exact: true }).click();
  await post.waitFor();
  assert.ok(await cookie());
  assert.equal(await otherCookie(), undefined);
  assert.equal(await otherPost.count(), 0);
  await page.evaluate(() => {
    localStorage.setItem('xerox_watch_history', '[{"videoId":"private-fixture-video"}]');
    localStorage.setItem('xerox_subscriptions', '["private-fixture-channel"]');
  });
  const guest = await context.newPage();
  const guestAccountRequests = [];
  guest.on('request', request => {
    const url = new URL(request.url());
    if (url.origin === origin && /^\/api\/(?:account(?:\/|$)|xerogram(?:\/|$))/.test(url.pathname)) {
      guestAccountRequests.push(url.pathname);
    }
  });
  await guest.route('https://www.instagram.com/reel/Example/embed/', route =>
    route.fulfill({ contentType: 'text/html', body: '<p>Public reel fixture</p>' }));
  await guest.goto(origin + '/xerogram/guest', { waitUntil: 'domcontentloaded' });
  await guest.getByRole('heading', { name: '公開投稿・リールを見る', exact: true }).waitFor();
  await guest.getByLabel('Instagramの共有リンク', { exact: true }).fill('https://www.instagram.com/reel/Example/?igsh=test');
  await guest.getByRole('button', { name: 'リンクを確認', exact: true }).click();
  await guest.frameLocator('iframe[title="Instagramの公開投稿"]').getByText('Public reel fixture', { exact: true }).waitFor();
  const guestText = await guest.locator('main').innerText();
  assert.doesNotMatch(guestText, /sample_2fa|private-fixture-video|private-fixture-channel/);
  assert.deepEqual(guestAccountRequests, []);
  assert.equal(await guest.evaluate(() => localStorage.getItem('xerox_watch_history')), '[{"videoId":"private-fixture-video"}]');
  assert.equal(await guest.evaluate(() => localStorage.getItem('xerox_subscriptions')), '["private-fixture-channel"]');
  await guest.close();
  console.log('Xerogram browser integration passed for authentication, photo upload, scheduled mixed albums, DM reply, notification read state, service worker updates, multi-account isolation and guest isolation.');
} finally {
  try {
    await browser?.close();
  } finally {
    server.kill();
    output.close();
  }
}
