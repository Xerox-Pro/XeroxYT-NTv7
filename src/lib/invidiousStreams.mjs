export const providerOrigins = ['https://yt.chocolatemoo53.com', 'https://eu.yt.chocolatemoo53.com'];

export function mediaUrl(value, origin) {
  if (typeof value !== 'string' || value.length > 12000) return null;
  try {
    const url = new URL(value, origin);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    if (url.hostname.endsWith('.googlevideo.com') && /^\/(?:videoplayback|api\/manifest\/)/.test(url.pathname)) return url;
    if ((url.origin === new URL(origin).origin || providerOrigins.includes(url.origin) || url.hostname === 'www.youtube.com') && url.pathname.startsWith('/api/manifest/')) return url;
  } catch {}
  return null;
}

export function proxyPath(url, kind, mime = '') {
  const query = new URLSearchParams({url: url.href, kind});
  if (mime) query.set('mime', mime);
  return '/api/media-track?' + query;
}

export function parseInvidiousStreams(data, origin) {
  if (data.error || data.isListed === false || data.paid || data.premium || Number(data.ageLimit) > 0 || data.ageRestricted || data.requiresAuthentication) {
    return null;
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
      const track = {url: url.href, mimeType, codec, bitrate: Number(format.bitrate) || 0, playbackUrl: proxyPath(url, 'playback', mimeType), downloadUrl: proxyPath(url, 'download', mimeType)};
      if (mimeType.startsWith('audio/')) {
        audioStreams.push(track);
      } else {
        const height = Number(/^(\d+)p/.exec(format.qualityLabel || format.resolution)?.[1] || format.height);
        if (height > 0 && height <= 4320) videoStreams.push({...track, height, fps: Number(format.fps) || 0, videoOnly: adaptive});
      }
    }
  }
  const hls = mediaUrl(data.hlsUrl, origin);
  return {videoStreams, audioStreams, hls: hls && proxyPath(hls, 'hls')};
}

export function rewriteHlsPlaylist(playlist, source, proxyBase = '') {
  if (!playlist.startsWith('#EXTM3U') || playlist.length > 2_000_000) throw new Error('Invalid HLS playlist');
  const origin = new URL(source).origin;
  const rewrite = value => {
    const url = mediaUrl(new URL(value, source).href, origin);
    if (!url) throw new Error('Invalid playlist URL');
    return proxyBase + proxyPath(url, 'hls');
  };
  return playlist.split(/\r?\n/).map(line =>
    !line || line.startsWith('#') ? line.replace(/URI="([^"]+)"/g, (_, value) => 'URI="' + rewrite(value) + '"') : rewrite(line)
  ).join('\n');
}
