import type { Annotation, AnnotationStatus, ReviewEvent } from './types.ts';

export interface ReviewState {
  /** Annotations keyed by id, in insertion order. */
  annotations: Map<string, Annotation>;
  /** The full, append-only history. */
  log: ReviewEvent[];
}

export const emptyReview = (): ReviewState => ({ annotations: new Map(), log: [] });

export class ReviewError extends Error {}

function requireAnnotation(state: ReviewState, id: string): Annotation {
  const a = state.annotations.get(id);
  if (!a) throw new ReviewError(`Unknown annotation ${id}`);
  return a;
}

function withStatus(a: Annotation, status: AnnotationStatus): Annotation {
  return { ...a, status };
}

/**
 * Applies one event to the state. Pure: returns a new state and leaves the
 * input untouched, so React can compare by reference and history can be
 * replayed from the log alone.
 */
export function apply(state: ReviewState, event: ReviewEvent): ReviewState {
  const next = new Map(state.annotations);

  switch (event.type) {
    case 'proposed': {
      if (next.has(event.annotation.id)) throw new ReviewError(`Duplicate id ${event.annotation.id}`);
      next.set(event.annotation.id, { ...event.annotation, status: 'proposed', createdBy: event.by });
      break;
    }
    case 'created': {
      if (next.has(event.annotation.id)) throw new ReviewError(`Duplicate id ${event.annotation.id}`);
      // A person drawing a box is both proposing and approving it.
      next.set(event.annotation.id, { ...event.annotation, status: 'accepted', createdBy: event.by });
      break;
    }
    case 'accepted': {
      const a = requireAnnotation(state, event.id);
      if (a.status === 'rejected') throw new ReviewError('Reopen a rejected annotation before accepting it');
      // Accepting a corrected annotation keeps it marked as corrected, so the
      // history of disagreement with the agent is not lost.
      next.set(a.id, withStatus(a, a.status === 'corrected' ? 'corrected' : 'accepted'));
      break;
    }
    case 'rejected': {
      const a = requireAnnotation(state, event.id);
      next.set(a.id, withStatus(a, 'rejected'));
      break;
    }
    case 'corrected': {
      const a = requireAnnotation(state, event.id);
      if (a.status === 'rejected') throw new ReviewError('Reopen a rejected annotation before correcting it');
      next.set(a.id, { ...a, feature: event.after, status: 'corrected' });
      break;
    }
    case 'moved': {
      const a = requireAnnotation(state, event.id);
      next.set(a.id, { ...a, rect: event.after });
      break;
    }
    case 'pinned': {
      const a = requireAnnotation(state, event.id);
      next.set(a.id, { ...a, pin: event.after });
      break;
    }
    case 'reopened': {
      const a = requireAnnotation(state, event.id);
      next.set(a.id, withStatus(a, 'proposed'));
      break;
    }
    default: {
      const never: never = event;
      throw new ReviewError(`Unhandled event ${JSON.stringify(never)}`);
    }
  }

  return { annotations: next, log: [...state.log, event] };
}

/** Rebuilds state from a saved log. Used for import and for verifying exports. */
export function replay(log: readonly ReviewEvent[]): ReviewState {
  return log.reduce(apply, emptyReview());
}

export interface ReviewSummary {
  total: number;
  proposed: number;
  accepted: number;
  corrected: number;
  rejected: number;
  /** Share of agent proposals a person accepted without changes. */
  agentPrecision: number | null;
}

export function summarize(state: ReviewState): ReviewSummary {
  const counts = { proposed: 0, accepted: 0, corrected: 0, rejected: 0 };
  let agentDecided = 0;
  let agentAcceptedAsIs = 0;
  for (const a of state.annotations.values()) {
    counts[a.status]++;
    if (a.createdBy.type === 'agent' && a.status !== 'proposed') {
      agentDecided++;
      if (a.status === 'accepted') agentAcceptedAsIs++;
    }
  }
  return {
    total: state.annotations.size,
    ...counts,
    agentPrecision: agentDecided === 0 ? null : agentAcceptedAsIs / agentDecided,
  };
}
