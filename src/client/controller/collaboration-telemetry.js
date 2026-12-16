import * as React from 'react';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { collaborationMapCss } from './collaboration-map-styles.js';
import { workerCaption, workerTitle, workerUpdated } from './collaboration-model.js';

/** onOpen(row) receives the caption's worker, or undefined when there are no workers. */
export function CollaborationTelemetry({ rows, onOpen, controllerRunning = false, pendingCount = 0, mapOpen = false }) {
  usePluginLanguage();
  const [observed, setObserved] = React.useState(() => new Map());
  React.useEffect(() => {
    if (rows === undefined) return;
    setObserved((previous) => {
      let changed = false;
      const next = new Map(rows.filter((row) => row.category !== 'maintenance').map((row) => {
        const before = previous.get(row.childId);
        const fingerprint = JSON.stringify([row.state, workerCaption(row), row.liveEnd?.stopReason, workerUpdated(row)]);
        if (before?.fingerprint === fingerprint) return [row.childId, before];
        changed = true;
        // Older hosts have no update timestamp. Track observed changes, not polling order.
        return [row.childId, { fingerprint, time: before ? Date.now() : workerUpdated(row) }];
      }));
      return changed || next.size !== previous.size ? next : previous;
    });
  }, [rows]);
  const workers = (rows ?? []).filter((row) => row.category !== 'maintenance');
  if (!workers.length && !controllerRunning && pendingCount === 0) return null;
  const running = workers.filter((row) => row.state === 'running');
  const updated = (row) => Math.max(workerUpdated(row), observed.get(row.childId)?.time ?? 0);
  const relevant = (running.length ? running : workers).reduce((latest, row) => !latest || updated(row) > updated(latest) ? row : latest, undefined);
  const runningLabel = !running.length && controllerRunning ? msg('主控运行中', 'Controller running')
    : msg(`${running.length} 运行中`, `${running.length} running`);
  const counts = `${runningLabel} · ${msg(`${pendingCount} 待处理`, `${pendingCount} pending`)}`;
  const caption = relevant ? `${workerTitle(relevant)} · ${workerCaption(relevant)}`
    : controllerRunning ? msg('正在主控对话中执行', 'Working in controller chat') : msg('工作区事项待处理', 'Workspace items need attention');
  const action = mapOpen ? msg('返回主控对话', 'Return to controller chat') : msg('打开协同图谱', 'Open collaboration map');
  return h(React.Fragment, null, h('style', null, collaborationMapCss),
    h('button', { type: 'button', className: 'pg-collaboration-telemetry', 'data-running': Boolean(running.length || controllerRunning),
      'aria-pressed': mapOpen, title: action, 'aria-label': `${action} · ${counts} · ${caption}`, onClick: () => onOpen(relevant) },
    h('span', { className: 'pg-collaboration-telemetry-count' },
      h('span', { className: 'pg-collaboration-telemetry-dot', 'aria-hidden': true }),
      h('span', { className: 'pg-collaboration-telemetry-label' }, runningLabel)),
    h('span', { className: 'pg-collaboration-telemetry-count', 'data-pending': Boolean(pendingCount) },
      pendingCount ? h('span', { className: 'pg-collaboration-telemetry-dot', 'aria-hidden': true }) : null,
      msg(`${pendingCount} 待处理`, `${pendingCount} pending`)),
    h('span', { className: 'pg-collaboration-caption', title: caption }, caption)));
}
