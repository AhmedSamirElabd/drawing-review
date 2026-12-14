// Generates the bundled sample drawing (PDF) and part model (binary STL).
// Usage: npm run samples
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'samples');
mkdirSync(out, { recursive: true });

// ---------------------------------------------------------------------------
// Drawing: an ANSI B sheet (17 x 11 in) with two views of a mounting bracket.
// Coordinates below are in points with the origin at bottom-left, as in PDF.
// ---------------------------------------------------------------------------
async function drawing() {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Mounting Bracket HD-10042');
  const page = pdf.addPage([1224, 792]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.1, 0.12);
  const thin = 0.6;
  const line = (x1, y1, x2, y2, t = thin) => page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: t, color: ink });
  const rect = (x, y, w, h, t = 1.2) => page.drawRectangle({ x, y, width: w, height: h, borderWidth: t, borderColor: ink });
  const circle = (x, y, r, t = 1.2) => page.drawCircle({ x, y, size: r, borderWidth: t, borderColor: ink });
  const text = (s, x, y, size = 10, f = font, rotate = 0) => page.drawText(s, { x, y, size, font: f, color: ink, rotate: degrees(rotate) });
  const arrow = (x, y, dir) => {
    const s = 6;
    const pts = { l: [[x + s, y + 2.5], [x + s, y - 2.5]], r: [[x - s, y + 2.5], [x - s, y - 2.5]], u: [[x - 2.5, y - s], [x + 2.5, y - s]], d: [[x - 2.5, y + s], [x + 2.5, y + s]] }[dir];
    line(x, y, pts[0][0], pts[0][1], 0.8);
    line(x, y, pts[1][0], pts[1][1], 0.8);
  };
  const hdim = (x1, x2, y, label) => {
    line(x1, y, x2, y); arrow(x1, y, 'l'); arrow(x2, y, 'r');
    text(label, (x1 + x2) / 2 - font.widthOfTextAtSize(label, 10) / 2, y + 4);
  };
  const vdim = (x, y1, y2, label) => {
    line(x, y1, x, y2); arrow(x, y1, 'd'); arrow(x, y2, 'u');
    text(label, x - 6, (y1 + y2) / 2 - font.widthOfTextAtSize(label, 10) / 2, 10, font, 90);
  };

  // Border and zones
  rect(24, 24, 1176, 744, 2);

  // Front view: 120 x 60 mm plate at 4 pt/mm
  const fx = 140, fy = 330, fw = 480, fh = 240;
  rect(fx, fy, fw, fh);
  circle(fx + 240, fy + 120, 24); // Ø12 bore
  line(fx + 210, fy + 120, fx + 270, fy + 120, 0.4); line(fx + 240, fy + 90, fx + 240, fy + 150, 0.4);
  circle(fx + 60, fy + 60, 13); circle(fx + 420, fy + 60, 13); // 2X Ø6.5
  circle(fx + 60, fy + 180, 8); // tapped hole
  // corner radii hint
  line(fx + fw - 20, fy + fh, fx + fw, fy + fh - 20, 0.4);

  // extension lines
  line(fx, fy - 6, fx, fy - 60, 0.4); line(fx + fw, fy - 6, fx + fw, fy - 60, 0.4);
  line(fx - 6, fy, fx - 60, fy, 0.4); line(fx - 6, fy + fh, fx - 60, fy + fh, 0.4);
  hdim(fx, fx + fw, fy - 50, '120.00 ±0.10');
  vdim(fx - 50, fy, fy + fh, '60.00 ±0.10');

  // leaders and callouts
  line(fx + 257, fy + 137, fx + 330, fy + 200, 0.6); text('Ø12.00 ±0.05', fx + 334, fy + 202);
  page.drawRectangle({ x: fx + 333, y: fy + 178, width: 132, height: 18, borderWidth: 0.8, borderColor: ink });
  text('POSITION Ø0.10 A B C', fx + 338, fy + 183, 9);
  line(fx + 50, fy + 50, fx + 10, fy - 20, 0.6); text('2X Ø6.5 THRU', fx - 70, fy - 32);
  line(fx + 66, fy + 186, fx + 120, fy + 270, 0.6); text('M8x1.25 - 6H', fx + 124, fy + 272);
  line(fx + fw - 10, fy + fh - 10, fx + fw + 30, fy + fh + 30, 0.6); text('4X R5', fx + fw + 34, fy + fh + 32);
  text('Ra 1.6', fx + fw - 80, fy + 20, 9);
  text('FRONT VIEW', fx + fw / 2 - 30, fy - 90, 10, bold);

  // Side view: 8 mm thick
  const sx = 760, sy = fy, sw = 32, sh = fh;
  rect(sx, sy, sw, sh);
  line(sx, sy - 6, sx, sy - 60, 0.4); line(sx + sw, sy - 6, sx + sw, sy - 60, 0.4);
  hdim(sx, sx + sw, sy - 50, '8.00 +0.1/-0.0');
  page.drawRectangle({ x: sx + 50, y: sy + sh - 30, width: 90, height: 18, borderWidth: 0.8, borderColor: ink });
  text('FLATNESS 0.05', sx + 55, sy + sh - 25, 9);
  page.drawRectangle({ x: sx - 4, y: sy + sh + 16, width: 18, height: 16, borderWidth: 0.8, borderColor: ink });
  text('A', sx + 1, sy + sh + 20, 10, bold);
  line(sx + sw, sy + 40, sx + sw + 60, sy + 10, 0.6); text('45°', sx + sw + 64, sy + 6);
  text('CHAMFER 1.0 X 45°', sx + sw + 64, sy - 8, 8);
  text('SIDE VIEW', sx - 10, fy - 90, 10, bold);

  // Notes
  text('NOTES:', 60, 220, 10, bold);
  text('1. BREAK ALL SHARP EDGES 0.2 MAX.', 60, 204, 9);
  text('2. ANODIZE PER MIL-A-8625 TYPE II, CLASS 2, BLACK.', 60, 190, 9);
  text('3. DIMENSIONS IN MILLIMETERS. INTERPRET PER ASME Y14.5-2018.', 60, 176, 9);

  // Title block
  const tx = 820, ty = 24, tw = 380, th = 150;
  rect(tx, ty, tw, th, 1.5);
  line(tx, ty + 110, tx + tw, ty + 110); line(tx, ty + 70, tx + tw, ty + 70); line(tx, ty + 35, tx + tw, ty + 35);
  line(tx + 190, ty, tx + 190, ty + 70);
  text('BRACKET, MOUNTING', tx + 10, ty + 120, 16, bold);
  text('MATL: AL 6061-T6', tx + 10, ty + 82, 10);
  text('DWG NO. HD-10042', tx + 10, ty + 47, 10);
  text('REV A', tx + 200, ty + 47, 10);
  text('SCALE 1:1', tx + 10, ty + 12, 9);
  text('SHEET 1 OF 1', tx + 200, ty + 12, 9);

  writeFileSync(join(out, 'bracket-drawing.pdf'), await pdf.save());
}

// ---------------------------------------------------------------------------
// Model: a 120 x 60 x 8 mm plate with a raised boss around the bore, written
// as a binary STL. Separate closed shells are fine for viewing and picking.
// ---------------------------------------------------------------------------
function stl() {
  const tris = [];
  const quad = (a, b, c, d) => { tris.push([a, b, c], [a, c, d]); };
  const box = (x0, y0, z0, x1, y1, z1) => {
    const p = (x, y, z) => [x, y, z];
    const v = [p(x0, y0, z0), p(x1, y0, z0), p(x1, y1, z0), p(x0, y1, z0), p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)];
    quad(v[0], v[3], v[2], v[1]); quad(v[4], v[5], v[6], v[7]);
    quad(v[0], v[1], v[5], v[4]); quad(v[2], v[3], v[7], v[6]);
    quad(v[1], v[2], v[6], v[5]); quad(v[3], v[0], v[4], v[7]);
  };
  const tube = (cx, cy, rIn, rOut, z0, z1, n = 48) => {
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      const P = (r, a, z) => [cx + r * Math.cos(a), cy + r * Math.sin(a), z];
      quad(P(rOut, a0, z0), P(rOut, a1, z0), P(rOut, a1, z1), P(rOut, a0, z1));
      quad(P(rIn, a1, z0), P(rIn, a0, z0), P(rIn, a0, z1), P(rIn, a1, z1));
      quad(P(rIn, a0, z1), P(rOut, a0, z1), P(rOut, a1, z1), P(rIn, a1, z1));
      quad(P(rIn, a1, z0), P(rOut, a1, z0), P(rOut, a0, z0), P(rIn, a0, z0));
    }
  };
  box(0, 0, 0, 120, 60, 8);
  tube(60, 30, 6, 11, 8, 14);

  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.write('drawing-review sample bracket', 0, 'ascii');
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach(([a, b, c], i) => {
    const o = 84 + i * 50;
    const u = a.map((_, k) => b[k] - a[k]), w = a.map((_, k) => c[k] - a[k]);
    const nrm = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const len = Math.hypot(...nrm) || 1;
    [...nrm.map((x) => x / len), ...a, ...b, ...c].forEach((x, k) => buf.writeFloatLE(x, o + k * 4));
  });
  writeFileSync(join(out, 'bracket.stl'), buf);
}

await drawing();
stl();
console.log(`Samples written to ${out}`);
