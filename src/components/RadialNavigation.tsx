import AppPicker from '../xerogram/AppPicker';
import {GlassLayer} from './liquid-glass/glass-layer';
import {useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type Ref} from 'react';
import {Link, useLocation} from 'react-router-dom';
import {Bell, Folder, History, Home, LayoutGrid, MessageCircle, PlaySquare, Settings, ShieldCheck, Wrench, X, Zap} from 'lucide-react';
import './radial-navigation.css';

const navigationOptics = {refraction: 1.35};

export const navigationDialogId = 'xerox-page-navigation';

const primary = [
  {path: '/', label: 'ホーム', view: 'home', Icon: Home},
  {path: '/feed/subscriptions', label: '登録チャンネル', view: 'subscriptions', Icon: PlaySquare},
  {path: '/shorts', label: 'ショート', view: 'shorts', Icon: Zap},
  {path: '/feed/library', label: 'ライブラリ', view: 'library', Icon: Folder},
  {path: '/messages', label: 'DM', view: 'messages', Icon: MessageCircle},
  {path: '/feed/history', label: '履歴', view: 'history', Icon: History},
];

const secondary = [
  {path: '/announcements', label: 'お知らせ', view: 'announcements', Icon: Bell},
  {path: '/settings', label: '設定', view: 'settings', Icon: Settings},
  {path: '/debug/api', label: 'APIデバッグ', view: 'debug', Icon: Wrench},
];
const system = {path: '/system/settings', label: 'システム設定', view: 'system', Icon: ShieldCheck};

const visibleCount = 4;
const pixelsPerItem = 76;
type Drag = {
  id: number;
  x: number;
  y: number;
  rotation: number;
  active: boolean;
};
const appPicker = {path: '/xerogram', label: 'アプリ切り替え', view: 'app-picker', Icon: LayoutGrid};
const pageLinks = [...primary, appPicker, ...secondary];

export default function RadialNavigation({open, dialogRef, onClose, onHome, currentView, showSystemSettings}: {
  open: boolean;
  dialogRef: Ref<HTMLDialogElement>;
  onClose: () => void;
  onHome: () => void;
  currentView: string;
  showSystemSettings: boolean;
}) {
  const [unread, setUnread] = useState(0);
  const [rotation, setRotation] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<Drag | null>(null);
  const frame = useRef(0);
  const suppressClick = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const links = showSystemSettings ? [...pageLinks, system] : pageLinks;
  const count = links.length;
  const wrap = (index: number) => (index % count + count) % count;
  const rotate = (direction: number) => setRotation(value => (value + direction + count) % count);
  const location = useLocation();
  useEffect(() => {
    const changed = (event: Event) => setUnread(Number((event as CustomEvent).detail) || 0);
    window.addEventListener('xerox-dm-unread', changed);
    return () => window.removeEventListener('xerox-dm-unread', changed);
  }, []);
  useEffect(() => {
    onClose();
    setRotation(0);
    setDragging(false);
    return () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      drag.current = null;
    };
  }, [location.key, onClose]);

  function select(event: MouseEvent<HTMLAnchorElement>, view: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    onClose();
    if (view === 'home') {
      event.preventDefault();
      onHome();
    }
  }

  function renderLink({path, label, view, Icon}: typeof system, index: number) {
    const slot = wrap(index - rotation + 1) - 1;
    const opacity = Math.max(0, Math.min(1, 1 + slot, visibleCount - slot));
    const visible = opacity >= .5;
    const angle = Math.min(slot, visibleCount) * 30;
    return <div key={path} className="radial-navigation-position"
      aria-hidden={!visible || undefined} style={{'--angle': `${angle}deg`, '--menu-opacity': opacity} as CSSProperties}>
      {view === appPicker.view
        ? <AppPicker compact glass={open && visible} tabIndex={visible ? undefined : -1} />
        : <Link data-glass-host="" to={path} draggable={false} className="radial-navigation-tile" aria-current={currentView === view ? 'page' : undefined}
        tabIndex={visible ? undefined : -1} onClick={event => select(event, view)}>
        {open && visible && <GlassLayer tint={0.22} optics={navigationOptics} pull={false}/>}
        <Icon size={20} aria-hidden="true" />
        <span>{label}</span>
        {view === 'messages' && unread > 0 && <span className="radial-navigation-unread" aria-label={`未読 ${unread} 件`}>{unread > 99 ? '99+' : unread}</span>}
      </Link>}
    </div>;
  }

  function moveDrag(event: PointerEvent<HTMLElement>) {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;

    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!current.active) {
      if (Math.hypot(dx, dy) < 6) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      suppressClick.current = true;
      current.active = true;
      setDragging(true);
    }
    current.x = event.clientX;
    current.y = event.clientY;
    current.rotation -= (Math.abs(dy) >= Math.abs(dx) ? dy : dx) / pixelsPerItem;
    if (!frame.current) {
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        setRotation(current.rotation);
      });
    }
  }

  function finishDrag(event: PointerEvent<HTMLElement>) {
    const current = drag.current;
    if (current?.id !== event.pointerId) return;
    drag.current = null;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    if (current.active) setRotation(current.rotation);
    setDragging(false);
  }

  return <dialog id={navigationDialogId} ref={dialogRef} className="radial-navigation" aria-label="ページメニュー"
      onPointerDown={event => {
        if (event.isPrimary) suppressClick.current = false;
        if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest('.radial-navigation-close, .xg-picker')) return;
        drag.current = {
          id:event.pointerId, x:event.clientX, y:event.clientY,
          rotation, active:false,
        };
      }}
      onPointerMove={moveDrag}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onLostPointerCapture={finishDrag}
      onPointerLeave={event => { if (!drag.current?.active) finishDrag(event); }}
    onClickCapture={event => {
      if (!suppressClick.current || event.detail === 0) return;
      suppressClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    }}
    onWheel={event => {
      if (event.ctrlKey || drag.current?.active || (event.target as Element).closest('.xg-picker')) return;
      const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? event.currentTarget.clientHeight : 1;
      setRotation(value => value + delta * unit / pixelsPerItem);
    }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); onClose(); } }}>
    <nav className="radial-navigation-orbit" aria-label="移動先" data-dragging={dragging || undefined}
      onKeyDown={event => {
        if ((event.target as Element).closest('.xg-picker')) return;
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
        closeButton.current?.focus();
        rotate(direction);
      }}
      >
      <button data-glass-host="" ref={closeButton} autoFocus type="button" className="radial-navigation-close" onClick={onClose} aria-label="ページメニューを閉じる">
        {open && <GlassLayer tint={0.22} optics={navigationOptics} pull={false}/>}
        <X size={23} aria-hidden="true" />
      </button>
      {links.map(renderLink)}
    </nav>
  </dialog>;
}
