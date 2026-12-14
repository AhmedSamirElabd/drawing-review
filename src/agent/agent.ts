import type { Detection } from '../domain/extract.ts';
import type { Annotation, Rect, TextRun } from '../domain/types.ts';
import type { DetectRequest, DetectResponse } from './extract.worker.ts';

/**
 * The tools an agent works with. They are the same operations the UI uses,
 * so anything an agent proposes is something a person could have done by hand,
 * and it lands in the same review queue.
 */
export interface AgentTools {
  pageCount: number;
  getText(page: number): Promise<TextRun[]>;
  existing(page: number): Annotation[];
  propose(detection: Detection): void;
  progress(done: number, total: number): void;
  signal: AbortSignal;
}

export interface Agent {
  id: string;
  label: string;
  run(tools: AgentTools): Promise<void>;
}

/** Intersection over union of two rects. */
export function iou(a: Rect, b: Rect): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const uni = a.w * a.h + b.w * b.h - inter;
  return uni <= 0 ? 0 : inter / uni;
}

class WorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (d: Detection[]) => void; reject: (e: Error) => void }>();

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./extract.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<DetectResponse>) => {
      const p = this.pending.get(e.data.requestId);
      if (!p) return;
      this.pending.delete(e.data.requestId);
      if (e.data.ok) p.resolve(e.data.detections);
      else p.reject(new Error(e.data.error));
    };
    w.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(e.message || 'Extraction worker failed'));
      this.pending.clear();
      this.worker?.terminate();
      this.worker = null;
    };
    this.worker = w;
    return w;
  }

  detect(runs: TextRun[], minConfidence: number): Promise<Detection[]> {
    const requestId = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      this.ensure().postMessage({ requestId, runs, minConfidence } satisfies DetectRequest);
    });
  }
}

const sharedWorker = new WorkerClient();

/** Baseline agent: rule-based callout recognition, run off the main thread. */
export const heuristicAgent: Agent = {
  id: 'heuristic-v1',
  label: 'Heuristic callout finder',
  async run(tools) {
    for (let page = 1; page <= tools.pageCount; page++) {
      if (tools.signal.aborted) return;
      const runs = await tools.getText(page);
      const detections = await sharedWorker.detect(runs, 0.5);
      // Skip anything that overlaps an existing annotation, so running the
      // agent twice, or after a person has drawn boxes, does not duplicate work.
      const existing = tools.existing(page);
      for (const d of detections) {
        if (tools.signal.aborted) return;
        if (existing.some((a) => iou(a.rect, d.rect) > 0.4)) continue;
        tools.propose(d);
      }
      tools.progress(page, tools.pageCount);
    }
  },
};
