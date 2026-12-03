import {useState} from 'react';
import {Play} from 'lucide-react';
import type {Video} from '../types';
import {formatDuration} from '../utils';
import VideoThumbnail from './VideoThumbnail';
import './home-spotlight.css';

type Resume = {video: Video; position: number};

export default function HomeSpotlight({recommended, resume, loading, onPlay}: {
  recommended?: Video;
  resume?: Resume;
  loading: boolean;
  onPlay: (video: Video) => void;
}) {
  const [selection, setSelection] = useState<'recommended' | 'resume'>('recommended');
  if (!loading && !recommended && !resume) return null;
  const showResume = !!resume && (selection === 'resume' || (!loading && !recommended));
  const video = showResume ? resume.video : recommended;
  const showLoading = loading && !showResume;

  return <section className="home-spotlight" aria-label="ホームのおすすめと続きから">
    <div className="home-spotlight-switch">
      {(loading || recommended) && <button type="button" aria-pressed={!showResume} onClick={() => setSelection('recommended')}>おすすめ</button>}
      {resume && <button type="button" aria-pressed={showResume} onClick={() => setSelection('resume')}>続きから</button>}
    </div>
    {showLoading ? <div className="home-spotlight-card" role="status">
      <span className="sr-only">おすすめを読み込み中…</span>
      <div className="home-spotlight-poster home-spotlight-shimmer" aria-hidden="true" />
      <div className="home-spotlight-copy home-spotlight-placeholder" aria-hidden="true">
        <span /><span /><span />
      </div>
    </div> : video && <button type="button" className="home-spotlight-card home-spotlight-play" onClick={() => onPlay(video)}>
      <span className="home-spotlight-poster">
        <VideoThumbnail key={video.videoId} videoId={video.videoId} fallback={video.videoThumbnails?.[0]?.url} preferMaxResolution />
        <span className="home-spotlight-play-icon" aria-hidden="true"><Play size={26} fill="currentColor"/></span>
      </span>
      <span className="home-spotlight-copy">
        <span className="home-spotlight-title">{video.title}</span>
        <span className="home-spotlight-byline">{video.author}</span>
        {showResume && <span className="home-spotlight-position">{formatDuration(resume.position)} から再生</span>}
      </span>
    </button>}
  </section>;
}
