import type { IncomingMessage, ServerResponse } from 'node:http';
import gateway from './[...path].js';
import { publicSearch } from '../server/lib/publicSearch.mjs';

export default async function search(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET') {
    res.writeHead(405, {Allow:'GET'}).end();
    return;
  }
  const url = new URL('https://' + req.headers.host + '/api/search');
  url.search = new URL(req.url || '/', url).search;
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') headers.set(name, value);
  }
  const upstream = await gateway(new Request(url, {headers}));
  let body = Buffer.from(await upstream.arrayBuffer());
  let status = upstream.status;
  for (const [name, value] of upstream.headers) {
    if (!['content-length','content-encoding','transfer-encoding','set-cookie'].includes(name)) res.setHeader(name,value);
  }
  const cookies = upstream.headers.getSetCookie();
  if (cookies.length) res.setHeader('set-cookie',cookies);
  // Only an explicit provider error after the Worker's access checks qualifies.
  if (status === 503 && upstream.headers.get('x-xeroxyt-transport') === 'proxy') {
    try {
      if (JSON.parse(body.toString()).code === 'YOUTUBE_UPSTREAM_REJECTED') {
        const data = await publicSearch(url.searchParams);
        body = Buffer.from(JSON.stringify(data));
        status = 200;
        res.removeHeader('retry-after');
        res.setHeader('Content-Type','application/json; charset=utf-8');
        res.setHeader('Cache-Control','private, no-store');
      }
    } catch { /* Preserve the original error when public search is unavailable. */ }
  }
  res.writeHead(status).end(body);
}
