import {useMemo, useState} from 'react';
import {Link} from 'react-router-dom';
import {ArrowUpRight, ChevronLeft, ChevronRight, History, LayoutGrid, Play, Settings2, TvMinimalPlay} from 'lucide-react';
import {findResumeItems} from '../lib/playbackPosition.mjs';
import type {Video, WatchHistoryItem} from '../types';
import {formatDuration} from '../utils';
import VideoThumbnail from './VideoThumbnail';

const shortcuts = [
  {to: '/feed/history', label: '視聴履歴', Icon: History},
  {to: '/feed/subscriptions', label: '登録チャンネル', Icon: TvMinimalPlay},
  {to: '/feed/library', label: 'マイページ', Icon: LayoutGrid},
  {to: '/settings', label: '表示・再生設定', Icon: Settings2},
];

interface Props {
  history: WatchHistoryItem[];
  videos: Video[];
  onPlay: (id: string, video?: Video) => void;
}

export default function GlassHome({history, videos, onPlay}: Props) {
  const resume = useMemo(() => findResumeItems(history), [history]);
  const [selected, setSelected] = useState('');
  const index = Math.max(0, resume.findIndex(item => item.video.videoId === selected));
  const entry = resume[index];
  const featured = videos.find(video => video.videoId && !video.isShort && !video.playlistId && (!video.type || video.type === 'video'));
  const video = entry?.video ?? featured;
  const thumbnail = entry ? entry.video.thumbnailUrl : featured?.videoThumbnails?.[0]?.url;

  function changeVideo(step: number) {
    const next = (index + step + resume.length) % resume.length;
    setSelected(resume[next].video.videoId);
  }

  return <section className="glass-home" aria-label="ホーム">
    <div className="glass-home-heading">
      <h1>ホーム</h1>
      {resume.length > 1 && <div className="glass-pager" aria-label="途中の動画を選択">
        <button type="button" aria-label="前の途中の動画" onClick={() => changeVideo(-1)}><ChevronLeft size={18}/></button>
        <span>{index + 1} / {resume.length}</span>
        <button type="button" aria-label="次の途中の動画" onClick={() => changeVideo(1)}><ChevronRight size={18}/></button>
      </div>}
    </div>
    <div className="glass-home-grid" data-featured={Boolean(video)}>
      {video && <button type="button" className="glass-feature" onClick={() => onPlay(video.videoId!, entry ? undefined : featured)}>
        <VideoThumbnail key={video.videoId} videoId={video.videoId} fallback={thumbnail}/>
        <span className="glass-feature-copy" aria-live="polite">
          <span className="glass-feature-label"><Play size={13} fill="currentColor"/>{entry ? '続きから再生' : 'おすすめを再生'}</span>
          <strong>{video.title}</strong>
          <span className="glass-feature-meta">{[video.author, entry && formatDuration(entry.time) + ' から'].filter(Boolean).join(' · ')}</span>
        </span>
      </button>}
      <nav className="glass-links" aria-label="ホームのショートカット">
        {shortcuts.map(({to, label, Icon}) => <Link key={to} to={to}>
          <Icon className="glass-link-icon" size={21} aria-hidden="true"/>
          <span>{label}</span><ArrowUpRight className="glass-link-arrow" size={16} aria-hidden="true"/>
        </Link>)}
      </nav>
    </div>
  </section>;
}
