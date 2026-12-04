import * as React from 'react';
import { msg } from './preferences.js';
import { h } from './react.js';
import { useRequestScope } from './request-scope.js';

export const repository = 'https://github.com/tjyyy3/dsh-playground';
const feedback = repository + '/issues';

export function useFeedbackLink({ copyOnOpenFailure = true } = {}) {
  const scope = useRequestScope([]);
  const [status, setStatus] = React.useState(null);
  const desktop = window.location?.protocol === 'dsh-app:' && window.location.hostname === 'app';
  const openFeedback = async (event) => {
    if (event.defaultPrevented || ![0, 1].includes(event.button)) return;
    scope.abort('copy');
    setStatus(null);
    // Desktop passes HTTPS links to the system browser without reporting the result.
    if (desktop || event.button === 1 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    let popup;
    try {
      // An isolated window.open call returns null even when it opens a tab.
      popup = window.open('about:blank', '_blank');
      if (popup && !popup.closed) {
        popup.opener = null;
        const link = popup.document.createElement('a');
        link.href = feedback;
        link.rel = 'noreferrer';
        link.click();
        return;
      }
    } catch {
      popup?.close();
    }
    if (!copyOnOpenFailure) {
      setStatus('manual');
      return;
    }

    const request = scope.begin('copy');
    if (!request) return;
    try {
      await navigator.clipboard.writeText(feedback);
      if (request.isCurrent()) setStatus('copied');
    } catch {
      if (request.isCurrent()) setStatus('manual');
    } finally {
      request.finish();
    }
  };

  return {
    link: h('a', { className: 'pg-feedback-link', href: feedback, target: '_blank', rel: 'noopener noreferrer',
      onClick: openFeedback, onAuxClick: openFeedback },
      msg('反馈问题', 'Report an issue'), h('span', { 'aria-hidden': true }, ' ↗')),
    fallback: h(React.Fragment, null,
      h('div', { className: 'pg-feedback-status', role: 'status' },
        status ? msg('无法打开链接。', 'Could not open the link. ') : null,
        status ? status === 'copied' ? msg('已复制反馈地址。', 'Feedback address copied.')
          : msg('请选择下方地址手动复制。', 'Select the address below to copy it.') : null),
      status === 'manual' && h('input', { className: 'pg-input pg-feedback-address', readOnly: true,
        value: feedback, 'aria-label': msg('反馈地址', 'Feedback address') })),
  };
}
