export function abortError(signal) {
  if (signal?.reason !== undefined) return signal.reason;
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

export function raceWithAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise((resolvePromise, rejectPromise) => {
    const onAbort = () => rejectPromise(abortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolvePromise(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        rejectPromise(error);
      },
    );
  });
}

export function createSingleflight({
  inFlight,
  counters,
  currentNow,
  generationSnapshot,
  setMemory,
  scheduleDiskWrite,
}) {
  return function startFetch(meta, fetcher, { background = false, expectedGeneration, signal } = {}) {
    if (!background) signal?.throwIfAborted();
    const generation = expectedGeneration ?? generationSnapshot(meta);
    let flight = inFlight.get(meta.entryKey);
    const coalesced = Boolean(flight && flight.generation === generation && !flight.controller.signal.aborted);
    if (coalesced) {
      counters.coalesced += 1;
      if (background) flight.background = true;
      else flight.waiters += 1;
    } else {
      const controller = new AbortController();
      flight = {
        meta,
        generation,
        background,
        controller,
        waiters: background ? 0 : 1,
        settled: false,
        promise: null,
      };
      if (generationSnapshot(meta) === generation) {
        inFlight.set(meta.entryKey, flight);
      }
      const invoke = () => {
        try {
          return Promise.resolve(fetcher({ signal: controller.signal }));
        } catch (error) {
          return Promise.reject(error);
        }
      };
      flight.promise = invoke()
        .then((value) => {
          if (controller.signal.aborted) {
            counters.staleInFlightDropped += 1;
            throw abortError(controller.signal);
          }
          if (meta.validate && !meta.validate(value)) {
            throw new Error(`read-cache value failed validation for ${meta.namespace}:${meta.key}`);
          }
          const writtenAt = currentNow();
          if (!controller.signal.aborted && generationSnapshot(meta) === generation && inFlight.get(meta.entryKey) === flight) {
            setMemory(meta.entryKey, { meta, data: value, writtenAt, source: 'memory' });
            scheduleDiskWrite(meta, value, writtenAt, generation);
          } else {
            counters.staleInFlightDropped += 1;
          }
          return { value, writtenAt };
        })
        .finally(() => {
          flight.settled = true;
          if (inFlight.get(meta.entryKey) === flight) inFlight.delete(meta.entryKey);
        });
      // Prevent unhandled rejection if every foreground waiter aborts and detaches.
      flight.promise.catch(() => {});
    }

    if (background) {
      return flight.promise;
    }

    let released = false;
    const release = (aborted, reason) => {
      if (released) return;
      released = true;
      flight.waiters = Math.max(0, flight.waiters - 1);
      if (aborted && !flight.settled && !flight.background && flight.waiters === 0) {
        if (inFlight.get(meta.entryKey) === flight) inFlight.delete(meta.entryKey);
        flight.controller.abort(reason);
      }
    };

    if (!signal) {
      return flight.promise.finally(() => release(false));
    }
    if (signal.aborted) {
      const err = abortError(signal);
      release(true, err);
      return Promise.reject(err);
    }

    return new Promise((resolvePromise, rejectPromise) => {
      const onAbort = () => {
        const err = abortError(signal);
        release(true, err);
        rejectPromise(err);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      flight.promise.then(
        (value) => {
          signal.removeEventListener('abort', onAbort);
          release(false);
          resolvePromise(value);
        },
        (error) => {
          signal.removeEventListener('abort', onAbort);
          release(false);
          rejectPromise(error);
        },
      );
    });
  };
}
