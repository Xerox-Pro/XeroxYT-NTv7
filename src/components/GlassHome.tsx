import { GlassControl } from './GlassControl';
import { GlassButton } from './liquid-glass/glass-button';
import {useEffect, useMemo, useRef, useState} from 'react';
import {Link} from 'react-router-dom';
import {History, Library, Pause, Play, Settings2, TvMinimalPlay} from 'lucide-react';
import {rankCandidates} from '../lib/localRecommendations.mjs';
import type {Video, WatchHistoryItem} from '../types';
import {formatDuration} from '../utils';
import VideoThumbnail from './VideoThumbnail';

const shortcuts = [
  {to: '/feed/library', label: 'ライブラリ', Icon: Library},
  {to: '/feed/history', label: '視聴履歴', Icon: History},
  {to: '/feed/subscriptions', label: '登録チャンネル', Icon: TvMinimalPlay},
  {to: '/settings', label: '表示・再生設定', Icon: Settings2},
];

interface Props {
  history: WatchHistoryItem[];
  resume?: {video: Video; position: number};
  featured?: Video;
  videos: Video[];
  reduceMotion: boolean;
  loading: boolean;
  onPlay: (id: string, video?: Video) => void;
}

const ROTATE_AFTER_MS = 10000;

export default function GlassHome({history, resume, featured, videos, reduceMotion, loading, onPlay}: Props) {
  const picks = useMemo(() => {
    const candidates = videos.filter(video => video.videoId && !video.isShort &&
      !video.isLive && !video.isLiveContent && !video.isUpcoming && !video.playlistId &&
      (!video.type || video.type === 'video'));
    const seen = history.map(item => item.videoId);
    const ranked = rankCandidates(candidates.slice(0, 30), {seen, seed:'home'}).slice(0, 5);
    return featured ? [featured, ...ranked.filter(video => video.videoId !== featured.videoId)].slice(0, 5) : ranked;
  }, [featured, history, videos]);
  const [selection, setSelection] = useState('');
  const [paused, setPaused] = useState(false);
  const [pointerWithin, setPointerWithin] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  const [systemReduceMotion, setSystemReduceMotion] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [inView, setInView] = useState(false);
  const posterRef = useRef<HTMLElement>(null);
  const pick = picks.find(item => item.videoId === selection) ?? picks[0];
  const pickId = pick?.videoId;
  const hasPick = Boolean(pickId);
  const nextId = picks.length > 1 ? picks[(picks.findIndex(item => item.videoId === pickId) + 1) % picks.length].videoId : undefined;
  const motionDisabled = reduceMotion || systemReduceMotion;

  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const updateVisibility = () => setVisible(!document.hidden);
    const updateMotion = () => setSystemReduceMotion(media.matches);
    document.addEventListener('visibilitychange', updateVisibility);
    media.addEventListener('change', updateMotion);
    return () => {
      document.removeEventListener('visibilitychange', updateVisibility);
      media.removeEventListener('change', updateMotion);
    };
  }, []);
  useEffect(() => {
    if (!hasPick || !posterRef.current) return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.intersectionRatio >= .35), {threshold:.35});
    observer.observe(posterRef.current);
    return () => observer.disconnect();
  }, [hasPick]);
  useEffect(() => {
    if (!nextId || motionDisabled || paused || pointerWithin || focusWithin || !visible || !inView) return;
    const timer = window.setTimeout(() => setSelection(nextId), ROTATE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [pickId, nextId, motionDisabled, paused, pointerWithin, focusWithin, visible, inView]);

  return <section className="cinema-home" aria-label="ホーム">
    <header className="cinema-heading">
      <h1>ホーム</h1>
      <nav className="cinema-shortcuts" aria-label="ホームのショートカット">
        {shortcuts.map(({to, label, Icon}) => <Link key={to} to={to} aria-label={label} title={label}><Icon size={18}/><span>{label}</span></Link>)}
      </nav>
    </header>
    {loading && !pick && <div className="cinema-program" aria-hidden="true">
      <div className="cinema-poster home-loading-poster">
        <div className="cinema-caption">
          <div className="home-loading-copy">
            <span className="home-loading-shape home-loading-author"/>
            <span className="home-loading-shape home-loading-title"/>
          </div>
          <span className="home-loading-shape home-loading-play"/>
        </div>
      </div>
      <div className="home-loading-strip">
        {Array.from({length:5}, (_, index) => <span key={index} className="home-loading-shape"/>)}
      </div>
    </div>}
    {pick && <div className="cinema-program"
      onPointerEnter={event => {if(event.pointerType === 'mouse') setPointerWithin(true);}}
      onPointerLeave={() => setPointerWithin(false)}
      onFocus={() => setFocusWithin(true)}
      onBlur={event => {if(!event.currentTarget.contains(event.relatedTarget)) setFocusWithin(false);}}>
      <article className="cinema-poster" ref={posterRef} aria-label="あなたへのおすすめ">
        <div className="cinema-art" key={pick.videoId}><VideoThumbnail preferMaxResolution videoId={pick.videoId} fallback={pick.videoThumbnails?.[0]?.url} sizes="(max-width: 700px) 100vw, 65vw"/></div>
        <div className="cinema-caption">
          <div className="cinema-credit"><p>{pick.author}</p><h2>{pick.title}</h2></div>
          <GlassButton className="cinema-play" pull={false} onClick={() => onPlay(pick.videoId, pick)}>

          <Play size={16} fill="currentColor" aria-hidden="true"/>
            <span>動画を再生</span>
          </GlassButton>
        </div>
      </article>
      {picks.length > 1 && <div className="cinema-rotation">
        {!motionDisabled && <GlassControl className="cinema-pause" type="button" aria-label={paused ? 'おすすめの自動切り替えを再開' : 'おすすめの自動切り替えを停止'} onClick={() => setPaused(value => !value)}>

          {paused ? <Play size={16}/> : <Pause size={16}/>}
        </GlassControl>}
        <nav className="cinema-strip" aria-label="ホームの動画を選ぶ">
        {picks.map(item => <button key={item.videoId} type="button" aria-pressed={pick.videoId === item.videoId} onClick={() => setSelection(item.videoId)}>

          <span className="cinema-still"><VideoThumbnail videoId={item.videoId} fallback={item.videoThumbnails?.[0]?.url} sizes="100px"/></span>
          <span className="cinema-track"><strong>{item.title}</strong><small>{item.author}</small></span>
        </button>)}
      </nav></div>}
    </div>}
    {resume && <GlassButton pull={false} className="cinema-resume" type="button" onClick={() => onPlay(resume.video.videoId)}>

          <History size={16} aria-hidden="true"/> <span>続きから · {resume.video.title}</span><small>{formatDuration(resume.position)}</small>
    </GlassButton>}
  </section>;
}
