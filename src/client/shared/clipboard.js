import * as React from 'react';
import { msg } from './preferences.js';
import { h } from './react.js';

export function copyButton({ label, copied, copiedLabel = msg('已复制', 'Copied'), manual, className = 'pg-button', ...props }) {
  const manualLabel = manual === undefined ? undefined : msg('请选中复制', 'Select to copy');
  return h('button', {
    type: 'button', className: `${className} pg-copy-button`, ...props,
    'data-copy-label': label, 'data-copy-alternate': manualLabel ?? copiedLabel,
    'data-copied': copied ? 'true' : undefined, 'aria-live': 'polite',
  }, h('span', null, copied ? copiedLabel : manual ? manualLabel : label));
}

// Text, image and download actions in one view compete for the same feedback.
export function useCopyFeedback(dependencies = []) {
  const scope = React.useMemo(() => ({ mounted: false, timer: null }), dependencies);
  const generation = React.useRef(0);
  const [result, setResult] = React.useState(null);
  const feedback = result?.scope === scope ? result : null;

  React.useLayoutEffect(() => {
    scope.mounted = true;
    return () => {
      scope.mounted = false;
      generation.current += 1;
      clearTimeout(scope.timer);
    };
  }, [scope]);

  const reset = () => {
    if (!scope.mounted) return;
    generation.current += 1;
    clearTimeout(scope.timer);
    setResult(null);
  };
  const begin = () => {
    if (!scope.mounted) return;
    reset();
    const token = generation.current;
    return (value, duration) => {
      if (token !== generation.current) return;
      setResult({ ...value, scope });
      if (duration) {
        scope.timer = setTimeout(() => {
          if (token === generation.current) setResult(null);
        }, duration);
      }
    };
  };
  const copyText = async (value, key) => {
    const publish = begin();
    if (!publish) return;
    try {
      await globalThis.navigator.clipboard.writeText(value);
    } catch {
      publish({ status: 'fallback', key, value });
      return;
    }
    publish({ status: 'copied', key }, 2500);
  };
  return { feedback, copyText, begin, reset };
}
