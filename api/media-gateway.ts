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
  const response = await handleMediaRequest(request, process.env);
  if (!response) return res.writeHead(404).end();
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) return res.end();
  await pipeline(Readable.fromWeb(response.body as any), res).catch(() => res.destroy());
}
