import { Innertube, YTNodes, YT, Log } from 'youtubei.js';
import { normalizeSearchFilters, encodeSearchFilters } from '../../search-filters.mjs';

export async function publicSearch(params) {
  Log.setLevel(Log.Level.NONE);
  const query = (params.get('q') || '').trim().slice(0,500);
  const filters = normalizeSearchFilters(params);
  const next = params.get('continuation');
  const page = Number(params.get('page') || 1);
  if (!query || (page > 1 && (!next || next.length > 20000))) throw Error('Invalid search');
  const signal = AbortSignal.timeout(9000);
  const yt = await Innertube.create({
    lang:'ja', location:'JP', enable_safety_mode:true, retrieve_player:false,
    enable_session_cache:false, fetch:(input,init)=>fetch(input,{...init,signal})
  });
  const response = await yt.actions.execute('/search',page > 1
    ? {continuation:next} : {query,params:encodeSearchFilters(filters)});
  const feed = new YT.Search(yt.actions,response);
  const videos = [], channels = [], seen = new Set();
  for (const item of feed.results) {
    const id = item.id || item.video_id || item.endpoint?.payload?.videoId;
    if (!id || seen.has(id)) continue;
    const author = item.author;
    const avatar = author?.thumbnails?.[0]?.url || '';
    if (/Channel/.test(item.type)) {
      channels.push({id,title:author?.name || item.title?.text,avatar,subscribers:item.subscriber_count?.text || ''});
    } else {
      const playlist = /Playlist|LockupView/.test(item.type) && id.length > 11;
      if (!playlist && !/^[\w-]{11}$/.test(id)) continue;
      const title = item.title?.text || item.title?.toString() || item.overlay_metadata?.primary_text?.text;
      if (!title) continue;
      videos.push({
        ...(playlist ? {type:'playlist',playlistId:id} : {type:'video',videoId:id}),
        title,author:author?.name || '',authorId:author?.id,authorAvatar:avatar,
        videoThumbnails:item.thumbnails || item.thumbnail?.sources || [],
        viewCount:Number(item.view_count?.text?.replace(/\D/g,'')) || 0,
        publishedText:item.published?.text || '',lengthSeconds:item.duration?.seconds || 0,
        isShort:filters.type==='shorts' || /Shorts|Reel/.test(item.type),isLive:!!item.is_live
      });
    }
    seen.add(id);
  }
  const continuation = feed.memo.getType(YTNodes.ContinuationItem)
    .find(item=>item.endpoint?.payload?.token)?.endpoint.payload.token || '';
  return {videos,channels,filters,continuation,hasMore:!!continuation};
}
