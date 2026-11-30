import { useEffect, useId, useRef, useState } from 'react';
import { h } from '../shared/react.js';

export function PreferenceMenu({ label, options, preference, select, icon }) {
  const id = useId();
  const root = useRef(null);
  const trigger = useRef(null);
  const menu = useRef(null);
  const [open, setOpen] = useState(false);
  const selectedLabel = options.find(([value]) => value === preference)[1];

  useEffect(() => {
    if (!open) return;
    const node = root.current;
    menu.current?.querySelector('[aria-checked=true]')?.focus();
    const dismissOutside = (event) => { if (!node.contains(event.target)) setOpen(false); };
    node.ownerDocument.addEventListener('pointerdown', dismissOutside, true);
    return () => node.ownerDocument.removeEventListener('pointerdown', dismissOutside, true);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return h('div', { className: 'pg-preference', ref: root,
    onBlur: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); },
    onKeyDown: (event) => {
      if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    },
  },
  h('button', { type: 'button', className: 'pg-controller-icon', ref: trigger,
    'aria-label': label, 'aria-describedby': open ? undefined : id + '-tip', 'aria-haspopup': 'menu',
    'aria-expanded': open, 'aria-controls': open ? id : undefined,
    onClick: () => setOpen(!open), onKeyDown: (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); }
    },
  }, icon),
  open ? h('div', { id, role: 'menu', 'aria-label': label, className: 'pg-preference-menu', ref: menu,
    onKeyDown: (event) => {
      const rows = Array.from(event.currentTarget.children);
      const index = rows.indexOf(event.target);
      const target = { ArrowDown: (index + 1) % rows.length, ArrowUp: (index + rows.length - 1) % rows.length, Home: 0, End: rows.length - 1 }[event.key];
      if (target !== undefined) { event.preventDefault(); rows[target].focus(); }
    },
  }, options.map(([value, text, lang]) => h('button', { key: value ?? 'follow', type: 'button', role: 'menuitemradio',
    'aria-checked': preference === value, tabIndex: -1, onClick: () => { select(value); close(); },
  }, h('span', { lang }, text), h('span', { 'aria-hidden': true }, preference === value ? '✓' : ''))))
    : h('span', { className: 'pg-preference-tip', role: 'tooltip', id: id + '-tip' }, label + ' · ' + selectedLabel));
}
