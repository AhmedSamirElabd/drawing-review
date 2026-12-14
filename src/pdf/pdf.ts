import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { textBounds } from '../domain/geometry.ts';
import type { TextRun } from '../domain/types.ts';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type { PDFDocumentProxy, PDFPageProxy };

export interface PageSize {
  width: number;
  height: number;
}

export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  // pdf.js takes ownership of the buffer, so hand it a copy and keep ours usable.
  return pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
}

/** Page sizes at scale 1, fetched in parallel so the viewer can lay out every page before any render. */
export async function pageSizes(doc: PDFDocumentProxy): Promise<PageSize[]> {
  const pages = await Promise.all(
    Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)),
  );
  return pages.map((p) => {
    const v = p.getViewport({ scale: 1 });
    return { width: v.width, height: v.height };
  });
}

/**
 * Text runs for one page in viewer coordinates (scale 1, origin top-left).
 * This is the same view of the page that a person sees, which is what lets
 * the agent's proposals line up exactly with the drawing.
 */
export async function textRuns(doc: PDFDocumentProxy, pageNumber: number): Promise<TextRun[]> {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const runs: TextRun[] = [];
  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const tx = pdfjs.Util.transform(viewport.transform, item.transform) as number[];
    runs.push({ page: pageNumber, text: item.str, rect: textBounds(tx, item.width * viewport.scale) });
  }
  return runs;
}
