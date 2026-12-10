import { handleMediaRequest } from '../../server/lib/mediaStreams.mjs';

const encoder = new TextEncoder();
const maxRange = 2 * 1024 * 1024;
const reject = status => new Response(null, {status, headers: {'Cache-Control': 'no-store'}});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.pathname !== '/api/media-track') return reject(404);
    const expected = env.MEDIA_RELAY_TOKEN && 'Bearer ' + env.MEDIA_RELAY_TOKEN;
    const token = request.headers.get('Authorization');
    if (!expected || !token || token.length !== expected.length ||
        !crypto.subtle.timingSafeEqual(encoder.encode(token), encoder.encode(expected))) return reject(401);

    if (url.searchParams.get('kind') === 'download') {
      const match = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('Range') || '');
      const start = Number(match?.[1]);
      const end = Number(match?.[2]);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start || end - start >= maxRange) return reject(416);
    }
    return handleMediaRequest(request);
  },
};
