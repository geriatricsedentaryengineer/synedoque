// What the calligram "sees": a tone map (how much ink each spot wants) and an
// edge-direction field (which way the lines of text should run). No object
// recognition — only lightness and the local direction of its edges.
import { srgb8Lightness } from '../shared/color';

export interface Field {
  w: number;
  h: number;
  /** 0..1 target ink coverage after levels and the ink-weight curve. */
  ink: Float32Array;
  rgb: Uint8ClampedArray;
  /** Smoothed structure tensor components. */
  E: Float32Array;
  F: Float32Array;
  G: Float32Array;
}

export function gaussianBlur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma <= 0.01) return src.slice();
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = v;
    sum += v;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = x + k < 0 ? 0 : x + k >= w ? w - 1 : x + k;
        acc += src[row + xx] * kernel[k + radius];
      }
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const yy = y + k < 0 ? 0 : y + k >= h ? h - 1 : y + k;
        acc += tmp[yy * w + x] * kernel[k + radius];
      }
      out[y * w + x] = acc;
    }
  }
  return out;
}

function percentile(values: Float32Array, p: number): number {
  const bins = new Uint32Array(1024);
  for (let i = 0; i < values.length; i++) bins[Math.max(0, Math.min(1023, (values[i] * 1023) | 0))]++;
  const target = values.length * p;
  let acc = 0;
  for (let i = 0; i < 1024; i++) {
    acc += bins[i];
    if (acc >= target) return i / 1023;
  }
  return 1;
}

export function buildField(image: ImageData, options: { smooth: number; inkWeight: number; invert: boolean }): Field {
  const { width: w, height: h, data } = image;
  const n = w * h;
  const lum = new Float32Array(n);
  const rgb = new Uint8ClampedArray(n * 3);
  for (let i = 0; i < n; i++) {
    lum[i] = Math.max(0, Math.min(1, srgb8Lightness(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])));
    rgb[i * 3] = data[i * 4];
    rgb[i * 3 + 1] = data[i * 4 + 1];
    rgb[i * 3 + 2] = data[i * 4 + 2];
  }

  // Auto levels (2nd–98th percentile), then the ink curve.
  const lo = percentile(lum, 0.02);
  const hi = Math.max(lo + 0.05, percentile(lum, 0.98));
  const exponent = 1 / Math.max(0.2, options.inkWeight);
  const ink = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const l = Math.max(0, Math.min(1, (lum[i] - lo) / (hi - lo)));
    ink[i] = Math.pow(options.invert ? l : 1 - l, exponent);
  }

  // Structure tensor of the lightly blurred lightness.
  const soft = gaussianBlur(lum, w, h, 1);
  const E0 = new Float32Array(n);
  const F0 = new Float32Array(n);
  const G0 = new Float32Array(n);
  let energy = 0;
  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < w - 1 ? x + 1 : w - 1;
      const a = soft[ym * w + xm], b = soft[ym * w + x], c = soft[ym * w + xp];
      const d = soft[y * w + xm], f = soft[y * w + xp];
      const g = soft[yp * w + xm], k = soft[yp * w + x], m = soft[yp * w + xp];
      const gx = (c + 2 * f + m - a - 2 * d - g) / 8;
      const gy = (g + 2 * k + m - a - 2 * b - c) / 8;
      const i = y * w + x;
      E0[i] = gx * gx;
      F0[i] = gx * gy;
      G0[i] = gy * gy;
      energy += E0[i] + G0[i];
    }
  }
  const E = gaussianBlur(E0, w, h, options.smooth);
  const F = gaussianBlur(F0, w, h, options.smooth);
  const G = gaussianBlur(G0, w, h, options.smooth);
  // In flat areas, lean toward horizontal text (a vertical gradient) so empty
  // sky reads like lines on a page instead of noise.
  const bias = 0.04 * (energy / n) + 1e-7;
  for (let i = 0; i < n; i++) G[i] += bias;
  return { w, h, ink, rgb, E, F, G };
}

/** Bilinear sample of a scalar map in field pixel coordinates. */
export function sampleScalar(values: Float32Array, w: number, h: number, x: number, y: number): number {
  const fx = Math.max(0, Math.min(w - 1.001, x - 0.5));
  const fy = Math.max(0, Math.min(h - 1.001, y - 0.5));
  const x0 = fx | 0;
  const y0 = fy | 0;
  const tx = fx - x0;
  const ty = fy - y0;
  const i = y0 * w + x0;
  const a = values[i] + (values[i + 1] - values[i]) * tx;
  const b = values[i + w] + (values[i + w + 1] - values[i + w]) * tx;
  return a + (b - a) * ty;
}

/**
 * Unit tangent (along the edges) at a field position: the minor eigenvector of
 * the interpolated structure tensor. Sign is arbitrary; callers align it.
 */
export function tangentAt(f: Field, x: number, y: number, out: { x: number; y: number }): void {
  const e = sampleScalar(f.E, f.w, f.h, x, y);
  const g = sampleScalar(f.G, f.w, f.h, x, y);
  const k = sampleScalar(f.F, f.w, f.h, x, y);
  const phi = 0.5 * Math.atan2(2 * k, e - g); // dominant gradient direction
  out.x = -Math.sin(phi);
  out.y = Math.cos(phi);
}
