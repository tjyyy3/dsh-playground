import * as React from 'react';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { h } from '../shared/react.js';

const ACTIVE_CONTROLLERS_KEY = 'playground.controller.activeByWorkspace';
const DEFAULT_TITLE_PATTERN = /^Playground 主控(?:\s*#\d+)?\s*·/;

export function loadActiveController(workspaceId) {
  if (!workspaceId) return '';
  try {
    const raw = window.localStorage?.getItem(ACTIVE_CONTROLLERS_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && typeof parsed[workspaceId] === 'string'
      ? parsed[workspaceId]
      : '';
  } catch {
    return '';
  }
}

export function saveActiveController(workspaceId, sessionId) {
  if (!workspaceId) return;
  try {
    const raw = window.localStorage?.getItem(ACTIVE_CONTROLLERS_KEY);
    const current = raw ? JSON.parse(raw) : {};
    const next = current && typeof current === 'object' ? { ...current } : {};
    if (sessionId) next[workspaceId] = sessionId;
    else delete next[workspaceId];
    window.localStorage?.setItem(ACTIVE_CONTROLLERS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function controllerDisplayLabel(item, showIndex) {
  if (!item) return msg('工作区主控', 'Workspace controller');
  if (item.title && !DEFAULT_TITLE_PATTERN.test(item.title)) return item.title;
  return showIndex
    ? msg(`主控 #${item.index}`, `Controller #${item.index}`)
    : msg('工作区主控', 'Workspace controller');
}

export function ControllerSwitcher({ controllers = [], activeId = '', sessionsById = {}, taskCountsByController = {}, busy = false, onSelect, onCreate }) {
  usePluginLanguage();
  const list = Array.isArray(controllers) ? controllers : [];
  const isBlankOf = (item) => sessionsById[item.sessionId]?.blank ?? item.blank === true;
  const persisted = list.filter((item) => !isBlankOf(item));
  const activeItem = list.find((item) => item.sessionId === activeId) || (activeId ? { sessionId: activeId, index: 1 } : null);
  const activeIsDraft = Boolean(activeItem && isBlankOf(activeItem) && persisted.length > 0);
  // An unused blank controller appears only while active.
  const visibleItems = activeIsDraft ? [...persisted, activeItem] : (persisted.length ? persisted : list);
  const activeRunning = sessionsById[activeId]?.running === true;
  const triggerText = activeIsDraft ? msg('新主控', 'New controller') : controllerDisplayLabel(activeItem, persisted.length > 1);
  return useChatSwitcher({
    activeId, activeIsDraft, activeRunning, triggerText, busy, onSelect, onCreate,
    triggerLabel: activeRunning
      ? msg(`切换或新建主控（当前：${triggerText}，运行中）`, `Switch or create controller (active: ${triggerText}, running)`)
      : msg(`切换或新建主控（当前：${triggerText}）`, `Switch or create controller (active: ${triggerText})`),
    menuLabel: msg('工作区主控列表', 'Workspace controllers'),
    groupLabel: msg('已有主控', 'Existing controllers'),
    createDisabled: activeIsDraft,
    createLabel: activeIsDraft ? msg('当前已在新主控草稿', 'Already in new draft') : msg('新建主控', 'New controller'),
    items: visibleItems.map((item) => ({
      ...item, running: sessionsById[item.sessionId]?.running === true,
      label: activeIsDraft && item.sessionId === activeId ? triggerText : controllerDisplayLabel(item, persisted.length > 1 || activeIsDraft),
      taskCount: Number(taskCountsByController[item.sessionId] || 0),
    })),
  });
}

export function useChatSwitcher({ items, activeId, activeIsDraft, activeRunning, triggerText, triggerLabel,
  menuLabel, groupLabel, createLabel, createDisabled = false, busy, onSelect, onCreate }) {
  const [open, setOpen] = React.useState(false);
  const rootRef = React.useRef(null);
  const triggerRef = React.useRef(null);
  const menuRef = React.useRef(null);

  const menuItems = () => [...(menuRef.current?.querySelectorAll?.('button:not([disabled])') ?? [])];

  React.useEffect(() => {
    if (!open) return undefined;
    const items = menuItems();
    const initial = items.find((node) => node.getAttribute?.('aria-checked') === 'true') || items[0];
    initial?.focus?.();
    const doc = rootRef.current?.ownerDocument ?? globalThis.document;
    if (!doc?.addEventListener) return undefined;
    const onPointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus?.();
      }
    };
    doc.addEventListener('pointerdown', onPointerDown);
    doc.addEventListener('keydown', onKeyDown);
    return () => {
      doc.removeEventListener('pointerdown', onPointerDown);
      doc.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const onMenuKeyDown = (event) => {
    const items = menuItems();
    if (!items.length) return;
    const doc = rootRef.current?.ownerDocument ?? globalThis.document;
    const index = items.indexOf(doc?.activeElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[(index + 1 + items.length) % items.length]?.focus?.();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[(index - 1 + items.length) % items.length]?.focus?.();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus?.();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus?.();
    }
  };

  if (!onSelect && !onCreate) {
    return h('span', null, triggerText);
  }

  return h('div', { className: 'pg-controller-switcher', ref: rootRef },
    h('button', {
      type: 'button',
      ref: triggerRef,
      className: 'pg-controller-switcher-btn',
      disabled: busy,
      title: activeId || undefined,
      'aria-haspopup': 'menu',
      'aria-expanded': open,
      'aria-label': triggerLabel,
      onClick: () => setOpen((previous) => !previous),
    },
    activeRunning
      ? h('span', { className: 'pg-controller-switcher-dot', 'data-running': 'true', 'aria-hidden': true })
      : activeIsDraft
        ? h('span', { className: 'pg-controller-switcher-dot', 'data-draft': 'true', 'aria-hidden': true })
        : null,
    h('span', { className: 'pg-controller-switcher-label' }, triggerText),
    h('svg', { width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      h('path', { d: 'M3 4.5 6 7.5l3-3' }))),
    open ? h('div', {
      ref: menuRef,
      className: 'pg-controller-switcher-menu',
      role: 'menu',
      'aria-label': menuLabel,
      onKeyDown: onMenuKeyDown,
    },
      items.length ? h('div', { className: 'pg-controller-switcher-list', role: 'group', 'aria-label': groupLabel },
        items.map((item) => {
          const isCurrent = item.sessionId === activeId;
          const { running, taskCount } = item;
          const meta = item.archived
            ? msg('已归档', 'Archived')
            : running
              ? msg('运行中', 'Running')
              : activeIsDraft && isCurrent
                ? msg('未发送', 'Draft')
                : taskCount > 0
                  ? msg(`${taskCount} 任务`, `${taskCount} ${taskCount === 1 ? 'task' : 'tasks'}`)
                  : null;
          return h('button', {
            key: item.sessionId,
            type: 'button',
            role: 'menuitemradio',
            className: 'pg-controller-switcher-item',
            'aria-checked': isCurrent,
            disabled: busy || item.archived,
            onClick: () => {
              setOpen(false);
              if (!isCurrent && !item.archived) onSelect?.(item.sessionId);
            },
          },
          h('span', { className: 'pg-controller-switcher-item-main' },
            h('span', { className: 'pg-controller-switcher-check', 'aria-hidden': true }, isCurrent ? '✓' : ''),
            h('span', { className: 'pg-controller-switcher-item-title' }, item.label)),
          meta ? h('span', { className: 'pg-controller-switcher-meta' }, meta) : null);
        })) : null,
      onCreate ? h('div', { className: 'pg-controller-switcher-footer' },
        h('button', {
          type: 'button',
          role: 'menuitem',
          className: 'pg-controller-switcher-new',
          disabled: busy || createDisabled,
          onClick: () => {
            setOpen(false);
            if (!createDisabled) return onCreate();
          },
        },
        h('svg', { width: 13, height: 13, viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', 'aria-hidden': true },
          h('circle', { cx: 7, cy: 7, r: 5.5 }),
          h('path', { d: 'M7 4.5v5M4.5 7h5' })),
        h('span', null, createLabel))) : null) : null);
}
