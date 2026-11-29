import * as React from 'react';
import { challengeProgress } from './progress.js';

export function useChallengeDetailProgress({ detail, active = true, account, webBase, query, controllerRows, taskSessions }) {
  const [history, setHistory] = React.useState(null);
  const signedIn = account != null && account !== '';
  React.useEffect(() => {
    if (!signedIn || !active || !webBase || !detail) {
      setHistory(null);
      return;
    }
    const abort = new AbortController();
    const input = { action: 'my_attempts', challengeId: String(detail.id), limit: 1 };
    void Promise.resolve().then(() => query(input, abort.signal)).then((result) => {
      if (!abort.signal.aborted && result?.ok === true) setHistory({ account, webBase, query, detail, result });
    }).catch(() => {});
    return () => abort.abort();
  }, [active, account, webBase, query, detail]);

  if (!detail) return undefined;
  const current = active && signedIn && history?.account === account && history.webBase === webBase &&
    history.query === query && history.detail === detail ? history.result : undefined;
  return challengeProgress(detail.id, controllerRows, taskSessions, current, webBase, account);
}
