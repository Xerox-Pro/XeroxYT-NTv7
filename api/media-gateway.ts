import { providerOrigins } from '../src/lib/invidiousStreams.mjs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { handleMediaRequest } from '../server/lib/mediaStreams.mjs';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || '/', 'http://localhost');
  // Preserve the public route when Vercel passes the rewritten destination.
  if (url.pathname === '/api/media-gateway') {
    const videoId = url.searchParams.get('videoId');
    url.pathname = videoId ? '/api/video/' + encodeURIComponent(videoId) + '/streams' : '/api/media-track';
    url.searchParams.delete('videoId');
  }
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  const request = new Request(url, {method: req.method, headers: req.headers as HeadersInit, signal: controller.signal});
  const token = process.env.MEDIA_RELAY_TOKEN;
  let response;
  const mediaUrl = url.searchParams.get('url');
  let relayPath = url;
  if (url.searchParams.get('kind') === 'hls' &&
      mediaUrl && providerOrigins.some(origin => mediaUrl.startsWith(origin + '/api/manifest/'))) {
    response = await handleMediaRequest(request, process.env);
    if (!response?.ok) {
      const master = new URL(mediaUrl);
      if (master.pathname.startsWith('/api/manifest/hls_variant/')) {
        master.hostname = 'www.youtube.com';
        relayPath = new URL(url);
        relayPath.searchParams.set('url', master.href);
      }
    }
  }
  if (!response?.ok && token && url.pathname === '/api/media-track' && req.method === 'GET') {
    await response?.body?.cancel();
    const relay = new URL(relayPath.pathname + relayPath.search, 'https://xeroxyt-ntv7-media.xeroxapps.workers.dev');
    const headers = new Headers({Authorization: 'Bearer ' + token});
    const range = request.headers.get('Range');
    if (range) headers.set('Range', range);
    try {
      response = await fetch(relay, {headers, redirect: 'manual', signal: controller.signal});
    } catch {
      response = new Response(null, {status: 502});
    }
  } else if (!response) {
    response = await handleMediaRequest(request, process.env);
  }
  if (!response) return res.writeHead(404).end();
  const responseHeaders: Record<string, string> = {'Cache-Control': 'no-store'};
  for (const name of ['Content-Type', 'Content-Range', 'Accept-Ranges', 'X-Content-Type-Options']) {
    const value = response.headers.get(name);
    if (value) responseHeaders[name] = value;
  }
  res.writeHead(response.status, responseHeaders);
  if (!response.body) return res.end();
  await pipeline(Readable.fromWeb(response.body as any), res).catch(() => res.destroy());
}
