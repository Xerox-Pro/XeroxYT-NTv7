import {useEffect, useState, type CSSProperties, type MouseEvent, type Ref} from 'react';
import {Link, useLocation} from 'react-router-dom';
import {Bell, Folder, History, Home, MessageCircle, PlaySquare, Settings, ShieldCheck, Wrench, X, Zap} from 'lucide-react';
import AppPicker from '../xerogram/AppPicker';
import './radial-navigation.css';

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

function orbit(index: number, count: number, radius: number): CSSProperties {
  const angle = Math.PI / 2 * index / (count - 1);
  return {'--orbit-x': Math.cos(angle) * radius, '--orbit-y': Math.sin(angle) * radius, '--orbit-delay': `${index * 18}ms`} as CSSProperties;
}

export default function RadialNavigation({dialogRef, onClose, onHome, currentView, showSystemSettings}: {
  dialogRef: Ref<HTMLDialogElement>;
  onClose: () => void;
  onHome: () => void;
  currentView: string;
  showSystemSettings: boolean;
}) {
  const [unread, setUnread] = useState(0);
  const location = useLocation();
  useEffect(() => {
    const changed = (event: Event) => setUnread(Number((event as CustomEvent).detail) || 0);
    window.addEventListener('xerox-dm-unread', changed);
    return () => window.removeEventListener('xerox-dm-unread', changed);
  }, []);
  useEffect(() => { onClose(); }, [location.key, onClose]);

  function select(event: MouseEvent<HTMLAnchorElement>, view: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    onClose();
    if (view === 'home') {
      event.preventDefault();
      onHome();
    }
  }

  function renderLink({path, label, view, Icon}: typeof system, index: number, count: number, radius: number) {
    return <div key={path} className="radial-navigation-position" style={orbit(index, count, radius)}>
      <Link to={path} className="radial-navigation-tile" aria-current={currentView === view ? 'page' : undefined}
        onClick={event => select(event, view)}>
        <Icon size={20} aria-hidden="true" />
        <span>{label}</span>
        {view === 'messages' && unread > 0 && <span className="radial-navigation-unread" aria-label={`未読 ${unread} 件`}>{unread > 99 ? '99+' : unread}</span>}
      </Link>
    </div>;
  }

  const secondaryLinks = showSystemSettings ? [...secondary, system] : secondary;
  return <dialog id={navigationDialogId} ref={dialogRef} className="radial-navigation" aria-label="ページメニュー"
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); onClose(); } }}>
    <nav className="radial-navigation-orbit" aria-label="移動先">
      <button autoFocus type="button" className="radial-navigation-close" onClick={onClose} aria-label="ページメニューを閉じる">
        <X size={23} aria-hidden="true" />
      </button>
      {primary.map((link, index) => renderLink(link, index, primary.length + 1, 1))}
      <div className="radial-navigation-position" style={orbit(primary.length, primary.length + 1, 1)}>
        <AppPicker compact />
      </div>
      {secondaryLinks.map((link, index) => renderLink(link, index, secondaryLinks.length, 0.58))}
    </nav>
  </dialog>;
}
