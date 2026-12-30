import { useEffect, useId, useRef, useState } from 'react';
import { currentHostLanguage, getPreference, msg, setPreference } from '../shared/preferences.js';
import { h } from '../shared/react.js';

function appearance(kind, menu = false) {
  const preference = getPreference(kind);
  const follow = msg('跟随 DSH', 'Follow DSH');
  if (kind === 'theme') {
    return { preference, label: msg('界面主题', 'Interface theme'),
      options: [[null, follow], ['light', msg('日间', 'Light')], ['dark', msg('夜间', 'Dark')]] };
  }
  const hostLabel = currentHostLanguage() === 'en' ? 'English' : '中文';
  return { preference, label: msg('界面语言', 'Interface language'),
    options: [[null, menu ? follow + ' · ' + hostLabel : follow], ['zh', '中文', 'zh'], ['en', 'English', 'en']] };
}

function preferenceIcon(kind) {
  const svg = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  if (kind === 'language') return h('svg', svg,
    h('path', { d: 'M3 5h12M9 2v3m3 0c-.7 5.4-4.3 9.2-9 12m2-9c1.3 3.2 3.5 5.6 6.5 7.4M13 21l4.5-11L22 21m-7.4-3.5h5.8' }));
  if (kind === 'appearance') return h('svg', svg,
    h('path', { d: 'm9.5 3-.5 2-1.5.9-2-.6-2.5 4.4L4 11v2l-1.5 1.3L5 18.7l2-.6L8.5 19l.5 2h5l.5-2 1.5-.9 2 .6 2.5-4.4L19 13v-2l1.5-1.3L18 5.3l-2 .6L14.5 5l-.5-2Z' }),
    h('circle', { cx: 12, cy: 12, r: 3 }));
  return h('svg', svg,
    h('g', { className: 'pg-theme-sun' }, h('circle', { cx: 12, cy: 12, r: 4 }),
      h('path', { d: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5' })),
    h('path', { className: 'pg-theme-moon', d: 'M20.9 13.35A9 9 0 0 1 10.65 3.1 9 9 0 1 0 20.9 13.35Z' }));
}

const openMenus = new Set();
const isPointerClick = (event) => typeof event?.detail === 'number' && event.detail > 0;
const isKeyboardClick = (event) => event?.detail === 0;

export function PreferenceMenu({ kind, onHelp, onSettings }) {
  const combined = kind === 'appearance';
  const menus = (combined ? ['language', 'theme'] : [kind]).map((kind) => ({ kind, ...appearance(kind, true) }));
  const label = combined ? msg('语言和主题设置', 'Language and theme settings') : menus[0].label;
  const id = useId();
  const root = useRef(null);
  const leaveTimer = useRef(null);
  const focusOnOpen = useRef(true);
  const [open, setOpen] = useState(false);
  const [tipSuppressed, setTipSuppressed] = useState(false);
  const selectedLabel = combined ? '' : menus[0].options.find(([value]) => value === menus[0].preference)[1];

  function cancelLeave() {
    clearTimeout(leaveTimer.current);
    leaveTimer.current = null;
  }

  const entry = useRef({ dismiss: null });
  entry.current.dismiss = () => {
    const restoreFocus = root.current?.contains(root.current.ownerDocument?.activeElement) ?? false;
    close(restoreFocus, { suppressTip: true });
  };

  function openMenu(focus = false) {
    cancelLeave();
    for (const peer of openMenus) {
      if (peer !== entry.current) peer.dismiss?.();
    }
    focusOnOpen.current = focus;
    setTipSuppressed(false);
    setOpen(true);
  }

  useEffect(() => {
    const current = entry.current;
    openMenus.add(current);
    return () => {
      openMenus.delete(current);
      cancelLeave();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const node = root.current;
    if (focusOnOpen.current) node.querySelector('[aria-checked=true]')?.focus();
    const dismissOutside = (event) => { if (!node.contains(event.target)) { cancelLeave(); setOpen(false); } };
    const dismissEscape = (event) => { if (event.key === 'Escape') { cancelLeave(); setOpen(false); } };
    node.ownerDocument.addEventListener('pointerdown', dismissOutside, true);
    node.ownerDocument.addEventListener('keydown', dismissEscape);
    return () => {
      node.ownerDocument.removeEventListener('pointerdown', dismissOutside, true);
      node.ownerDocument.removeEventListener('keydown', dismissEscape);
    };
  }, [open]);

  function close(restoreFocus = false, { suppressTip = !restoreFocus } = {}) {
    cancelLeave();
    if (restoreFocus) {
      setTipSuppressed(suppressTip);
      root.current?.querySelector('[aria-haspopup=menu]')?.focus();
    } else {
      if (suppressTip) setTipSuppressed(true);
      const active = root.current?.ownerDocument?.activeElement;
      if (active && root.current?.contains(active)) active.blur?.();
    }
    setOpen(false);
  }

  function optionRows({ kind, options, preference }) {
    return options.map(([value, text, lang]) => h('button', { key: value ?? 'follow', type: 'button', role: 'menuitemradio',
      'aria-checked': preference === value, tabIndex: -1, onClick: (event) => { setPreference(kind, value); close(isKeyboardClick(event)); },
    }, h('span', { lang }, text), h('span', { 'aria-hidden': true }, preference === value ? '✓' : '')));
  }

  return h('div', { className: 'pg-preference', 'data-overflow-control': kind, 'data-tip-suppressed': tipSuppressed ? 'true' : undefined, ref: root,
    onPointerEnter: () => {
      cancelLeave();
      if (tipSuppressed) setTipSuppressed(false);
    },
    onPointerLeave: (event) => {
      if (tipSuppressed) setTipSuppressed(false);
      if (!open || combined || event.pointerType === 'touch') return;
      cancelLeave();
      leaveTimer.current = setTimeout(() => {
        leaveTimer.current = null;
        close(false);
      }, 150);
    },
    onBlur: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) { cancelLeave(); setOpen(false); } },
    onKeyDown: (event) => {
      if (event.key !== 'Escape') return;
      if (open) { event.preventDefault(); event.stopPropagation(); close(true); }
      else setTipSuppressed(true);
    },
  },
  h('button', { type: 'button', className: 'pg-controller-icon',
    'aria-label': label, 'aria-describedby': open ? undefined : id + '-tip', 'aria-haspopup': 'menu',
    'aria-expanded': open, 'aria-controls': open ? id : undefined,
    onFocus: () => { if (tipSuppressed) setTipSuppressed(false); },
    onPointerEnter: (event) => {
      if (tipSuppressed) setTipSuppressed(false);
      if (combined || event.pointerType === 'touch') return;
      openMenu(false);
    },
    onPointerLeave: () => {
      if (tipSuppressed) setTipSuppressed(false);
    },
    onClick: (event) => {
      if (open) close(isKeyboardClick(event));
      else openMenu(!isPointerClick(event));
    }, onKeyDown: (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault(); openMenu(true);
        if (open) root.current?.querySelector('[aria-checked=true]')?.focus();
      }
    },
  }, preferenceIcon(kind)),
  open ? h('div', { id, role: 'menu', 'aria-label': label, className: 'pg-preference-menu',
    onKeyDown: (event) => {
      const rows = Array.from(event.currentTarget.querySelectorAll('[role=menuitemradio],[role=menuitem]'));
      const index = rows.indexOf(event.target);
      const target = { ArrowDown: (index + 1) % rows.length, ArrowUp: (index + rows.length - 1) % rows.length, Home: 0, End: rows.length - 1 }[event.key];
      if (target !== undefined) { event.preventDefault(); rows[target].focus(); }
    },
  }, combined ? [
    ...menus.map((menu) => h('div', { key: menu.kind, role: 'group', 'aria-label': menu.label, 'data-overflow-control': menu.kind },
      h('div', { className: 'pg-preference-heading', 'aria-hidden': true }, menu.label), optionRows(menu))),
    onSettings || onHelp ? h('div', { key: 'actions', role: 'group', 'aria-label': msg('更多', 'More') },
      onSettings ? h('button', { type: 'button', role: 'menuitem', 'data-overflow-control': 'settings', tabIndex: -1, onClick: () => { close(false); onSettings(); } },
        h('span', null, msg('设置', 'Settings'))) : null,
      onHelp ? h('button', { type: 'button', role: 'menuitem', 'aria-haspopup': 'dialog', 'data-overflow-control': 'help', tabIndex: -1, onClick: (event) => { close(isKeyboardClick(event)); onHelp(); } },
        h('span', null, msg('帮助', 'Help'))) : null) : null,
  ] : optionRows(menus[0]))
    : h('span', { className: 'pg-preference-tip', role: 'tooltip', id: id + '-tip' }, label + (selectedLabel ? ' · ' + selectedLabel : '')));
}

export function PreferenceSetting({ kind }) {
  const { label, options, preference } = appearance(kind);
  return h('div', { className: 'pg-settings-preference' },
    h('div', null, h('span', null, label), kind === 'language' ? h('small', null,
      msg('题面正文、聊天记录和你的输入保留原文', 'Challenge text, chats, and your input keep their original language')) : null),
    h('div', { className: 'pg-settings-segmented', role: 'group', 'aria-label': label },
      options.map(([value, text, lang]) => h('button', { key: value ?? 'follow', type: 'button', lang,
        'aria-pressed': preference === value, onClick: () => setPreference(kind, value) }, text))));
}
