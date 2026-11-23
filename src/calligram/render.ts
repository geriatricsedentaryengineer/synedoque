// Drawing the calligram: canvas (screen, PNG), SVG (print / plotter), and a
// fidelity score that re-renders the letters small and compares them to the tone map.
import { gaussianBlur } from './field';
import { type Glyphs, WEIGHTS } from './typeset';

export type InkMode = 'ink' | 'colour' | 'inverse' | 'lines';

export const PALETTE = {
  paper: '#ffffff',
  ink: '#111113',
  night: '#0b0b0c',
  moon: '#f4f4f5',
  line: '#2563eb',
};

export function backgroundFor(mode: InkMode): string {
  return mode === 'inverse' ? PALETTE.night : PALETTE.paper;
}

const colourCache = new Map<number, string>();
function colourString(r: number, g: number, b: number): string {
  const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
  let s = colourCache.get(key);
  if (!s) {
    s = `rgb(${(r >> 2) << 2},${(g >> 2) << 2},${(b >> 2) << 2})`;
    colourCache.set(key, s);
  }
  return s;
}

export interface Placement {
  /** Device px per content px. */
  k: number;
  /** Content origin in device px. */
  ox: number;
  oy: number;
  /** Visible content rect, for culling. */
  cull?: { x0: number; y0: number; x1: number; y1: number };
}

export function drawGlyphs(ctx: CanvasRenderingContext2D, g: Glyphs, family: string, mode: InkMode, at: Placement): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const solid = mode === 'inverse' ? PALETTE.moon : PALETTE.ink;
  ctx.fillStyle = solid;
  const { k, ox, oy, cull } = at;
  for (let w = 0; w < WEIGHTS.length; w++) {
    const list = g.byWeight[w];
    if (!list.length) continue;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = `${WEIGHTS[w]} 100px ${family}`;
    for (let j = 0; j < list.length; j++) {
      const i = list[j];
      const x = g.x[i];
      const y = g.y[i];
      const size = g.size[i];
      if (cull && (x + size < cull.x0 || x - size > cull.x1 || y + size < cull.y0 || y - size > cull.y1)) continue;
      const scale = (size / 100) * k;
      const c = Math.cos(g.angle[i]) * scale;
      const s = Math.sin(g.angle[i]) * scale;
      ctx.setTransform(c, s, -s, c, ox + x * k, oy + y * k);
      if (mode === 'colour') ctx.fillStyle = colourString(g.r[i], g.g[i], g.b[i]);
      ctx.fillText(g.chars[i], 0, 0);
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

export function drawLines(ctx: CanvasRenderingContext2D, paths: Float32Array[], at: Placement, photo: ImageBitmap | null, outW: number, outH: number): void {
  const { k, ox, oy } = at;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (photo) {
    ctx.globalAlpha = 0.28;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(photo, ox, oy, outW * k, outH * k);
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = PALETTE.line;
  ctx.lineWidth = Math.max(0.6, Math.min(1.6, k * 0.9));
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (const p of paths) {
    ctx.moveTo(ox + p[0] * k, oy + p[1] * k);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(ox + p[i] * k, oy + p[i + 1] * k);
  }
  ctx.stroke();
}

/** Full scene (page background + letters or lines) into a context at a placement. */
export function paintScene(
  ctx: CanvasRenderingContext2D, g: Glyphs | null, paths: Float32Array[], family: string, mode: InkMode,
  at: Placement, outW: number, outH: number, photo: ImageBitmap | null,
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = backgroundFor(mode);
  ctx.fillRect(at.ox, at.oy, outW * at.k, outH * at.k);
  ctx.save();
  ctx.beginPath();
  ctx.rect(at.ox, at.oy, outW * at.k, outH * at.k);
  ctx.clip();
  if (mode === 'lines') drawLines(ctx, paths, at, photo, outW, outH);
  else if (g) drawGlyphs(ctx, g, family, mode, at);
  ctx.restore();
}

/**
 * How well the letters reproduce the tone map: render them at field
 * resolution, blur both at roughly one line spacing, and report 1 − mean |Δ|.
 */
export function toneScore(g: Glyphs, family: string, ink: Float32Array, fieldW: number, fieldH: number, outW: number, base: number): number {
  const canvas = document.createElement('canvas');
  canvas.width = fieldW;
  canvas.height = fieldH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  drawGlyphs(ctx, g, family, 'ink', { k: fieldW / outW, ox: 0, oy: 0 });
  const data = ctx.getImageData(0, 0, fieldW, fieldH).data;
  const rendered = new Float32Array(fieldW * fieldH);
  for (let i = 0; i < rendered.length; i++) rendered[i] = data[i * 4 + 3] / 255;
  const sigma = Math.max(1, base * (fieldW / outW) * 0.9);
  const a = gaussianBlur(rendered, fieldW, fieldH, sigma);
  const b = gaussianBlur(ink, fieldW, fieldH, sigma);
  let err = 0;
  for (let i = 0; i < a.length; i++) err += Math.abs(a[i] - b[i]);
  return Math.max(0, 1 - err / a.length);
}

function escapeXML(ch: string): string {
  return ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : ch;
}

export function toSVG(g: Glyphs, paths: Float32Array[], family: string, mode: InkMode, outW: number, outH: number): string {
  const parts: string[] = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${outW}" height="${outH}" viewBox="0 0 ${outW} ${outH}">`);
  parts.push(`<rect width="100%" height="100%" fill="${backgroundFor(mode)}"/>`);
  if (mode === 'lines') {
    parts.push(`<g fill="none" stroke="${PALETTE.line}" stroke-width="0.8" stroke-linejoin="round">`);
    for (const p of paths) {
      let d = `M${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
      for (let i = 2; i < p.length; i += 2) d += `L${p[i].toFixed(1)} ${p[i + 1].toFixed(1)}`;
      parts.push(`<path d="${d}"/>`);
    }
    parts.push('</g>');
  } else {
    const fill = mode === 'inverse' ? PALETTE.moon : PALETTE.ink;
    parts.push(`<g font-family="${family.replace(/"/g, "'")}" text-anchor="middle" dominant-baseline="central"${mode === 'colour' ? '' : ` fill="${fill}"`}>`);
    for (let i = 0; i < g.count; i++) {
      const deg = (g.angle[i] * 180) / Math.PI;
      const colour = mode === 'colour' ? ` fill="${colourString(g.r[i], g.g[i], g.b[i])}"` : '';
      parts.push(`<text transform="translate(${g.x[i].toFixed(2)} ${g.y[i].toFixed(2)}) rotate(${deg.toFixed(1)})" font-size="${g.size[i].toFixed(2)}" font-weight="${WEIGHTS[g.weight[i]]}"${colour}>${escapeXML(g.chars[i])}</text>`);
    }
    parts.push('</g>');
  }
  parts.push('</svg>');
  return parts.join('\n');
}
