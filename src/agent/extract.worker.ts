/// <reference lib="webworker" />
import { detect, type Detection } from '../domain/extract.ts';
import type { TextRun } from '../domain/types.ts';

export interface DetectRequest {
  requestId: number;
  runs: TextRun[];
  minConfidence: number;
}

export type DetectResponse =
  | { requestId: number; ok: true; detections: Detection[] }
  | { requestId: number; ok: false; error: string };

// Classification is cheap per string but a dense drawing set can hold tens of
// thousands of runs, so it runs here to keep scrolling and review smooth.
self.onmessage = (e: MessageEvent<DetectRequest>) => {
  const { requestId, runs, minConfidence } = e.data;
  try {
    const detections = detect(runs, minConfidence);
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ requestId, ok: true, detections } satisfies DetectResponse);
  } catch (err) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({
      requestId,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies DetectResponse);
  }
};
