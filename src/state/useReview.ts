import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { apply, emptyReview, replay, type ReviewState } from '../domain/review.ts';
import type { ReviewEvent } from '../domain/types.ts';

type Action =
  | { type: 'batch'; events: ReviewEvent[] }
  | { type: 'load'; key: string | null; state: ReviewState };

/** The review state plus the document it belongs to, so saves never cross documents. */
interface Keyed {
  key: string | null;
  review: ReviewState;
}

function reducer(current: Keyed, action: Action): Keyed {
  switch (action.type) {
    case 'batch':
      return { ...current, review: action.events.reduce(apply, current.review) };
    case 'load':
      return { key: action.key, review: action.state };
  }
}

const storageKey = (docKey: string) => `drawing-review:${docKey}`;

function readSaved(docKey: string): ReviewState {
  try {
    const raw = localStorage.getItem(storageKey(docKey));
    return raw ? replay(JSON.parse(raw) as ReviewEvent[]) : emptyReview();
  } catch {
    // Storage can be unavailable or hold a log from an older version; start clean.
    return emptyReview();
  }
}

/**
 * Review state for one document. Invalid transitions (accepting a rejected
 * item, say) are caught and surfaced as an error message instead of crashing
 * the reducer, and the log is saved per document so a reload keeps the work.
 */
export function useReview(docKey: string | null) {
  const [keyed, dispatch] = useReducer(reducer, { key: null, review: emptyReview() });
  const state = keyed.review;
  const [error, setError] = useState<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const loaded = docKey ? readSaved(docKey) : emptyReview();
    stateRef.current = loaded;
    dispatch({ type: 'load', key: docKey, state: loaded });
  }, [docKey]);

  useEffect(() => {
    // Until the load above has landed, the state still belongs to the
    // previous document; saving it now would overwrite the new one's history.
    if (!keyed.key || keyed.key !== docKey) return;
    try {
      localStorage.setItem(storageKey(keyed.key), JSON.stringify(keyed.review.log));
    } catch {
      // Quota or privacy mode. The session still works; it just will not survive a reload.
    }
  }, [docKey, keyed]);

  const record = useCallback((event: ReviewEvent | ReviewEvent[]) => {
    const events = Array.isArray(event) ? event : [event];
    try {
      // Validate against the latest state before dispatching, so the error
      // can be shown to the user rather than thrown inside React's reducer.
      // Advancing the ref here also keeps several calls in one tick consistent.
      stateRef.current = events.reduce(apply, stateRef.current);
      dispatch({ type: 'batch', events });
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const importLog = useCallback((log: ReviewEvent[]) => {
    try {
      const loaded = replay(log);
      stateRef.current = loaded;
      dispatch({ type: 'load', key: docKey, state: loaded });
      setError(null);
    } catch (err) {
      setError(`Could not import log: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [docKey]);

  const reset = useCallback(() => {
    stateRef.current = emptyReview();
    dispatch({ type: 'load', key: docKey, state: stateRef.current });
  }, [docKey]);

  return { state, stateRef, record, importLog, reset, error, clearError: () => setError(null) };
}
