# Drawing Review

A browser tool for reviewing engineering drawings with an agent in the loop. The agent reads a PDF drawing and proposes the callouts it finds: diameters, radii, threads, toleranced dimensions, GD&T frames, surface finish and notes. A person then works through the queue and accepts, corrects or rejects each one. Every action, by the agent or the person, goes into an append-only log that can be exported, imported and replayed. Reviewed callouts can be pinned to the matching feature on a 3D model of the part, so the drawing and the geometry stay connected.

I built this to explore the interface side of a problem I find interesting: models are getting good at reading technical documents, but a manufacturing engineer still has to trust the result before it drives a router or a CNC program. The hard part is the review experience, not the extraction.

## Running it

```bash
npm install
npm run dev
```

Open the printed URL. A sample bracket drawing and its STL model load automatically. Click **Run agent**, then review with the keyboard:

| Key | Action |
| --- | --- |
| J / K | Next / previous item |
| A | Accept |
| R | Reject |
| E | Correct (edit kind, value, tolerance) |
| P | Pin the callout on the 3D model |
| Esc | Clear selection |

You can also drop your own PDF or STL onto the window, draw boxes by hand with **Draw box**, and zoom with Ctrl/Cmd + scroll.

```bash
npm test          # domain tests (node:test, no browser needed)
npm run typecheck
npm run build
npm run samples   # regenerate the sample PDF and STL
```

## How it is put together

```
src/
  domain/      Pure TypeScript, no React or browser APIs
    types.ts     Annotation, Feature, ReviewEvent
    review.ts    Event reducer, replay, summary metrics
    extract.ts   Callout recognition and text-run merging
    geometry.ts  Text bounds for rotated runs
  agent/       Agent interface, baseline agent, Web Worker
  pdf/         pdf.js loading, virtualized viewer, SVG annotation overlay
  review/      Review queue, correction form, audit log
  three/       three.js model viewer with PMI pins
  state/       React hook around the reducer, with per-document persistence
```

A few decisions worth calling out:

**The log is the source of truth.** Every change is an event (`proposed`, `accepted`, `corrected` with before and after, `rejected`, `pinned`, and so on), and the current state is a fold over those events. That gives a full audit trail for free, makes undo and replay straightforward, and means the state that gets exported is exactly the state on screen. The reducer is pure and tested on its own.

**Agents use the same tools as people.** An agent gets an `AgentTools` object: read the text on a page, see what is already annotated, propose a detection. Those are the same operations the UI performs, so whatever an agent does shows up in the same queue and goes through the same review. Swapping the baseline for an LLM or a vision model means writing one new `Agent`, with no UI changes.

**Agent quality is measured, not assumed.** The review panel shows agent precision: the share of decided proposals that a person accepted without changes. Corrections stay marked as corrected even after acceptance, so disagreement with the model is never hidden.

**Rendering scales with what is on screen, not with document size.** Only pages near the viewport get a canvas, and off-screen pages release their backing store. Pages render to an offscreen canvas and swap in when ready, so zooming never flashes blank. Canvas size is capped so deep zoom cannot exhaust GPU memory. Annotations are drawn in page units through the SVG `viewBox`, so zoom changes one transform instead of re-laying out thousands of boxes. Recognition runs in a Web Worker, and results are committed one page at a time.

**Text geometry handles rotation.** Vertical dimensions are common on drawings, and pdf.js reports them as rotated runs. Bounds come from the glyph matrix, not from an assumption that text is horizontal.

**The 3D view renders on demand.** It draws a frame only when the camera moves or the pins change, so an idle viewer costs nothing.

## What the baseline agent does and does not do

The included agent is a rule-based recognizer. It reads text that pdf.js extracts, joins fragments on the same line, and matches them against patterns for common callouts. On the sample drawing it finds every dimension and GD&T frame and ignores the title block. It misses `CHAMFER 1.0 X 45°`, which is a fair example of why review matters.

It cannot read scanned drawings, since there is no text layer, and it does not associate a callout with the geometry it controls. Both are natural next steps:

- An LLM agent that receives page text and an image crop, and returns structured features through the same `propose` tool
- OCR or a vision model for raster drawings
- STEP import (for example through `occt-import-js`) with PMI read from AP242 files, so 3D pins can be suggested instead of placed by hand
- Linking each callout to its leader line and target feature in the 2D geometry

## Stack

React 19, TypeScript, Vite, pdf.js, three.js, Web Workers. Tests use Node's built-in test runner.
