// Typesetting: walk each line, and size every letter so the ink it lays down
// matches the tone underneath it.
//
// A glyph of size s (px per em) with advance a·s on a line of spacing h owns an
// area of a·s·h and covers c·s² of it with ink (c = measured ink per em²). To
// match a target coverage d:   d = c·s² / (a·s·h)   →   s = d·a·h / c.
// The lightest weight whose s still fits the line wins; very dark areas fall
// back to the heaviest weight at full size, very light ones leave a gap.
import { sampleScalar } from './field';
import { type LayoutMode, spacingFor } from './streamlines';

export const WEIGHTS = [300, 500, 800] as const;

export const FAMILIES = {
  serif: "Georgia, 'Times New Roman', Times, serif",
  sans: "'Avenir Next', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  mono: "'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace",
} as const;
export type FamilyId = keyof typeof FAMILIES;

interface Metric {
  /** Advance width in ems. */
  adv: number;
  /** Ink area in em². */
  cov: number;
}

export class GlyphMetrics {
  readonly family: string;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cache = new Map<string, Metric>();
  private static readonly W = 320;
  private static readonly H = 200;

  constructor(family: string) {
    this.family = family;
    const canvas = document.createElement('canvas');
    canvas.width = GlyphMetrics.W;
    canvas.height = GlyphMetrics.H;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  }

  get(ch: string, weight: number): Metric {
    const key = `${weight}|${ch}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const ctx = this.ctx;
    ctx.font = `${WEIGHTS[weight]} 100px ${this.family}`;
    const adv = ctx.measureText(ch).width / 100;
    let cov = 0;
    if (ch.trim()) {
      ctx.clearRect(0, 0, GlyphMetrics.W, GlyphMetrics.H);
      ctx.fillStyle = '#000';
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillText(ch, 60, 150);
      const data = ctx.getImageData(0, 0, GlyphMetrics.W, GlyphMetrics.H).data;
      let sum = 0;
      for (let i = 3; i < data.length; i += 4) sum += data[i];
      cov = sum / 255 / 10000;
    }
    const metric = { adv: Math.max(0.05, adv), cov };
    this.cache.set(key, metric);
    return metric;
  }
}

export interface Glyphs {
  count: number;
  x: Float32Array;
  y: Float32Array;
  angle: Float32Array;
  size: Float32Array;
  weight: Uint8Array;
  chars: string[];
  r: Uint8Array;
  g: Uint8Array;
  b: Uint8Array;
  /** Glyph indices grouped by weight, so the renderer sets each font once. */
  byWeight: Int32Array[];
  lines: number;
}

export interface TypesetInput {
  paths: Float32Array[];
  ink: Float32Array;
  rgb: Uint8ClampedArray;
  fieldW: number;
  fieldH: number;
  outW: number;
  outH: number;
  mode: LayoutMode;
  base: number;
  text: string;
  metrics: GlyphMetrics;
  /** Extra letter spacing in ems. */
  tracking: number;
}

export function normaliseText(text: string, caps: boolean): string[] {
  let t = text.replace(/\s+/g, ' ').trim();
  if (!t) t = '·';
  if (caps) t = t.toUpperCase();
  return Array.from(t + ' ');
}

export function typeset(input: TypesetInput, chars: string[]): Glyphs {
  const { paths, ink, rgb, fieldW, fieldH, outW, mode, base, metrics, tracking } = input;
  const s = fieldW / outW;
  const inkAt = (x: number, y: number) => sampleScalar(ink, fieldW, fieldH, x * s, y * s);

  const xs: number[] = [];
  const ys: number[] = [];
  const angles: number[] = [];
  const sizes: number[] = [];
  const weights: number[] = [];
  const out: string[] = [];
  const cr: number[] = [];
  const cg: number[] = [];
  const cb: number[] = [];
  let cursor = 0;
  const n = chars.length;
  let lines = 0;

  for (const path of paths) {
    const points = path.length >> 1;
    if (points < 2) continue;
    const cum = new Float32Array(points);
    for (let i = 1; i < points; i++) {
      cum[i] = cum[i - 1] + Math.hypot(path[i * 2] - path[i * 2 - 2], path[i * 2 + 1] - path[i * 2 - 1]);
    }
    const total = cum[points - 1];
    if (total <= 0) continue;
    const at = (d: number, p: { x: number; y: number }) => {
      const t = Math.max(0, Math.min(total, d));
      let lo = 0;
      let hi = points - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= t) lo = mid;
        else hi = mid;
      }
      const seg = cum[hi] - cum[lo] || 1;
      const u = (t - cum[lo]) / seg;
      p.x = path[lo * 2] + (path[hi * 2] - path[lo * 2]) * u;
      p.y = path[lo * 2 + 1] + (path[hi * 2 + 1] - path[lo * 2 + 1]) * u;
    };
    const p = { x: 0, y: 0 };
    const a = { x: 0, y: 0 };
    const b = { x: 0, y: 0 };
    let d = 0;
    let placedOnLine = 0;
    while (d < total) {
      const ch = chars[cursor % n];
      at(d, p);
      const target = inkAt(p.x, p.y);
      const h = spacingFor(mode, base, target);
      if (ch === ' ') {
        d += Math.max(h * 0.2, metrics.get(' ', 1).adv * h * 0.55);
        cursor++;
        continue;
      }
      const smax = h * 1.02;
      const smin = Math.max(1.2, h * 0.16);
      let w = -1;
      let size = 0;
      for (let k = 0; k < WEIGHTS.length; k++) {
        const m = metrics.get(ch, k);
        const fit = (target * (m.adv + tracking) * h) / Math.max(m.cov, 0.002);
        if (fit <= smax) { w = k; size = fit; break; }
      }
      if (w < 0) { w = WEIGHTS.length - 1; size = smax; }
      if (size < smin) {
        // Too light to print a legible letter: leave paper showing, keep the text.
        d += h * 0.5;
        continue;
      }
      const advance = (metrics.get(ch, w).adv + tracking) * size;
      const centre = d + advance / 2;
      if (centre > total) break;
      at(centre - advance / 2, a);
      at(centre + advance / 2, b);
      at(centre, p);
      xs.push(p.x);
      ys.push(p.y);
      angles.push(Math.atan2(b.y - a.y, b.x - a.x));
      sizes.push(size);
      weights.push(w);
      out.push(ch);
      const fx = Math.max(0, Math.min(fieldW - 1, (p.x * s) | 0));
      const fy = Math.max(0, Math.min(fieldH - 1, (p.y * s) | 0));
      const q = (fy * fieldW + fx) * 3;
      cr.push(rgb[q]);
      cg.push(rgb[q + 1]);
      cb.push(rgb[q + 2]);
      d += advance;
      cursor++;
      placedOnLine++;
    }
    if (placedOnLine > 0) lines++;
  }

  const count = out.length;
  const weight = Uint8Array.from(weights);
  const byWeight = WEIGHTS.map((_, k) => {
    const list: number[] = [];
    for (let i = 0; i < count; i++) if (weight[i] === k) list.push(i);
    return Int32Array.from(list);
  });
  return {
    count,
    x: Float32Array.from(xs),
    y: Float32Array.from(ys),
    angle: Float32Array.from(angles),
    size: Float32Array.from(sizes),
    weight,
    chars: out,
    r: Uint8Array.from(cr),
    g: Uint8Array.from(cg),
    b: Uint8Array.from(cb),
    byWeight,
    lines,
  };
}
