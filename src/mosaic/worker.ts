// Mosaic engine. Runs off the main thread.
//
//   Look    every cell of the photo becomes a 4×4 grid of CIELAB colours
//   Search  exact nearest library image under a blend of "layout" and "average
//           colour" distance, pruned by a lightness bound so most of the library
//           is never touched
//   Place   cells are filled hardest-first; an image may not repeat within a
//           radius and may only be used a limited number of times
//   Compose tiles are copied at full resolution, optionally nudged toward the
//           cell's average colour in linear light
import { SRGB8_TO_LINEAR as LIN, linearToLab, linearToSrgb8 } from '../shared/color';
import { mulberry32 } from '../shared/rng';
import type { FromWorker, MatchParams, MosaicStats, ToWorker } from './protocol';

const TILE = 32;
const TILE_PX = TILE * TILE;
const BLOCKS = 16; // 4×4 sub-blocks per tile / cell
const FEAT = BLOCKS * 3;

interface Meta {
  tile: number;
  grid: number;
  count: number;
  pages: string[];
  fineNames: string[];
  fine: number[];
  origin: number[];
}

interface Library {
  count: number;
  pixels: Uint8Array; // count × 32 × 32 × RGB
  feat: Float32Array; // count × 16 blocks × Lab
  mean: Float32Array; // count × Lab (mean of the block Labs)
  meanLin: Float32Array; // count × linear RGB
  order: Int32Array; // library indices sorted by mean L*
  sortedL: Float32Array; // mean L* in that order
  centroid: [number, number, number];
}

interface Cells {
  cols: number;
  rows: number;
  feat: Float32Array;
  mean: Float32Array;
  meanLin: Float32Array;
  blockRGBA: Uint8ClampedArray; // (cols*4) × (rows*4) target preview
}

let library: Library | null = null;
let photo: ImageData | null = null;
let photoVersion = 0;
let cells: Cells | null = null;
let cellsKey = '';
let assignment: Int32Array | null = null;
let deltaE: Float32Array | null = null;
let lastStats: MosaicStats | null = null;

function post(message: FromWorker, transfer: Transferable[] = []): void {
  postMessage(message, { transfer });
}

function progress(stage: string, value: number): void {
  post({ type: 'progress', stage, value });
}

// ── library ─────────────────────────────────────────────────────────────────

async function loadLibrary(base: string): Promise<void> {
  const metaResponse = await fetch(new URL('meta.json', base));
  if (!metaResponse.ok) throw new Error('missing-library');
  const meta = (await metaResponse.json()) as Meta;
  if (meta.tile !== TILE) throw new Error(`Expected ${TILE}px tiles, found ${meta.tile}px.`);

  const count = meta.count;
  const perPage = meta.grid * meta.grid;
  const pixels = new Uint8Array(count * TILE_PX * 3);

  for (let p = 0; p < meta.pages.length; p++) {
    progress(`Unpacking CIFAR-100 · page ${p + 1} of ${meta.pages.length}`, p / meta.pages.length * 0.8);
    const response = await fetch(new URL(meta.pages[p], base));
    if (!response.ok) throw new Error(`Could not load ${meta.pages[p]}.`);
    const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0);
    const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const pageW = bitmap.width;
    bitmap.close();

    const first = p * perPage;
    const n = Math.min(perPage, count - first);
    for (let i = 0; i < n; i++) {
      const tileRow = Math.floor(i / meta.grid);
      const tileCol = i % meta.grid;
      const dstBase = (first + i) * TILE_PX * 3;
      for (let y = 0; y < TILE; y++) {
        let src = ((tileRow * TILE + y) * pageW + tileCol * TILE) * 4;
        let dst = dstBase + y * TILE * 3;
        for (let x = 0; x < TILE; x++, src += 4, dst += 3) {
          pixels[dst] = data[src];
          pixels[dst + 1] = data[src + 1];
          pixels[dst + 2] = data[src + 2];
        }
      }
    }
  }

  progress('Measuring every image', 0.85);
  const feat = new Float32Array(count * FEAT);
  const mean = new Float32Array(count * 3);
  const meanLin = new Float32Array(count * 3);
  let cL = 0, ca = 0, cb = 0;
  for (let t = 0; t < count; t++) {
    const base = t * TILE_PX * 3;
    let tr = 0, tg = 0, tb = 0, mL = 0, ma = 0, mb = 0;
    for (let by = 0; by < 4; by++) {
      for (let bx = 0; bx < 4; bx++) {
        let r = 0, g = 0, b = 0;
        for (let y = 0; y < 8; y++) {
          let k = base + ((by * 8 + y) * TILE + bx * 8) * 3;
          for (let x = 0; x < 8; x++, k += 3) {
            r += LIN[pixels[k]];
            g += LIN[pixels[k + 1]];
            b += LIN[pixels[k + 2]];
          }
        }
        r /= 64; g /= 64; b /= 64;
        tr += r; tg += g; tb += b;
        const o = (t * BLOCKS + by * 4 + bx) * 3;
        linearToLab(r, g, b, feat, o);
        mL += feat[o]; ma += feat[o + 1]; mb += feat[o + 2];
      }
    }
    mean[t * 3] = mL / 16; mean[t * 3 + 1] = ma / 16; mean[t * 3 + 2] = mb / 16;
    meanLin[t * 3] = tr / 16; meanLin[t * 3 + 1] = tg / 16; meanLin[t * 3 + 2] = tb / 16;
    cL += mean[t * 3]; ca += mean[t * 3 + 1]; cb += mean[t * 3 + 2];
  }

  const order = new Int32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  order.sort((a, b) => (mean[a * 3] - mean[b * 3]) || (a - b));
  const sortedL = new Float32Array(count);
  for (let i = 0; i < count; i++) sortedL[i] = mean[order[i] * 3];

  library = { count, pixels, feat, mean, meanLin, order, sortedL, centroid: [cL / count, ca / count, cb / count] };
  post({
    type: 'ready',
    count,
    fineNames: meta.fineNames,
    fine: Uint8Array.from(meta.fine),
    origin: Int32Array.from(meta.origin),
  });
}

// ── photo → cells ───────────────────────────────────────────────────────────

function buildCells(image: ImageData, cols: number): Cells {
  const W = image.width;
  const H = image.height;
  const d = image.data;
  const rows = Math.max(1, Math.round((cols * H) / W));
  const BW = cols * 4;
  const BH = rows * 4;
  const sums = new Float64Array(BW * BH * 3);
  const counts = new Uint32Array(BW * BH);
  const bxOf = new Int32Array(W);
  for (let x = 0; x < W; x++) bxOf[x] = Math.min(BW - 1, Math.floor(((x + 0.5) * BW) / W));
  for (let y = 0; y < H; y++) {
    const row = Math.min(BH - 1, Math.floor(((y + 0.5) * BH) / H)) * BW;
    for (let x = 0; x < W; x++) {
      const k = row + bxOf[x];
      const i = (y * W + x) * 4;
      sums[k * 3] += LIN[d[i]];
      sums[k * 3 + 1] += LIN[d[i + 1]];
      sums[k * 3 + 2] += LIN[d[i + 2]];
      counts[k]++;
    }
  }
  const blockLin = new Float32Array(BW * BH * 3);
  const blockRGBA = new Uint8ClampedArray(BW * BH * 4);
  for (let by = 0; by < BH; by++) {
    for (let bx = 0; bx < BW; bx++) {
      const k = by * BW + bx;
      if (counts[k] > 0) {
        for (let c = 0; c < 3; c++) blockLin[k * 3 + c] = sums[k * 3 + c] / counts[k];
      } else {
        // Photo smaller than the block grid: sample the nearest pixel.
        const px = Math.min(W - 1, Math.floor(((bx + 0.5) * W) / BW));
        const py = Math.min(H - 1, Math.floor(((by + 0.5) * H) / BH));
        const i = (py * W + px) * 4;
        for (let c = 0; c < 3; c++) blockLin[k * 3 + c] = LIN[d[i + c]];
      }
      for (let c = 0; c < 3; c++) blockRGBA[k * 4 + c] = linearToSrgb8(blockLin[k * 3 + c]);
      blockRGBA[k * 4 + 3] = 255;
    }
  }

  const n = cols * rows;
  const feat = new Float32Array(n * FEAT);
  const mean = new Float32Array(n * 3);
  const meanLin = new Float32Array(n * 3);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const c = cy * cols + cx;
      let mL = 0, ma = 0, mb = 0, lr = 0, lg = 0, lb = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const k = ((cy * 4 + sy) * BW + cx * 4 + sx) * 3;
          const o = (c * BLOCKS + sy * 4 + sx) * 3;
          linearToLab(blockLin[k], blockLin[k + 1], blockLin[k + 2], feat, o);
          mL += feat[o]; ma += feat[o + 1]; mb += feat[o + 2];
          lr += blockLin[k]; lg += blockLin[k + 1]; lb += blockLin[k + 2];
        }
      }
      mean[c * 3] = mL / 16; mean[c * 3 + 1] = ma / 16; mean[c * 3 + 2] = mb / 16;
      meanLin[c * 3] = lr / 16; meanLin[c * 3 + 1] = lg / 16; meanLin[c * 3 + 2] = lb / 16;
    }
  }
  return { cols, rows, feat, mean, meanLin, blockRGBA };
}

// ── search ──────────────────────────────────────────────────────────────────

function lowerBound(values: Float32Array, x: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Exact best library image for one cell.
 *
 * D = β·(1/16)·Σ_blocks |ΔLab|² + (1−β)·|Δmean|². Because the mean is the
 * average of the block colours, (1/16)·Σ|Δblock|² ≥ |Δmean|², so D ≥ |Δmean|² ≥
 * ΔL². Walking the library outward from the cell's lightness lets us stop as
 * soon as ΔL² exceeds the best distance found, which is exact, not approximate.
 *
 * Returns library index * 2 + mirrored, or −1 if every image is blocked.
 */
function searchBest(
  lib: Library, c: Cells, cell: number, beta: number, mirror: boolean,
  stamp: Int32Array, mark: number, usage: Uint16Array | null, cap: number,
): number {
  const { order, sortedL, mean, feat } = lib;
  const cf = c.feat;
  const n = order.length;
  const co = cell * FEAT;
  const mL = c.mean[cell * 3];
  const ma = c.mean[cell * 3 + 1];
  const mb = c.mean[cell * 3 + 2];
  const wBlock = beta / 16;
  const wMean = 1 - beta;
  let hi = lowerBound(sortedL, mL);
  let lo = hi - 1;
  let best = -1;
  let bestD = Infinity;

  while (lo >= 0 || hi < n) {
    const dLo = lo >= 0 ? mL - sortedL[lo] : Infinity;
    const dHi = hi < n ? sortedL[hi] - mL : Infinity;
    let t: number;
    let dL: number;
    if (dLo <= dHi) { t = order[lo]; lo--; dL = dLo; } else { t = order[hi]; hi++; dL = dHi; }
    const dL2 = dL * dL;
    if (dL2 >= bestD) break;
    if (stamp[t] === mark) continue;
    if (usage !== null && usage[t] >= cap) continue;
    const m = t * 3;
    const da = mean[m + 1] - ma;
    const db = mean[m + 2] - mb;
    const meanD = dL2 + da * da + db * db;
    if (meanD >= bestD) continue;

    const fo = t * FEAT;
    let s0 = 0;
    let s1 = 0;
    for (let b = 0; b < BLOCKS; b++) {
      const ci = co + b * 3;
      const c0 = cf[ci], c1 = cf[ci + 1], c2 = cf[ci + 2];
      let k = fo + b * 3;
      let e0 = feat[k] - c0, e1 = feat[k + 1] - c1, e2 = feat[k + 2] - c2;
      s0 += e0 * e0 + e1 * e1 + e2 * e2;
      if (mirror) {
        k = fo + ((b & ~3) + 3 - (b & 3)) * 3;
        e0 = feat[k] - c0; e1 = feat[k + 1] - c1; e2 = feat[k + 2] - c2;
        s1 += e0 * e0 + e1 * e1 + e2 * e2;
      }
    }
    const d0 = wBlock * s0 + wMean * meanD;
    if (d0 < bestD) { bestD = d0; best = t * 2; }
    if (mirror) {
      const d1 = wBlock * s1 + wMean * meanD;
      if (d1 < bestD) { bestD = d1; best = t * 2 + 1; }
    }
  }
  return best;
}

/** RMS ΔE over the 16 sub-blocks for a placed tile (the honest "how close" number). */
function blockDeltaE(lib: Library, c: Cells, cell: number, code: number): number {
  const t = code >> 1;
  const flip = code & 1;
  const fo = t * FEAT;
  const co = cell * FEAT;
  let s = 0;
  for (let b = 0; b < BLOCKS; b++) {
    const k = fo + (flip ? (b & ~3) + 3 - (b & 3) : b) * 3;
    const ci = co + b * 3;
    const e0 = lib.feat[k] - c.feat[ci];
    const e1 = lib.feat[k + 1] - c.feat[ci + 1];
    const e2 = lib.feat[k + 2] - c.feat[ci + 2];
    s += e0 * e0 + e1 * e1 + e2 * e2;
  }
  return Math.sqrt(s / BLOCKS);
}

function place(lib: Library, c: Cells, p: MatchParams): { assignment: Int32Array; deltaE: Float32Array; capRelaxed: number } {
  const { cols, rows } = c;
  const n = cols * rows;
  const beta = Math.max(0, Math.min(1, p.structure));
  const cap = p.cap > 0 ? p.cap : 0;
  const radius = Math.max(0, Math.round(p.radius));

  // Hardest cells first: colours far from the library's centre of mass are rare,
  // so they get first pick before common colours use the good candidates up.
  const rand = mulberry32(0x5eed + cols * 7919);
  const priority = new Float64Array(n);
  const [gL, ga, gb] = lib.centroid;
  for (let i = 0; i < n; i++) {
    const dL = c.mean[i * 3] - gL, da = c.mean[i * 3 + 1] - ga, db = c.mean[i * 3 + 2] - gb;
    priority[i] = Math.sqrt(dL * dL + da * da + db * db) + rand() * 2;
  }
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => (priority[b] - priority[a]) || (a - b));

  const out = new Int32Array(n).fill(-1);
  const err = new Float32Array(n);
  const stamp = new Int32Array(lib.count);
  const usage = new Uint16Array(lib.count);
  let mark = 0;
  let capRelaxed = 0;

  for (let step = 0; step < n; step++) {
    const cell = order[step];
    const cx = cell % cols;
    const cy = (cell / cols) | 0;
    mark++;
    for (let dy = -radius; dy <= radius; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= rows) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= cols) continue;
        const a = out[y * cols + x];
        if (a >= 0) stamp[a >> 1] = mark;
      }
    }
    let code = searchBest(lib, c, cell, beta, p.mirror, stamp, mark, cap > 0 ? usage : null, cap);
    if (code < 0 && cap > 0) {
      code = searchBest(lib, c, cell, beta, p.mirror, stamp, mark, null, 0);
      capRelaxed++;
    }
    if (code < 0) code = searchBest(lib, c, cell, beta, p.mirror, stamp, -1, null, 0);
    out[cell] = code;
    usage[code >> 1]++;
    err[cell] = blockDeltaE(lib, c, cell, code);
    if ((step & 511) === 0) progress(`Placing tiles · ${step.toLocaleString('en-US')} of ${n.toLocaleString('en-US')}`, step / n);
  }
  return { assignment: out, deltaE: err, capRelaxed };
}

// ── compose ─────────────────────────────────────────────────────────────────

function compose(lib: Library, c: Cells, codes: Int32Array, correction: number): { bitmap: ImageBitmap; tilePx: number } {
  const { cols, rows } = c;
  let tilePx = TILE;
  while (tilePx > 8 && cols * rows * tilePx * tilePx > 24e6) tilePx /= 2;
  const step = TILE / tilePx;
  const inv = 1 / (step * step);
  const W = cols * tilePx;
  const H = rows * tilePx;
  const out = new Uint8ClampedArray(W * H * 4);
  const px = lib.pixels;
  const k = Math.max(0, Math.min(1, correction));

  for (let cell = 0; cell < cols * rows; cell++) {
    const code = codes[cell];
    const t = code >> 1;
    const flip = code & 1;
    const sr = k * (c.meanLin[cell * 3] - lib.meanLin[t * 3]);
    const sg = k * (c.meanLin[cell * 3 + 1] - lib.meanLin[t * 3 + 1]);
    const sb = k * (c.meanLin[cell * 3 + 2] - lib.meanLin[t * 3 + 2]);
    const ox0 = (cell % cols) * tilePx;
    const oy0 = ((cell / cols) | 0) * tilePx;
    const base = t * TILE_PX * 3;
    for (let oy = 0; oy < tilePx; oy++) {
      let o = ((oy0 + oy) * W + ox0) * 4;
      for (let ox = 0; ox < tilePx; ox++, o += 4) {
        let r = 0, g = 0, b = 0;
        for (let j = 0; j < step; j++) {
          const sy = oy * step + j;
          for (let i = 0; i < step; i++) {
            const sxo = ox * step + i;
            const sx = flip ? TILE - 1 - sxo : sxo;
            const q = base + (sy * TILE + sx) * 3;
            r += LIN[px[q]];
            g += LIN[px[q + 1]];
            b += LIN[px[q + 2]];
          }
        }
        out[o] = linearToSrgb8(r * inv + sr);
        out[o + 1] = linearToSrgb8(g * inv + sg);
        out[o + 2] = linearToSrgb8(b * inv + sb);
        out[o + 3] = 255;
      }
    }
  }
  return { bitmap: toBitmap(out, W, H), tilePx };
}

function toBitmap(rgba: Uint8ClampedArray, w: number, h: number): ImageBitmap {
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d')!;
  ctx.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return canvas.transferToImageBitmap();
}

function errorBitmap(err: Float32Array, cols: number, rows: number): ImageBitmap {
  const rgba = new Uint8ClampedArray(cols * rows * 4);
  const stops: [number, number, number, number][] = [
    [0, 250, 250, 250],
    [0.55, 37, 99, 235],
    [1, 11, 26, 74],
  ];
  for (let i = 0; i < cols * rows; i++) {
    const t = Math.min(1, err[i] / 30);
    const s = t <= stops[1][0] ? 0 : 1;
    const a = stops[s];
    const b = stops[s + 1];
    const u = (t - a[0]) / (b[0] - a[0]);
    rgba[i * 4] = a[1] + (b[1] - a[1]) * u;
    rgba[i * 4 + 1] = a[2] + (b[2] - a[2]) * u;
    rgba[i * 4 + 2] = a[3] + (b[3] - a[3]) * u;
    rgba[i * 4 + 3] = 255;
  }
  return toBitmap(rgba, cols, rows);
}

// ── messages ────────────────────────────────────────────────────────────────

function run(id: number, p: MatchParams, rematch: boolean): void {
  if (!library || !photo) throw new Error('The library or the photo is not ready yet.');
  const key = `${photoVersion}:${p.cols}`;
  if (!cells || key !== cellsKey) {
    progress('Reading the photo', 0);
    cells = buildCells(photo, p.cols);
    cellsKey = key;
    rematch = true;
  }
  const c = cells;
  if (rematch || !assignment || !deltaE || !lastStats) {
    const started = performance.now();
    const placed = place(library, c, p);
    assignment = placed.assignment;
    deltaE = placed.deltaE;
    const used = new Set<number>();
    let sum = 0;
    for (let i = 0; i < assignment.length; i++) { used.add(assignment[i] >> 1); sum += deltaE[i]; }
    lastStats = {
      cells: assignment.length,
      unique: used.size,
      meanDeltaE: sum / assignment.length,
      capRelaxed: placed.capRelaxed,
      matchMs: performance.now() - started,
    };
  }
  progress('Laying the tiles', 0.98);
  const { bitmap, tilePx } = compose(library, c, assignment, p.correction);
  const target = toBitmap(new Uint8ClampedArray(c.blockRGBA), c.cols * 4, c.rows * 4);
  const error = errorBitmap(deltaE, c.cols, c.rows);
  const codes = assignment.slice();
  const errors = deltaE.slice();
  post(
    { type: 'result', id, cols: c.cols, rows: c.rows, tilePx, mosaic: bitmap, target, error, assignment: codes, deltaE: errors, stats: { ...lastStats } },
    [bitmap, target, error, codes.buffer, errors.buffer],
  );
}

addEventListener('message', (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.type === 'init') {
    loadLibrary(message.base).catch((error: unknown) => {
      post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    });
  } else if (message.type === 'photo') {
    photo = message.image;
    photoVersion++;
  } else if (message.type === 'run') {
    try {
      run(message.id, message.params, message.rematch);
    } catch (error) {
      post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }
});
