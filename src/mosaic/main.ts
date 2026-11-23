import '../shared/style.css';
import {
  $, bindChoice, debounce, downloadBlob, footerHTML, formatInt, hideMessage, input, setStatus, showMessage, syncAllRanges, syncRange, topbarHTML,
} from '../shared/shell';
import { baseName, bindPhotoInputs, imageDataFrom, makeDemoPhoto } from '../shared/photo';
import { Viewport, type View } from '../shared/viewport';
import type { FromWorker, MatchParams, MosaicStats, ToWorker } from './protocol';

type ViewMode = 'mosaic' | 'target' | 'photo' | 'error';

const defaults: MatchParams = { cols: 72, structure: 0.7, mirror: true, radius: 3, cap: 1, correction: 0.2 };
const defaultOverlay = 0;

interface Result {
  cols: number;
  rows: number;
  tilePx: number;
  mosaic: ImageBitmap;
  target: ImageBitmap;
  error: ImageBitmap;
  assignment: Int32Array;
  deltaE: Float32Array;
  stats: MosaicStats;
}

interface LibraryInfo {
  count: number;
  fineNames: string[];
  fine: Uint8Array;
  origin: Int32Array;
}

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <div class="shell">
    ${topbarHTML('mosaic', 'Loading library', 'cifar-100')}
    <main class="workspace">
      <section class="stage-column" aria-label="Mosaic viewport">
        <div class="stage-heading">
          <div><p class="kicker">Study 01 <span>—</span> Photomosaic</p><h1>Thousands of tiny<br class="mobile-break"> pictures, one photo.</h1></div>
          <div class="stage-heading-note"><span class="tiny-orb"></span><span>Every tile is a real<br>32 × 32 CIFAR-100 image</span></div>
        </div>
        <div class="viewport-shell">
          <div class="viewport-topline"><span><span class="live-dot"></span>Live mosaic</span><span id="size-readout">—</span></div>
          <div class="canvas-wrap" id="canvas-wrap">
            <canvas class="stage" id="stage" aria-label="Photomosaic"></canvas>
            <div class="tile-tip" id="tile-tip"><canvas id="tip-canvas" width="32" height="32"></canvas><div><div class="tile-tip-name" id="tip-name"></div><div class="tile-tip-meta" id="tip-meta"></div></div></div>
            <div class="canvas-message" id="canvas-message" role="status"><span class="loader"></span><span>Opening the library…</span></div>
            <div class="light-hint"><span class="sun-icon">✳</span><span>Scroll to zoom · drag to pan · hover a tile</span></div>
          </div>
          <div class="viewport-bottomline"><span id="caption">Demo scene · dusk over water</span><span class="zoom-readout" id="zoom-readout">Fit</span></div>
        </div>
        <div class="stage-footnote"><span>01</span><span class="footnote-line"></span><span>Drop or paste a photo onto the canvas. Press 0 to fit.</span>
          <span class="stage-actions"><button class="ghost-button" id="fit-button">Fit</button><button class="ghost-button" id="export-button">Export PNG</button></span></div>
      </section>

      <aside class="inspector" aria-label="Mosaic controls">
        <div class="inspector-head"><div><p class="kicker">Inspector</p><h2>Tiles &amp; matching</h2></div><button class="reset-button" id="reset-button" title="Restore default settings"><span>↺</span> Reset</button></div>

        <section class="control-section wide-section">
          <div class="section-label"><span>Source</span><span class="section-index">01</span></div>
          <div class="button-row">
            <label class="ghost-button">Upload photo<input type="file" id="file-input" accept="image/*"></label>
            <button class="ghost-button" id="demo-button">Demo scene</button>
          </div>
          <p class="control-note" id="library-note">Loading CIFAR-100…</p>
        </section>

        <section class="control-section">
          <div class="section-label"><span>Grid</span><span class="section-index">02</span></div>
          <label class="slider-control" for="cols"><span class="control-name">Tiles across <output id="cols-value"></output></span><input id="cols" type="range" min="24" max="160" step="2"><span class="range-ends"><span>BOLD</span><span>FINE</span></span></label>
          <label class="slider-control" for="structure"><span class="control-name">Match layout <output id="structure-value"></output></span><input id="structure" type="range" min="0" max="1" step="0.05"><span class="range-ends"><span>AVERAGE COLOUR</span><span>4×4 LAYOUT</span></span></label>
          <div class="field-label" style="margin-top:16px"><span>Mirrored copies</span></div>
          <div class="segmented"><button data-mirror="off">Off</button><button data-mirror="on">Allow</button></div>
        </section>

        <section class="control-section">
          <div class="section-label"><span>Variety</span><span class="section-index">03</span></div>
          <div class="field-label"><span>Uses per image</span></div>
          <div class="segmented four"><button data-cap="1">Once</button><button data-cap="2">Twice</button><button data-cap="4">4×</button><button data-cap="0">Free</button></div>
          <label class="slider-control" for="radius" style="margin-top:16px"><span class="control-name">No repeats within <output id="radius-value"></output></span><input id="radius" type="range" min="0" max="8" step="1"><span class="range-ends"><span>OFF</span><span>8 TILES</span></span></label>
          <p class="control-note" id="variety-note"></p>
        </section>

        <section class="control-section">
          <div class="section-label"><span>Finish</span><span class="section-index">04</span></div>
          <label class="slider-control" for="correction"><span class="control-name">Colour correction <output id="correction-value"></output></span><input id="correction" type="range" min="0" max="1" step="0.01"><span class="range-ends"><span>HONEST</span><span>TINTED</span></span></label>
          <label class="slider-control" for="overlay"><span class="control-name">Photo overlay <output id="overlay-value"></output></span><input id="overlay" type="range" min="0" max="0.6" step="0.01"><span class="range-ends"><span>NONE</span><span>CHEAT</span></span></label>
        </section>

        <section class="control-section view-section wide-section">
          <div class="section-label"><span>View mode</span><span class="section-index">05</span></div>
          <div class="view-grid" role="group" aria-label="View mode">
            <button class="view-option selected" data-view="mosaic"><span class="view-swatch sw-mosaic"></span><span>Mosaic</span></button>
            <button class="view-option" data-view="target"><span class="view-swatch sw-target"></span><span>Target</span></button>
            <button class="view-option" data-view="photo"><span class="view-swatch sw-photo"></span><span>Photo</span></button>
            <button class="view-option" data-view="error"><span class="view-swatch sw-error"></span><span>Error</span></button>
          </div>
        </section>

        <div class="inspector-bottom">
          <div class="stats-title"><span>Match monitor</span><span class="stats-live"><i></i> live</span></div>
          <div class="stats-grid"><div><span class="stat-value" id="stat-tiles">—</span><span class="stat-label">Tiles</span></div><div><span class="stat-value" id="stat-unique">—</span><span class="stat-label">Unique images</span></div><div><span class="stat-value" id="stat-delta">—</span><span class="stat-label">Mean ΔE</span></div></div>
          <div class="census" id="census"></div>
          <p class="gpu-footnote" id="footnote">Exact search · CIELAB · 4×4 sub-blocks per tile</p>
        </div>
      </aside>
    </main>
    ${footerHTML('Photomosaic study')}
  </div>`;

// ── state ───────────────────────────────────────────────────────────────────

const canvas = $('#stage') as HTMLCanvasElement;
const wrap = $('#canvas-wrap');
const message = $('#canvas-message');
const tip = $('#tile-tip');
const tipCanvas = $('#tip-canvas') as HTMLCanvasElement;
const tipCtx = tipCanvas.getContext('2d')!;

let params: MatchParams = { ...defaults };
let overlay = defaultOverlay;
let view: ViewMode = 'mosaic';
let library: LibraryInfo | null = null;
let photoBitmap: ImageBitmap | null = null;
let photoName = 'demo';
let photoSent = false;
let result: Result | null = null;
let busy = false;
let dirty = false;
let needsRematch = true;
let jobId = 0;

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const send = (msg: ToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);

const viewport = new Viewport(canvas, draw);
viewport.onZoom = (z) => { $('#zoom-readout').textContent = z <= 1.001 ? 'Fit' : `${z.toFixed(1)}×`; };
viewport.onHover = hover;

// ── drawing ─────────────────────────────────────────────────────────────────

function draw(ctx: CanvasRenderingContext2D, v: View): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#f4f4f5';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (!result) return;
  const W = result.cols * result.tilePx;
  const H = result.rows * result.tilePx;
  const k = v.scale * v.dpr;
  ctx.setTransform(k, 0, 0, k, v.tx * v.dpr, v.ty * v.dpr);
  ctx.shadowColor = 'rgba(10, 10, 11, .12)';
  ctx.shadowBlur = 18 * v.dpr;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;

  const smooth = (on: boolean) => {
    ctx.imageSmoothingEnabled = on;
    if (on) ctx.imageSmoothingQuality = 'high';
  };
  if (view === 'mosaic') {
    // Shrinking: smooth. Enlarging past 1:1: show the real CIFAR pixels.
    smooth(k < 1);
    ctx.drawImage(result.mosaic, 0, 0, W, H);
    if (overlay > 0 && photoBitmap) {
      smooth(true);
      ctx.globalAlpha = overlay;
      ctx.drawImage(photoBitmap, 0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  } else if (view === 'target') {
    smooth(false);
    ctx.drawImage(result.target, 0, 0, W, H);
  } else if (view === 'photo' && photoBitmap) {
    smooth(true);
    ctx.drawImage(photoBitmap, 0, 0, W, H);
  } else if (view === 'error') {
    smooth(false);
    ctx.drawImage(result.error, 0, 0, W, H);
  }

  // Faint cell grid once tiles are big enough on screen to read individually.
  const cellOnScreen = result.tilePx * v.scale;
  if (view !== 'photo' && cellOnScreen > 28) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = `rgba(255, 255, 255, ${Math.min(0.5, (cellOnScreen - 28) / 120)})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const x0 = Math.max(0, Math.floor(-v.tx / v.scale / result.tilePx));
    const x1 = Math.min(result.cols, Math.ceil((v.width - v.tx) / v.scale / result.tilePx));
    const y0 = Math.max(0, Math.floor(-v.ty / v.scale / result.tilePx));
    const y1 = Math.min(result.rows, Math.ceil((v.height - v.ty) / v.scale / result.tilePx));
    for (let x = x0; x <= x1; x++) {
      const sx = Math.round((v.tx + x * result.tilePx * v.scale) * v.dpr) + 0.5;
      ctx.moveTo(sx, (v.ty + y0 * result.tilePx * v.scale) * v.dpr);
      ctx.lineTo(sx, (v.ty + y1 * result.tilePx * v.scale) * v.dpr);
    }
    for (let y = y0; y <= y1; y++) {
      const sy = Math.round((v.ty + y * result.tilePx * v.scale) * v.dpr) + 0.5;
      ctx.moveTo((v.tx + x0 * result.tilePx * v.scale) * v.dpr, sy);
      ctx.lineTo((v.tx + x1 * result.tilePx * v.scale) * v.dpr, sy);
    }
    ctx.stroke();
  }
}

function prettyName(name: string): string {
  return name.replace(/_/g, ' ');
}

function hover(point: { x: number; y: number; clientX: number; clientY: number } | null): void {
  if (!point || !result || !library || view === 'photo') {
    tip.classList.remove('visible');
    return;
  }
  const cx = Math.floor(point.x / result.tilePx);
  const cy = Math.floor(point.y / result.tilePx);
  if (cx < 0 || cy < 0 || cx >= result.cols || cy >= result.rows) {
    tip.classList.remove('visible');
    return;
  }
  const cell = cy * result.cols + cx;
  const code = result.assignment[cell];
  const index = code >> 1;
  const origin = library.origin[index];
  const split = origin < 50000 ? `train #${formatInt(origin)}` : `test #${formatInt(origin - 50000)}`;
  $('#tip-name').textContent = prettyName(library.fineNames[library.fine[index]] ?? 'unknown');
  $('#tip-meta').innerHTML = `CIFAR-100 · ${split}<br>ΔE ${result.deltaE[cell].toFixed(1)}${code & 1 ? ' · mirrored' : ''}<br>cell ${cx + 1}, ${cy + 1}`;
  tipCtx.imageSmoothingEnabled = false;
  tipCtx.clearRect(0, 0, 32, 32);
  tipCtx.drawImage(result.mosaic, cx * result.tilePx, cy * result.tilePx, result.tilePx, result.tilePx, 0, 0, 32, 32);

  const bounds = wrap.getBoundingClientRect();
  let left = point.clientX - bounds.left + 16;
  let top = point.clientY - bounds.top + 16;
  tip.classList.add('visible');
  const tw = tip.offsetWidth;
  const th = tip.offsetHeight;
  if (left + tw > bounds.width - 8) left = point.clientX - bounds.left - tw - 16;
  if (top + th > bounds.height - 8) top = point.clientY - bounds.top - th - 16;
  tip.style.left = `${Math.max(8, left)}px`;
  tip.style.top = `${Math.max(8, top)}px`;
}

// ── jobs ────────────────────────────────────────────────────────────────────

function dispatch(): void {
  if (busy || !dirty || !library || !photoSent) return;
  busy = true;
  dirty = false;
  const rematch = needsRematch || !result;
  needsRematch = false;
  send({ type: 'run', id: ++jobId, params: { ...params }, rematch });
}

const scheduleSoon = debounce(dispatch, 220);
function schedule(rematch: boolean): void {
  needsRematch ||= rematch;
  dirty = true;
  if (rematch) showMessage(message, 'Matching tiles…', { soft: true, progress: 0 });
  scheduleSoon();
}

worker.addEventListener('message', (event: MessageEvent<FromWorker>) => {
  const data = event.data;
  if (data.type === 'progress') {
    if (!message.classList.contains('hidden') || !library) showMessage(message, data.stage, { soft: !!library, progress: data.value });
  } else if (data.type === 'ready') {
    library = { count: data.count, fineNames: data.fineNames, fine: data.fine, origin: data.origin };
    setStatus('Library ready', 'ready');
    updateLibraryNote();
    dispatch();
  } else if (data.type === 'result') {
    busy = false;
    const previous = result;
    result = { cols: data.cols, rows: data.rows, tilePx: data.tilePx, mosaic: data.mosaic, target: data.target, error: data.error, assignment: data.assignment, deltaE: data.deltaE, stats: data.stats };
    if (previous) { previous.mosaic.close(); previous.target.close(); previous.error.close(); }
    const refit = !previous || previous.cols !== result.cols || previous.rows !== result.rows || previous.tilePx !== result.tilePx;
    viewport.setContent(result.cols * result.tilePx, result.rows * result.tilePx, refit);
    viewport.request();
    renderStats();
    if (dirty) dispatch();
    else hideMessage(message);
  } else if (data.type === 'error') {
    busy = false;
    if (data.message === 'missing-library') {
      setStatus('No library', 'failed');
      showMessage(message, 'The CIFAR-100 tile library has not been built yet.<br>Run <code>npm run atlas</code> once, then reload this page.', { error: true, html: true });
      $('#library-note').textContent = 'Library missing: run npm run atlas.';
    } else {
      setStatus('Error', 'failed');
      showMessage(message, data.message, { error: true });
    }
  }
});

function renderStats(): void {
  if (!result || !library) return;
  const s = result.stats;
  $('#stat-tiles').textContent = formatInt(s.cells);
  $('#stat-unique').textContent = formatInt(s.unique);
  $('#stat-delta').textContent = s.meanDeltaE.toFixed(1);
  $('#size-readout').textContent = `${result.cols} × ${result.rows} tiles · ${formatInt(result.cols * result.tilePx)} × ${formatInt(result.rows * result.tilePx)} px`;
  $('#footnote').textContent = `Exact search · CIELAB · 4×4 sub-blocks · matched in ${Math.round(s.matchMs)} ms`;
  const note = $('#variety-note');
  note.textContent = s.capRelaxed > 0
    ? `${formatInt(s.capRelaxed)} cells had to reuse an image: the grid is larger than the library allows at this limit.`
    : '';

  // What the photo is "made of": the most used CIFAR classes.
  const counts = new Map<number, number>();
  for (let i = 0; i < result.assignment.length; i++) {
    const label = library.fine[result.assignment[i] >> 1];
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 6);
  const max = top.length ? top[0][1] : 1;
  const total = result.assignment.length;
  $('#census').innerHTML = `<div class="stats-title"><span>Made of</span><span>${counts.size} of 100 classes</span></div>` + top.map(([label, n]) =>
    `<div class="census-row"><span>${prettyName(library!.fineNames[label])}</span><b>${(n / total * 100).toFixed(1)}%</b><span class="census-bar"><i style="width:${(n / max * 100).toFixed(1)}%"></i></span></div>`).join('');
}

function updateLibraryNote(): void {
  if (!library) return;
  const cols = params.cols;
  const rows = photoBitmap ? Math.max(1, Math.round(cols * photoBitmap.height / photoBitmap.width)) : 0;
  $('#library-note').innerHTML = `<strong>${formatInt(library.count)}</strong> CIFAR-100 images in the library${rows ? ` · <strong>${formatInt(cols * rows)}</strong> cells to fill` : ''}.`;
}

// ── photo ───────────────────────────────────────────────────────────────────

function usePhoto(bitmap: ImageBitmap, name: string): void {
  photoBitmap?.close();
  photoBitmap = bitmap;
  photoName = name;
  const data = imageDataFrom(bitmap, 1600);
  send({ type: 'photo', image: data }, [data.data.buffer]);
  photoSent = true;
  $('#caption').textContent = name === 'demo' ? 'Demo scene · dusk over water' : `Photo · ${name.slice(0, 48)}`;
  updateLibraryNote();
  schedule(true);
}

bindPhotoInputs({
  dropTarget: wrap,
  fileInput: input('#file-input'),
  onPhoto: (bitmap, name) => usePhoto(bitmap, name),
  onError: (text) => showMessage(message, text, { error: true }),
});
$('#demo-button').addEventListener('click', () => { void makeDemoPhoto().then((bmp) => usePhoto(bmp, 'demo')); });

// ── controls ────────────────────────────────────────────────────────────────

const colsInput = input('#cols');
const structureInput = input('#structure');
const radiusInput = input('#radius');
const correctionInput = input('#correction');
const overlayInput = input('#overlay');

function writeOutputs(): void {
  $('#cols-value').textContent = String(params.cols);
  $('#structure-value').textContent = `${Math.round(params.structure * 100)}%`;
  $('#radius-value').textContent = params.radius === 0 ? 'off' : `${params.radius} tile${params.radius > 1 ? 's' : ''}`;
  $('#correction-value').textContent = `${Math.round(params.correction * 100)}%`;
  $('#overlay-value').textContent = `${Math.round(overlay * 100)}%`;
}

function loadControls(): void {
  colsInput.value = String(params.cols);
  structureInput.value = String(params.structure);
  radiusInput.value = String(params.radius);
  correctionInput.value = String(params.correction);
  overlayInput.value = String(overlay);
  selectMirror(params.mirror ? 'on' : 'off');
  selectCap(String(params.cap));
  syncAllRanges();
  writeOutputs();
}

colsInput.addEventListener('input', () => { params.cols = Number(colsInput.value); syncRange(colsInput); writeOutputs(); updateLibraryNote(); schedule(true); });
structureInput.addEventListener('input', () => { params.structure = Number(structureInput.value); syncRange(structureInput); writeOutputs(); schedule(true); });
radiusInput.addEventListener('input', () => { params.radius = Number(radiusInput.value); syncRange(radiusInput); writeOutputs(); schedule(true); });
correctionInput.addEventListener('input', () => { params.correction = Number(correctionInput.value); syncRange(correctionInput); writeOutputs(); schedule(false); });
overlayInput.addEventListener('input', () => { overlay = Number(overlayInput.value); syncRange(overlayInput); writeOutputs(); viewport.request(); });
const selectMirror = bindChoice('mirror', (value) => { params.mirror = value === 'on'; schedule(true); });
const selectCap = bindChoice('cap', (value) => { params.cap = Number(value); schedule(true); });
bindChoice('view', (value) => { view = value as ViewMode; tip.classList.remove('visible'); viewport.request(); });

$('#reset-button').addEventListener('click', () => {
  params = { ...defaults };
  overlay = defaultOverlay;
  loadControls();
  updateLibraryNote();
  schedule(true);
});
$('#fit-button').addEventListener('click', () => viewport.fit());
$('#export-button').addEventListener('click', () => {
  if (!result) return;
  const W = result.cols * result.tilePx;
  const H = result.rows * result.tilePx;
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(result.mosaic, 0, 0);
  if (overlay > 0 && photoBitmap) {
    ctx.globalAlpha = overlay;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photoBitmap, 0, 0, W, H);
  }
  out.toBlob((blob) => { if (blob) downloadBlob(blob, `mosaic-${baseName(photoName)}-${result!.cols}x${result!.rows}.png`); }, 'image/png');
});

window.addEventListener('error', () => { setStatus('Error', 'failed'); });

// ── start ───────────────────────────────────────────────────────────────────

loadControls();
send({ type: 'init', base: new URL(`${import.meta.env.BASE_URL}cifar/`, location.href).href });
void makeDemoPhoto().then((bmp) => usePhoto(bmp, 'demo'));
