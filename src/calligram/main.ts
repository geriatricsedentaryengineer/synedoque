import '../shared/style.css';
import {
  $, bindChoice, debounce, downloadBlob, footerHTML, formatInt, hideMessage, input, setStatus, showMessage, syncAllRanges, syncRange, topbarHTML,
} from '../shared/shell';
import { baseName, bindPhotoInputs, imageDataFrom, makeDemoPhoto } from '../shared/photo';
import { Viewport, type View } from '../shared/viewport';
import type { FromWorker, LayoutParams, ToWorker } from './protocol';
import type { LayoutMode } from './streamlines';
import { FAMILIES, type FamilyId, GlyphMetrics, type Glyphs, normaliseText, typeset } from './typeset';
import { type InkMode, paintScene, toSVG, toneScore } from './render';

const DEFAULT_TEXT = 'every picture is a long sentence read slowly. the eye follows the line of a cheek, the edge of a roof, the drift of a cloud, and the words follow the eye. here the letters grow where the shadows gather and thin out where the light comes in, so the page can be read twice: once as a story and once as a picture.';
const OUT_LONG_SIDE = 1600;
const FIELD_LONG_SIDE = 480;

interface Settings {
  mode: LayoutMode;
  spacing: number;
  smooth: number;
  inkWeight: number;
  tracking: number;
  family: FamilyId;
  caps: boolean;
  view: InkMode;
  text: string;
}

const defaults: Settings = {
  mode: 'flow', spacing: 14, smooth: 4, inkWeight: 1.1, tracking: 0.04, family: 'serif', caps: false, view: 'ink', text: DEFAULT_TEXT,
};

interface Layout {
  params: LayoutParams;
  fieldW: number;
  fieldH: number;
  ink: Float32Array;
  rgb: Uint8ClampedArray;
  paths: Float32Array[];
  ms: number;
}

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <div class="shell">
    ${topbarHTML('calligram', 'Preparing', 'vector type')}
    <main class="workspace">
      <section class="stage-column" aria-label="Calligram viewport">
        <div class="stage-heading">
          <div><p class="kicker">Study 02 <span>—</span> Calligram</p><h1>A photo, written<br class="mobile-break"> as one sentence.</h1></div>
          <div class="stage-heading-note"><span class="tiny-orb"></span><span>Each letter is sized to<br>match the tone beneath it</span></div>
        </div>
        <div class="viewport-shell">
          <div class="viewport-topline"><span><span class="live-dot"></span>Live page</span><span id="size-readout">—</span></div>
          <div class="canvas-wrap" id="canvas-wrap">
            <canvas class="stage" id="stage" aria-label="Calligram"></canvas>
            <div class="canvas-message" id="canvas-message" role="status"><span class="loader"></span><span>Setting the type…</span></div>
            <div class="light-hint"><span class="sun-icon">✳</span><span>Scroll to zoom · the text stays sharp</span></div>
          </div>
          <div class="viewport-bottomline"><span id="caption">Demo scene · dusk over water</span><span class="zoom-readout" id="zoom-readout">Fit</span></div>
        </div>
        <div class="stage-footnote"><span>02</span><span class="footnote-line"></span><span>Drop or paste a photo onto the page. Press 0 to fit.</span>
          <span class="stage-actions"><button class="ghost-button" id="fit-button">Fit</button><button class="ghost-button" id="png-button">PNG</button><button class="ghost-button" id="svg-button">SVG</button></span></div>
      </section>

      <aside class="inspector" aria-label="Calligram controls">
        <div class="inspector-head"><div><p class="kicker">Inspector</p><h2>Text &amp; layout</h2></div><button class="reset-button" id="reset-button" title="Restore default settings"><span>↺</span> Reset</button></div>

        <section class="control-section wide-section">
          <div class="section-label"><span>Source</span><span class="section-index">01</span></div>
          <div class="button-row">
            <label class="ghost-button">Upload photo<input type="file" id="file-input" accept="image/*"></label>
            <button class="ghost-button" id="demo-button">Demo scene</button>
          </div>
          <div class="field-label" style="margin-top:16px"><span>The sentence</span><span id="text-count" class="section-index"></span></div>
          <textarea class="text-input" id="text-input" spellcheck="false" maxlength="6000"></textarea>
          <div class="field-label" style="margin-top:12px"><span>Typeface</span></div>
          <div class="segmented three"><button data-family="serif">Serif</button><button data-family="sans">Sans</button><button data-family="mono">Mono</button></div>
          <div class="segmented" style="margin-top:6px"><button data-caps="off">As typed</button><button data-caps="on">Capitals</button></div>
        </section>

        <section class="control-section">
          <div class="section-label"><span>Layout</span><span class="section-index">02</span></div>
          <div class="segmented three"><button data-mode="flow">Flow</button><button data-mode="rows">Rows</button><button data-mode="spiral">Spiral</button></div>
          <p class="control-note" id="mode-note"></p>
          <label class="slider-control" for="spacing" style="margin-top:16px"><span class="control-name">Line spacing <output id="spacing-value"></output></span><input id="spacing" type="range" min="7" max="36" step="1"><span class="range-ends"><span>DENSE</span><span>OPEN</span></span></label>
          <label class="slider-control" for="smooth"><span class="control-name">Flow smoothing <output id="smooth-value"></output></span><input id="smooth" type="range" min="1.5" max="12" step="0.5"><span class="range-ends"><span>EVERY EDGE</span><span>BIG SHAPES</span></span></label>
        </section>

        <section class="control-section">
          <div class="section-label"><span>Tone</span><span class="section-index">03</span></div>
          <label class="slider-control" for="ink"><span class="control-name">Ink weight <output id="ink-value"></output></span><input id="ink" type="range" min="0.5" max="2.5" step="0.05"><span class="range-ends"><span>AIRY</span><span>HEAVY</span></span></label>
          <label class="slider-control" for="tracking"><span class="control-name">Letter spacing <output id="tracking-value"></output></span><input id="tracking" type="range" min="-0.05" max="0.4" step="0.01"><span class="range-ends"><span>TIGHT</span><span>LOOSE</span></span></label>
        </section>

        <section class="control-section view-section wide-section">
          <div class="section-label"><span>View mode</span><span class="section-index">04</span></div>
          <div class="view-grid" role="group" aria-label="View mode">
            <button class="view-option" data-view="ink"><span class="view-swatch sw-ink"></span><span>Ink</span></button>
            <button class="view-option" data-view="colour"><span class="view-swatch sw-colour"></span><span>Colour</span></button>
            <button class="view-option" data-view="inverse"><span class="view-swatch sw-inverse"></span><span>Inverse</span></button>
            <button class="view-option" data-view="lines"><span class="view-swatch sw-flow"></span><span>Lines</span></button>
          </div>
        </section>

        <div class="inspector-bottom">
          <div class="stats-title"><span>Type monitor</span><span class="stats-live"><i></i> live</span></div>
          <div class="stats-grid"><div><span class="stat-value" id="stat-lines">—</span><span class="stat-label">Lines</span></div><div><span class="stat-value" id="stat-letters">—</span><span class="stat-label">Letters</span></div><div><span class="stat-value" id="stat-tone">—</span><span class="stat-label">Tone match</span></div></div>
          <p class="gpu-footnote" id="footnote">Structure tensor · evenly spaced streamlines · measured glyph ink</p>
        </div>
      </aside>
    </main>
    ${footerHTML('Calligram study')}
  </div>`;

// ── state ───────────────────────────────────────────────────────────────────

const canvas = $('#stage') as HTMLCanvasElement;
const wrap = $('#canvas-wrap');
const message = $('#canvas-message');
const textInput = $('#text-input') as HTMLTextAreaElement;

let settings: Settings = { ...defaults };
let photoBitmap: ImageBitmap | null = null;
let photoName = 'demo';
let fieldImage: ImageData | null = null;
let outW = OUT_LONG_SIDE;
let outH = OUT_LONG_SIDE;
let layout: Layout | null = null;
let glyphs: Glyphs | null = null;
let cache: { canvas: HTMLCanvasElement; scale: number } | null = null;
let jobId = 0;
let busy = false;
let dirty = false;

const metricsByFamily = new Map<FamilyId, GlyphMetrics>();
const metricsFor = (family: FamilyId) => {
  let m = metricsByFamily.get(family);
  if (!m) { m = new GlyphMetrics(FAMILIES[family]); metricsByFamily.set(family, m); }
  return m;
};

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const send = (msg: ToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);

const viewport = new Viewport(canvas, draw);
viewport.onZoom = (z) => { $('#zoom-readout').textContent = z <= 1.001 ? 'Fit' : `${z.toFixed(1)}×`; };

// ── drawing ─────────────────────────────────────────────────────────────────

function draw(ctx: CanvasRenderingContext2D, v: View): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#f4f4f5';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (!layout) return;
  const k = v.scale * v.dpr;
  const ox = v.tx * v.dpr;
  const oy = v.ty * v.dpr;
  ctx.shadowColor = 'rgba(10, 10, 11, .12)';
  ctx.shadowBlur = 18 * v.dpr;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(ox, oy, outW * k, outH * k);
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;

  if (cache && k <= cache.scale * 1.05) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cache.canvas, ox, oy, outW * k, outH * k);
    return;
  }
  // Zoomed in past the cached raster: draw the letters as live vector type.
  const cull = { x0: -ox / k, y0: -oy / k, x1: (ctx.canvas.width - ox) / k, y1: (ctx.canvas.height - oy) / k };
  paintScene(ctx, glyphs, layout.paths, FAMILIES[settings.family], settings.view, { k, ox, oy, cull }, outW, outH, photoBitmap);
}

function rebuildCache(): void {
  if (!layout) { cache = null; return; }
  const scale = Math.min(2, 2600 / Math.max(outW, outH));
  const c = cache?.canvas ?? document.createElement('canvas');
  c.width = Math.round(outW * scale);
  c.height = Math.round(outH * scale);
  const ctx = c.getContext('2d')!;
  paintScene(ctx, glyphs, layout.paths, FAMILIES[settings.family], settings.view, { k: scale, ox: 0, oy: 0 }, outW, outH, photoBitmap);
  cache = { canvas: c, scale };
  viewport.request();
}

// ── layout + typesetting ────────────────────────────────────────────────────

function layoutParams(): LayoutParams {
  return {
    mode: settings.mode, spacing: settings.spacing, smooth: settings.smooth, inkWeight: settings.inkWeight,
    invert: settings.view === 'inverse', outW, outH,
  };
}

function sameLayout(a: LayoutParams, b: LayoutParams): boolean {
  return a.mode === b.mode && a.spacing === b.spacing && a.inkWeight === b.inkWeight && a.invert === b.invert
    && a.outW === b.outW && a.outH === b.outH && (a.mode !== 'flow' || a.smooth === b.smooth);
}

function dispatch(): void {
  if (busy || !dirty || !fieldImage) return;
  busy = true;
  dirty = false;
  const image = new ImageData(new Uint8ClampedArray(fieldImage.data), fieldImage.width, fieldImage.height);
  send({ type: 'layout', id: ++jobId, image, params: layoutParams() }, [image.data.buffer]);
}
const scheduleSoon = debounce(dispatch, 200);

function relayout(): void {
  dirty = true;
  showMessage(message, settings.mode === 'flow' ? 'Tracing lines along the edges…' : 'Setting the type…', { soft: true, progress: 0 });
  scheduleSoon();
}

function retypeset(): void {
  if (!layout) return;
  const started = performance.now();
  const chars = normaliseText(settings.text, settings.caps);
  const metrics = metricsFor(settings.family);
  glyphs = typeset({
    paths: layout.paths, ink: layout.ink, rgb: layout.rgb, fieldW: layout.fieldW, fieldH: layout.fieldH,
    outW, outH, mode: layout.params.mode, base: layout.params.spacing, text: settings.text, metrics, tracking: settings.tracking,
  }, chars);
  const typesetMs = performance.now() - started;
  const score = toneScore(glyphs, FAMILIES[settings.family], layout.ink, layout.fieldW, layout.fieldH, outW, layout.params.spacing);
  $('#stat-lines').textContent = formatInt(glyphs.lines);
  $('#stat-letters').textContent = formatInt(glyphs.count);
  $('#stat-tone').textContent = `${Math.round(score * 100)}%`;
  $('#footnote').textContent = `Layout ${Math.round(layout.ms)} ms · typeset ${Math.round(typesetMs)} ms · ${chars.length - 1} characters, cycled`;
  rebuildCache();
}

worker.addEventListener('message', (event: MessageEvent<FromWorker>) => {
  const data = event.data;
  if (data.type === 'progress') {
    if (data.id === jobId) showMessage(message, data.stage, { soft: true, progress: data.value });
    return;
  }
  busy = false;
  if (data.type === 'error') {
    setStatus('Error', 'failed');
    showMessage(message, data.message, { error: true });
    return;
  }
  if (data.id === jobId) {
    layout = { params: data.params, fieldW: data.fieldW, fieldH: data.fieldH, ink: data.ink, rgb: data.rgb, paths: data.paths, ms: data.ms };
    viewport.setContent(outW, outH, false);
    retypeset();
    setStatus('Type set', 'ready');
  }
  if (dirty || (layout && !sameLayout(layout.params, layoutParams()))) {
    dirty = true;
    dispatch();
  } else {
    hideMessage(message);
  }
});

// ── photo ───────────────────────────────────────────────────────────────────

function usePhoto(bitmap: ImageBitmap, name: string): void {
  photoBitmap?.close();
  photoBitmap = bitmap;
  photoName = name;
  const aspect = bitmap.width / bitmap.height;
  outW = aspect >= 1 ? OUT_LONG_SIDE : Math.round(OUT_LONG_SIDE * aspect);
  outH = aspect >= 1 ? Math.round(OUT_LONG_SIDE / aspect) : OUT_LONG_SIDE;
  fieldImage = imageDataFrom(bitmap, FIELD_LONG_SIDE);
  $('#caption').textContent = name === 'demo' ? 'Demo scene · dusk over water' : `Photo · ${name.slice(0, 48)}`;
  $('#size-readout').textContent = `${formatInt(outW)} × ${formatInt(outH)} px · vector`;
  viewport.setContent(outW, outH, true);
  relayout();
}

bindPhotoInputs({
  dropTarget: wrap,
  fileInput: input('#file-input'),
  onPhoto: (bitmap, name) => usePhoto(bitmap, name),
  onError: (text) => showMessage(message, text, { error: true }),
});
$('#demo-button').addEventListener('click', () => { void makeDemoPhoto().then((bmp) => usePhoto(bmp, 'demo')); });

// ── controls ────────────────────────────────────────────────────────────────

const spacingInput = input('#spacing');
const smoothInput = input('#smooth');
const inkInput = input('#ink');
const trackingInput = input('#tracking');

const MODE_NOTES: Record<LayoutMode, string> = {
  flow: 'Lines follow the edges in the photo and pack tighter where it is dark.',
  rows: 'Straight lines like a printed page. Only letter size and weight carry the picture.',
  spiral: 'One line spiralling out from the centre, read clockwise.',
};

function writeOutputs(): void {
  $('#spacing-value').textContent = `${settings.spacing}px`;
  $('#smooth-value').textContent = `${settings.smooth.toFixed(1)}px`;
  $('#ink-value').textContent = `${settings.inkWeight.toFixed(2)}×`;
  $('#tracking-value').textContent = `${settings.tracking >= 0 ? '+' : ''}${settings.tracking.toFixed(2)} em`;
  $('#mode-note').textContent = MODE_NOTES[settings.mode];
  $('#text-count').textContent = `${settings.text.length} CHARS`;
  smoothInput.disabled = settings.mode !== 'flow';
  smoothInput.closest('label')!.style.opacity = settings.mode === 'flow' ? '1' : '.45';
}

function loadControls(): void {
  spacingInput.value = String(settings.spacing);
  smoothInput.value = String(settings.smooth);
  inkInput.value = String(settings.inkWeight);
  trackingInput.value = String(settings.tracking);
  textInput.value = settings.text;
  selectMode(settings.mode);
  selectFamily(settings.family);
  selectCaps(settings.caps ? 'on' : 'off');
  selectView(settings.view);
  syncAllRanges();
  writeOutputs();
}

spacingInput.addEventListener('input', () => { settings.spacing = Number(spacingInput.value); syncRange(spacingInput); writeOutputs(); relayout(); });
smoothInput.addEventListener('input', () => { settings.smooth = Number(smoothInput.value); syncRange(smoothInput); writeOutputs(); relayout(); });
inkInput.addEventListener('input', () => { settings.inkWeight = Number(inkInput.value); syncRange(inkInput); writeOutputs(); relayout(); });
const retypesetSoon = debounce(retypeset, 120);
trackingInput.addEventListener('input', () => { settings.tracking = Number(trackingInput.value); syncRange(trackingInput); writeOutputs(); retypesetSoon(); });
textInput.addEventListener('input', () => { settings.text = textInput.value; writeOutputs(); retypesetSoon(); });

const selectMode = bindChoice('mode', (value) => { settings.mode = value as LayoutMode; writeOutputs(); relayout(); });
const selectFamily = bindChoice('family', (value) => { settings.family = value as FamilyId; retypeset(); });
const selectCaps = bindChoice('caps', (value) => { settings.caps = value === 'on'; retypeset(); });
const selectView = bindChoice('view', (value) => {
  const wasInverse = settings.view === 'inverse';
  settings.view = value as InkMode;
  // Inverse flips what "ink" means (light letters on dark), so the layout reruns.
  if (wasInverse !== (settings.view === 'inverse')) relayout();
  else rebuildCache();
});

$('#reset-button').addEventListener('click', () => {
  const needsLayout = !layout || !sameLayout(layout.params, { ...layoutParams(), ...{ mode: defaults.mode, spacing: defaults.spacing, smooth: defaults.smooth, inkWeight: defaults.inkWeight, invert: false } });
  settings = { ...defaults };
  loadControls();
  if (needsLayout) relayout();
  else retypeset();
});
$('#fit-button').addEventListener('click', () => viewport.fit());

$('#png-button').addEventListener('click', () => {
  if (!layout) return;
  const scale = 2.5;
  const out = document.createElement('canvas');
  out.width = Math.round(outW * scale);
  out.height = Math.round(outH * scale);
  paintScene(out.getContext('2d')!, glyphs, layout.paths, FAMILIES[settings.family], settings.view, { k: scale, ox: 0, oy: 0 }, outW, outH, photoBitmap);
  out.toBlob((blob) => { if (blob) downloadBlob(blob, `calligram-${baseName(photoName)}.png`); }, 'image/png');
});
$('#svg-button').addEventListener('click', () => {
  if (!layout || !glyphs) return;
  const svg = toSVG(glyphs, layout.paths, FAMILIES[settings.family], settings.view, outW, outH);
  downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `calligram-${baseName(photoName)}.svg`);
});

// ── start ───────────────────────────────────────────────────────────────────

loadControls();
void document.fonts.ready.then(() => makeDemoPhoto()).then((bmp) => usePhoto(bmp, 'demo'));
