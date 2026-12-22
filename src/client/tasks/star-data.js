import * as React from 'react';
import { msg } from '../shared/preferences.js';
import { useRequestScope } from '../shared/request-scope.js';
import { sampleParticipantHistory } from './star-model.js';

/**
 * Adapter slot for the future Host `participant_history` provider. The expected
 * result shape (issue #256 host contract) keeps scoreMax per attempt
 * (`scoringState.scoreMax`), `competitions` tags per attempt, and undated entries
 * (attempts without a valid submission time). V1 renders the synthetic sample only.
 */
export function fromParticipantHistory(result) {
  return result;
}

/**
 * Participant history for the star map. Mirrors `useHistory` scope semantics:
 * data belongs to one request scope, a scope change clears it (a new account never
 * flashes the previous account's scores) and a late response whose scope is no
 * longer current is dropped. The default provider is the synthetic sample and never
 * issues a platform request, so switching between the list and star layouts cannot
 * trigger any query. Tests can inject a `fetcher` to exercise the async paths.
 */
export function useParticipantHistory(query, active, { account, authRevision, platformBase }, { provider = 'sample', fetcher } = {}) {
  const dataScope = useRequestScope([account, authRevision, platformBase, provider, fetcher]);
  const [data, setData] = React.useState({});
  const current = data.scope === dataScope ? data : {};
  const activeRef = React.useRef(active);
  React.useLayoutEffect(() => { activeRef.current = active; }, [active]);
  const load = async () => {
    const read = dataScope.begin('participant');
    if (!read) return;
    setData((previous) => ({ ...(previous.scope === dataScope ? previous : {}), scope: dataScope, busy: true, error: '', errorCode: undefined }));
    try {
      if (!activeRef.current) return;
      const raw = provider === 'sample' ? { ok: true, items: sampleParticipantHistory(), partial: false } : await fetcher?.(read.signal);
      if (!read.isCurrent()) return; // the account switched or a newer read superseded this one
      const result = fromParticipantHistory(raw);
      if (!result || result.ok === false || !Array.isArray(result.items)) {
        throw new Error(msg('参赛履历读取失败。', 'Could not load the participation history.'));
      }
      setData({ scope: dataScope, source: provider, items: result.items, partial: result.partial === true, busy: false, error: '', loadedAt: Date.now() });
    } catch (failure) {
      if (read.isCurrent()) {
        setData((previous) => ({ ...(previous.scope === dataScope ? previous : {}), scope: dataScope, busy: false,
          error: failure?.message || msg('参赛履历读取失败。', 'Could not load the participation history.') }));
      }
    } finally { read.finish(); }
  };
  const idle = () => setData((previous) => previous.scope === dataScope && previous.busy ? { ...previous, busy: false } : previous);
  React.useEffect(() => {
    if (!active) { dataScope.abort('participant'); idle(); return; }
    void load();
    return () => { dataScope.abort('participant'); idle(); };
  }, [active, dataScope]);
  return { ...current, reload: () => void load(), isCurrent: dataScope.isCurrent };
}
