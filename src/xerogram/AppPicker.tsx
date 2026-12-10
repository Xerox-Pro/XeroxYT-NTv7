import { GlassLayer } from '../components/liquid-glass/glass-layer';
import { useId, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { LayoutGrid, X } from 'lucide-react';

export function AppIcon({ app = 'xerogram' }: { app?: 'xerogram' | 'youtube' }) {
  const assets = (window as Window & { __XEROX_GAS_ASSETS__?: { base?: string } }).__XEROX_GAS_ASSETS__;
  return <img className="xg-app-icon" alt="" src={(assets?.base || '') + '/app-icons/' + (app === 'youtube' ? 'youtube.jpeg' : 'xerogram.webp')} />;
}

export default function AppPicker({ compact = false, current = 'youtube', glass = false, tabIndex }: { compact?: boolean; current?: 'youtube' | 'xerogram'; glass?: boolean; tabIndex?: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const isGas = '__XEROX_GAS_ASSETS__' in window;
  const id = useId();
  function select(app: 'youtube' | 'xerogram') {
    dialog.current?.close();
    if (app === current) return;
    let page = app === 'xerogram' ? '/xerogram' : '/';
    try {
      const saved = sessionStorage.getItem('xerox_service_page_' + app);
      if (saved?.startsWith('/') && !saved.startsWith('//') && (app === 'xerogram') === /^\/xerogram(?:[/?#]|$)/.test(saved)) page = saved;
    } catch { /* Navigation works without browser storage. */ }
    navigate(page);
  }
  return <>
    <button type="button" className={compact ? 'xg-switch compact radial-navigation-tile' : 'xg-switch'} data-glass-host={glass ? '' : undefined} tabIndex={tabIndex} onClick={() => dialog.current?.showModal()} aria-haspopup="dialog">
      {glass && <GlassLayer tint={0.38} pull={false} />}
      <LayoutGrid size={20} aria-hidden="true" /> <span>アプリ切り替え</span>
    </button>
    <dialog ref={dialog} className="xg-picker" aria-labelledby={id} onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <div>
        <header><h2 id={id}>アプリ切り替え</h2><button type="button" aria-label="閉じる" onClick={() => dialog.current?.close()}><X size={21}/></button></header>
        <button type="button" onClick={() => select('youtube')} aria-current={current === 'youtube' ? 'true' : undefined}><AppIcon app="youtube"/> XeroxYT-NT</button>
        {isGas
          ? <a className="xg-switch" href="https://xeroxapp044.vercel.app/xerogram" target="_blank" rel="noopener noreferrer" onClick={() => dialog.current?.close()}><AppIcon/> Xerogram</a>
          : <button type="button" onClick={() => select('xerogram')} aria-current={current === 'xerogram' ? 'true' : undefined}><AppIcon/> Xerogram</button>}
      </div>
    </dialog>
  </>;
}
