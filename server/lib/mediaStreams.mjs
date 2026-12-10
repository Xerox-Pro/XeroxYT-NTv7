import { mediaUrl, parseInvidiousStreams, providerOrigins, rewriteHlsPlaylist } from '../../src/lib/invidiousStreams.mjs';

const defaultOrigin = providerOrigins[0];
const headers = {'Cache-Control': 'no-store'};
const maxDownload = 100 * 1024 * 1024;
const failure = (status, error) => Response.json({error}, {status, headers});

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
    redirect: 'manual',
  });
  if (!upstream.ok) return failure(upstream.status === 404 ? 404 : 502, 'Stream provider unavailable');
  const data = await upstream.json();
  const streams = parseInvidiousStreams(data, origin);
  if (!streams) return failure(403, 'Stream unavailable');
  if (!streams.videoStreams.length && !streams.hls) return failure(502, 'No playable formats');
  return Response.json(streams, {headers});
}

async function resolveFromProviders(id, origins, signal) {
  for (const origin of origins) {
    try {
      const response = await resolveStreams(id, origin, signal);
      if (response.status !== 502) return response;
    } catch {
      signal.throwIfAborted();
    }
  }
  return failure(502, 'Stream provider unavailable');
}

async function serveTrack(request, query, origin) {
  const url = mediaUrl(query.get('url'), origin);
  const kind = query.get('kind');
  let range = request.headers.get('Range');
  const mime = query.get('mime') || '';
  if (!url || !['download','playback','hls'].includes(kind) || (range && !/^bytes=\d+-\d*$/.test(range))) return failure(400, 'Invalid media request');
  if (kind !== 'hls' && (!/^\/(videoplayback)(?:\/|$)/.test(url.pathname) || !/^(video|audio)\/(mp4|webm|mpeg)$/.test(mime))) return failure(400, 'Invalid download format');

  if (kind === 'playback') {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range || 'bytes=0-');
    const start = Number(match?.[1]);
    const end = match?.[2] ? Number(match[2]) : start + 2 * 1024 * 1024 - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return failure(416, 'Invalid range');
    range = 'bytes=' + start + '-' + Math.min(end, start + 2 * 1024 * 1024 - 1);
  }
  const upstream = await fetchMedia(url, origin, range, request.signal);
  if (!upstream.ok || !upstream.body || (kind === 'playback' && upstream.status !== 206)) {
    await upstream.body?.cancel();
    return failure(upstream.status === 416 ? 416 : 502, 'Media unavailable');
  }
  const type = upstream.headers.get('Content-Type') || '';
  if (kind === 'hls' && (/mpegurl/i.test(type) || url.pathname.includes('/manifest/'))) {
    const playlist = await upstream.text();
    const rewritten = rewriteHlsPlaylist(playlist, upstream.url || url);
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
  const responseHeaders = new Headers({...headers, 'Content-Type': kind === 'hls' ? type : mime, 'X-Content-Type-Options': 'nosniff'});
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
    const origins = env.MEDIA_STREAM_API_ORIGIN ? [provider.origin] : providerOrigins;
    const action = match ? resolveFromProviders(match[1], origins, request.signal) : serveTrack(request, url.searchParams, provider.origin);
    return action.catch(error => {
      console.warn('Media provider request failed', error?.name || 'Error', error?.cause?.code || '');
      return failure(502, 'Media provider unavailable');
    });
  } catch {
    return Promise.resolve(failure(503, 'Media provider unavailable'));
  }
}
