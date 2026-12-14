/**
 * Core data model. Everything the UI shows is derived from an append-only
 * event log, so every human and agent action is recorded and replayable.
 */

/** Rectangle in PDF page units at scale 1, origin top-left, y pointing down. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type FeatureKind =
  | 'diameter'
  | 'radius'
  | 'linear'
  | 'angle'
  | 'thread'
  | 'gdt'
  | 'surface-finish'
  | 'note';

/** A feature callout as it should be stored once a person has signed off on it. */
export interface Feature {
  kind: FeatureKind;
  /** Nominal value in drawing units, when the callout has one. */
  nominal?: number;
  /** Upper and lower tolerance, as signed offsets from nominal. */
  tolerance?: { plus: number; minus: number };
  /** GD&T characteristic, e.g. "position", "flatness". */
  characteristic?: string;
  /** Raw text as it appears on the drawing. */
  text: string;
}

export type AnnotationStatus = 'proposed' | 'accepted' | 'corrected' | 'rejected';

export type Author = { type: 'agent'; id: string } | { type: 'user'; id: string };

/** A 3D point on the part model, in model units. */
export type Vec3 = [number, number, number];

export interface Annotation {
  id: string;
  page: number;
  rect: Rect;
  feature: Feature;
  status: AnnotationStatus;
  /** Who created it. Agent proposals keep their origin even after a person edits them. */
  createdBy: Author;
  /** Model confidence for agent proposals, 0..1. */
  confidence?: number;
  /** Optional link to a location on the 3D model (PMI pin). */
  pin?: Vec3;
}

/** Every change to the annotation set is one of these. Nothing is mutated in place. */
export type ReviewEvent =
  | { type: 'proposed'; at: number; by: Author; annotation: Annotation }
  | { type: 'created'; at: number; by: Author; annotation: Annotation }
  | { type: 'accepted'; at: number; by: Author; id: string }
  | { type: 'rejected'; at: number; by: Author; id: string; reason?: string }
  | { type: 'corrected'; at: number; by: Author; id: string; before: Feature; after: Feature }
  | { type: 'moved'; at: number; by: Author; id: string; before: Rect; after: Rect }
  | { type: 'pinned'; at: number; by: Author; id: string; before?: Vec3; after: Vec3 }
  | { type: 'reopened'; at: number; by: Author; id: string };

/** A text run on a page, as extracted from the PDF. Shared by the agent and the UI. */
export interface TextRun {
  page: number;
  text: string;
  rect: Rect;
}
