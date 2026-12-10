import { useState, type ComponentPropsWithRef } from 'react';
import { GlassLayer } from './liquid-glass/glass-layer';

export function GlassControl({
  children, onPointerEnter, onPointerLeave, onFocus, onBlur, ...props
}: ComponentPropsWithRef<'button'>) {
  const [pointed, setPointed] = useState(false);
  const [focused, setFocused] = useState(false);
  return <button {...props} data-glass-host=""
    onPointerEnter={event => { setPointed(true); onPointerEnter?.(event); }}
    onPointerLeave={event => { setPointed(false); onPointerLeave?.(event); }}
    onFocus={event => { setFocused(true); onFocus?.(event); }}
    onBlur={event => { setFocused(false); onBlur?.(event); }}>
    {(pointed || focused) && <GlassLayer material="tinted" pull={false}/>}
    {children}
  </button>;
}
