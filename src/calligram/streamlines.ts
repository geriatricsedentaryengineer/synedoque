// The lines text runs along. Three layouts:
//   flow    evenly spaced streamlines of the edge field (Jobard & Lefer 1997)
//           with spacing that tightens where the photo is dark
//   rows    plain horizontal lines, like a page
//   spiral  one Archimedean spiral from the centre outward
// All coordinates are in output pixels.
import { type Field, sampleScalar, tangentAt } from './field';

export type LayoutMode = 'flow' | 'rows' | 'spiral';

/** Line spacing at a point. Shared with the typesetter so both agree exactly. */
export function spacingFor(mode: LayoutMode, base: number, ink: number): number {
  return mode === 'flow' ? base * (0.7 + 1.5 * (1 - ink)) : base;
}

class PointGrid {
  private readonly cell: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly heads: Int32Array;
  private xs = new Float32Array(4096);
  private ys = new Float32Array(4096);
  private arcs = new Float32Array(4096);
  private next = new Int32Array(4096);
  private count = 0;
  private touched: number[] = [];

  constructor(width: number, height: number, cell: number) {
    this.cell = cell;
    this.cols = Math.max(1, Math.ceil(width / cell));
    this.rows = Math.max(1, Math.ceil(height / cell));
    this.heads = new Int32Array(this.cols * this.rows).fill(-1);
  }

  add(x: number, y: number, arc = 0): void {
    if (this.count === this.xs.length) this.grow();
    const cx = Math.max(0, Math.min(this.cols - 1, Math.floor(x / this.cell)));
    const cy = Math.max(0, Math.min(this.rows - 1, Math.floor(y / this.cell)));
    const c = cy * this.cols + cx;
    const i = this.count++;
    this.xs[i] = x;
    this.ys[i] = y;
    this.arcs[i] = arc;
    if (this.heads[c] === -1) this.touched.push(c);
    this.next[i] = this.heads[c];
    this.heads[c] = i;
  }

  /** Any point within r of (x, y), ignoring points whose arc is within `gap` of `arc`. */
  near(x: number, y: number, r: number, arc = 0, gap = -1): boolean {
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor((x - r) / this.cell));
    const x1 = Math.min(this.cols - 1, Math.floor((x + r) / this.cell));
    const y0 = Math.max(0, Math.floor((y - r) / this.cell));
    const y1 = Math.min(this.rows - 1, Math.floor((y + r) / this.cell));
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let i = this.heads[cy * this.cols + cx]; i !== -1; i = this.next[i]) {
          const dx = this.xs[i] - x;
          const dy = this.ys[i] - y;
          if (dx * dx + dy * dy < r2 && (gap < 0 || Math.abs(this.arcs[i] - arc) >= gap)) return true;
        }
      }
    }
    return false;
  }

  clear(): void {
    for (const c of this.touched) this.heads[c] = -1;
    this.touched = [];
    this.count = 0;
  }

  private grow(): void {
    const size = this.xs.length * 2;
    const grow = <T extends Float32Array | Int32Array>(a: T, make: (n: number) => T): T => { const b = make(size); b.set(a); return b; };
    this.xs = grow(this.xs, (n) => new Float32Array(n));
    this.ys = grow(this.ys, (n) => new Float32Array(n));
    this.arcs = grow(this.arcs, (n) => new Float32Array(n));
    this.next = grow(this.next, (n) => new Int32Array(n));
  }
}

export function flowPaths(f: Field, outW: number, outH: number, base: number, onProgress?: (value: number) => void): Float32Array[] {
  const s = f.w / outW;
  const inkAt = (x: number, y: number) => sampleScalar(f.ink, f.w, f.h, x * s, y * s);
  const dsep = (x: number, y: number) => spacingFor('flow', base, inkAt(x, y));
  const dmin = spacingFor('flow', base, 1);

  const placed = new PointGrid(outW, outH, dmin);
  const own = new PointGrid(outW, outH, dmin);
  const paths: Float32Array[] = [];
  const queue: number[] = [];
  let qi = 0;
  const t1 = { x: 0, y: 0 };
  const t2 = { x: 0, y: 0 };
  const tangent = (x: number, y: number, out: { x: number; y: number }) => tangentAt(f, x * s, y * s, out);
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < outW && y < outH;
  const maxSteps = 4 * (outW + outH);

  const traceHalf = (sx: number, sy: number, dir: number, out: number[]): number => {
    let x = sx, y = sy, arc = 0;
    tangent(x, y, t1);
    let vx = t1.x * dir, vy = t1.y * dir;
    for (let step = 0; step < maxSteps; step++) {
      const h = Math.max(0.75, Math.min(5, 0.3 * dsep(x, y)));
      tangent(x, y, t1);
      if (t1.x * vx + t1.y * vy < 0) { t1.x = -t1.x; t1.y = -t1.y; }
      tangent(x + 0.5 * h * t1.x, y + 0.5 * h * t1.y, t2);
      if (t2.x * t1.x + t2.y * t1.y < 0) { t2.x = -t2.x; t2.y = -t2.y; }
      const nx = x + h * t2.x;
      const ny = y + h * t2.y;
      if (!inside(nx, ny)) break;
      const dn = dsep(nx, ny);
      if (placed.near(nx, ny, 0.5 * dn)) break;
      arc += h;
      if (own.near(nx, ny, 0.5 * dn, dir * arc, 3 * dn)) break;
      out.push(nx, ny);
      own.add(nx, ny, dir * arc);
      vx = t2.x; vy = t2.y; x = nx; y = ny;
    }
    return arc;
  };

  const trace = (sx: number, sy: number): Float32Array | null => {
    own.clear();
    own.add(sx, sy, 0);
    const forward: number[] = [];
    const backward: number[] = [];
    const lengthF = traceHalf(sx, sy, 1, forward);
    const lengthB = traceHalf(sx, sy, -1, backward);
    if (lengthF + lengthB < Math.max(2 * base, 1.2 * dsep(sx, sy))) return null;
    const total = backward.length + 2 + forward.length;
    const line = new Float32Array(total);
    let o = 0;
    for (let i = backward.length - 2; i >= 0; i -= 2) { line[o++] = backward[i]; line[o++] = backward[i + 1]; }
    line[o++] = sx; line[o++] = sy;
    for (let i = 0; i < forward.length; i++) line[o++] = forward[i];
    return line;
  };

  const accept = (line: Float32Array) => {
    for (let i = 0; i < line.length; i += 2) placed.add(line[i], line[i + 1]);
    // New seeds one spacing away on both sides, every half spacing along the line.
    let since = Infinity;
    for (let i = 2; i < line.length - 2; i += 2) {
      const x = line[i], y = line[i + 1];
      since += Math.hypot(x - line[i - 2], y - line[i - 1]);
      const d = dsep(x, y);
      if (since < 0.5 * d) continue;
      since = 0;
      let tx = line[i + 2] - line[i - 2];
      let ty = line[i + 3] - line[i - 1];
      const len = Math.hypot(tx, ty) || 1;
      tx /= len; ty /= len;
      queue.push(x - ty * d, y + tx * d, x + ty * d, y - tx * d);
    }
    paths.push(orientForReading(line));
  };

  const tryseed = (x: number, y: number) => {
    if (!inside(x, y)) return;
    if (placed.near(x, y, 0.98 * dsep(x, y))) return;
    const line = trace(x, y);
    if (line) accept(line);
  };

  queue.push(outW / 2, outH / 2);
  const lattice = dmin;
  const latticeCols = Math.ceil(outW / lattice);
  const latticeTotal = latticeCols * Math.ceil(outH / lattice);
  let li = 0;
  while (true) {
    if (qi < queue.length) {
      const x = queue[qi++];
      const y = queue[qi++];
      tryseed(x, y);
      if (qi > 1 << 20) { queue.splice(0, qi); qi = 0; }
      continue;
    }
    if (li >= latticeTotal) break;
    const x = (li % latticeCols + 0.5) * lattice;
    const y = (Math.floor(li / latticeCols) + 0.5) * lattice;
    li++;
    if ((li & 1023) === 0) onProgress?.(li / latticeTotal);
    tryseed(x, y);
  }

  // Reading order: top to bottom, then left to right, by each line's middle.
  const keyed = paths.map((p) => {
    const m = (p.length >> 2) << 1;
    return { p, y: p[m + 1], x: p[m] };
  });
  keyed.sort((a, b) => Math.round(a.y / base) - Math.round(b.y / base) || a.x - b.x);
  return keyed.map((k) => k.p);
}

/** Flip a polyline so its text reads left-to-right (or top-to-bottom if steep). */
function orientForReading(line: Float32Array): Float32Array {
  const n = line.length;
  const dx = line[n - 2] - line[0];
  const dy = line[n - 1] - line[1];
  const reverse = Math.abs(dx) >= Math.abs(dy) * 0.3 ? dx < 0 : dy < 0;
  if (!reverse) return line;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 2) {
    out[i] = line[n - 2 - i];
    out[i + 1] = line[n - 1 - i];
  }
  return out;
}

export function rowPaths(outW: number, outH: number, base: number): Float32Array[] {
  const paths: Float32Array[] = [];
  for (let y = base / 2; y < outH; y += base) paths.push(Float32Array.of(0, y, outW, y));
  return paths;
}

export function spiralPaths(outW: number, outH: number, base: number): Float32Array[] {
  const cx = outW / 2;
  const cy = outH / 2;
  const rMax = Math.hypot(outW, outH) / 2 + base;
  const r0 = base * 0.8;
  const paths: Float32Array[] = [];
  let current: number[] = [];
  const flush = () => {
    if (current.length >= 4) {
      let len = 0;
      for (let i = 2; i < current.length; i += 2) len += Math.hypot(current[i] - current[i - 2], current[i + 1] - current[i - 1]);
      if (len > base * 2) paths.push(Float32Array.from(current));
    }
    current = [];
  };
  // r = r0 + base·φ/2π; increasing φ runs clockwise on screen (y points down),
  // which puts the tops of the letters facing outward.
  let phi = 0;
  for (;;) {
    const r = r0 + (base * phi) / (Math.PI * 2);
    if (r > rMax) break;
    const x = cx + r * Math.cos(phi);
    const y = cy + r * Math.sin(phi);
    if (x >= 0 && y >= 0 && x < outW && y < outH) current.push(x, y);
    else flush();
    phi += Math.min(0.2, 2.5 / r);
  }
  flush();
  return paths;
}
