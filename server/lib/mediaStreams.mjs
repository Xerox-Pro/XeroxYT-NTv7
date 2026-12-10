const defaultOrigin = 'https://yt.chocolatemoo53.com';
const headers = {'Cache-Control': 'no-store'};
const maxDownload = 100 * 1024 * 1024;
const failure = (status, error) => Response.json({error}, {status, headers});

function mediaUrl(value, origin) {
  if (typeof value !== 'string' || value.length > 12000) return null;
  try {
    const url = new URL(value, origin);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    if (url.hostname.endsWith('.googlevideo.com') && /^\/(?:videoplayback|api\/manifest\/)/.test(url.pathname)) return url;
    if ((url.origin === origin || url.hostname === 'www.youtube.com') && url.pathname.startsWith('/api/manifest/')) return url;
  } catch {}
  return null;
}

function proxyPath(url, kind, mime = '') {
  const query = new URLSearchParams({url: url.href, kind});
  if (mime) query.set('mime', mime);
  return '/api/media-track?' + query;
}

async function fetchMedia(url, origin, range, signal) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
  for (let count = 0; count < 4 && url; count++) {
    const response = await fetch(url, {
      signal: timeout, redirect: 'manual', headers: range ? {Range: range} : {},
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    await response.body?.cancel();
    url = mediaUrl(response.headers.get('Location'), url.href);
    if (url && !mediaUrl(url.href, origin)) url = null;
  }
  throw new Error('Invalid media redirect');
}

async function resolveStreams(id, origin, signal) {
  const upstream = await fetch(new URL('/api/v1/videos/' + id, origin), {
    headers: {Accept: 'application/json'},
    signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
    redirect: 'error',
  });
  if (!upstream.ok) return failure(upstream.status === 404 ? 404 : 502, 'Stream provider unavailable');
  const data = await upstream.json();
  if (data.error || data.isListed === false || data.paid || data.premium || Number(data.ageLimit) > 0 || data.ageRestricted || data.requiresAuthentication) {
    return failure(403, 'Stream unavailable');
  }
  const videoStreams = [];
  const audioStreams = [];
  const groups = [[data.formatStreams, false], [data.adaptiveFormats, true]];
  for (const [formats, adaptive] of groups) {
    if (!Array.isArray(formats)) continue;
    for (const format of formats.slice(0, 100)) {
      const url = mediaUrl(format?.url, origin);
      const type = /^(video\/(?:mp4|webm)|audio\/(?:mp4|webm|mpeg))(?:;\s*codecs="([\w., -]+)")?$/.exec(format?.type || '');
      if (!url || !type) continue;
      const [, mimeType, codec] = type;
      const track = {url: url.href, mimeType, codec, bitrate: Number(format.bitrate) || 0, downloadUrl: proxyPath(url, 'download', mimeType)};
      if (mimeType.startsWith('audio/')) {
        audioStreams.push(track);
      } else {
        const height = Number(/^(\d+)p/.exec(format.qualityLabel || format.resolution)?.[1] || format.height);
        if (height > 0 && height <= 4320) videoStreams.push({...track, height, fps: Number(format.fps) || 0, videoOnly: adaptive});
      }
    }
  }
  const hls = mediaUrl(data.hlsUrl, origin);
  if (!videoStreams.length && !hls) return failure(502, 'No playable formats');
  return Response.json({videoStreams, audioStreams, hls: hls && proxyPath(hls, 'hls')}, {headers});
}

async function serveTrack(request, query, origin) {
  const url = mediaUrl(query.get('url'), origin);
  const kind = query.get('kind');
  const range = request.headers.get('Range');
  const mime = query.get('mime') || '';
  if (!url || !['download','hls'].includes(kind) || (range && !/^bytes=\d+-\d*$/.test(range))) return failure(400, 'Invalid media request');
  if (kind === 'download' && (!/^\/(videoplayback)(?:\/|$)/.test(url.pathname) || !/^(video|audio)\/(mp4|webm|mpeg)$/.test(mime))) return failure(400, 'Invalid download format');

  const upstream = await fetchMedia(url, origin, range, request.signal);
  if (!upstream.ok || !upstream.body) return failure(502, 'Media unavailable');
  const type = upstream.headers.get('Content-Type') || '';
  if (kind === 'hls' && (/mpegurl/i.test(type) || url.pathname.includes('/manifest/'))) {
    const playlist = await upstream.text();
    if (playlist.length > 2_000_000 || !playlist.startsWith('#EXTM3U')) return failure(502, 'Invalid HLS playlist');
    function rewrite(value) {
      const target = mediaUrl(new URL(value, upstream.url || url).href, origin);
      if (!target) throw new Error('Invalid playlist URL');
      return proxyPath(target, 'hls');
    }
    const rewritten = playlist.split(/\r?\n/).map(line =>
      !line || line.startsWith('#') ? line.replace(/URI="([^"]+)"/g, (_, value) => 'URI="' + rewrite(value) + '"') : rewrite(line)
    ).join('\n');
    return new Response(rewritten, {headers: {...headers, 'Content-Type': 'application/vnd.apple.mpegurl'}});
  }

  if (!/^(?:audio\/|video\/|application\/octet-stream)/i.test(type)) {
    await upstream.body.cancel();
    return failure(502, 'Invalid media response');
  }
  const size = Number(upstream.headers.get('Content-Length'));
  if (size > maxDownload) {
    await upstream.body.cancel();
    return failure(413, 'Track exceeds size limit');
  }
  const responseHeaders = new Headers({...headers, 'Content-Type': kind === 'download' ? mime : type, 'X-Content-Type-Options': 'nosniff'});
  for (const name of ['Content-Length','Content-Range','Accept-Ranges']) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  let received = 0;
  const body = upstream.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > maxDownload) throw new Error('Track exceeds size limit');
      controller.enqueue(chunk);
    },
  }));
  return new Response(body, {status: upstream.status, headers: responseHeaders});
}

export function handleMediaRequest(request, env = {}) {
  const url = new URL(request.url);
  const match = /^\/api\/video\/([a-zA-Z0-9_-]{11})\/streams$/.exec(url.pathname);
  if (!match && url.pathname !== '/api/media-track') return null;
  if (request.method !== 'GET') return Promise.resolve(failure(405, 'Method not allowed'));
  try {
    const provider = new URL(env.MEDIA_STREAM_API_ORIGIN || defaultOrigin);
    if (provider.protocol !== 'https:' || provider.username || provider.password || provider.port) throw new Error('Invalid provider');
    const action = match ? resolveStreams(match[1], provider.origin, request.signal) : serveTrack(request, url.searchParams, provider.origin);
    return action.catch(error => {
      console.warn('Media provider request failed', error?.name || 'Error', error?.cause?.code || '');
      return failure(502, 'Media provider unavailable');
    });
  } catch {
    return Promise.resolve(failure(503, 'Media provider unavailable'));
  }
}
