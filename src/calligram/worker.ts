// Calligram layout worker: photo → tone + edge field → lines for the text.
// Glyph metrics need the page's fonts, so typesetting happens on the main thread.
import { buildField } from './field';
import { flowPaths, rowPaths, spiralPaths } from './streamlines';
import type { FromWorker, ToWorker } from './protocol';

function post(message: FromWorker, transfer: Transferable[] = []): void {
  postMessage(message, { transfer });
}

addEventListener('message', (event: MessageEvent<ToWorker>) => {
  const { id, image, params } = event.data;
  try {
    const started = performance.now();
    post({ type: 'progress', id, stage: 'Reading light and edges', value: 0.05 });
    const field = buildField(image, { smooth: params.smooth, inkWeight: params.inkWeight, invert: params.invert });
    let paths: Float32Array[];
    if (params.mode === 'flow') {
      post({ type: 'progress', id, stage: 'Tracing lines along the edges', value: 0.15 });
      paths = flowPaths(field, params.outW, params.outH, params.spacing, (v) =>
        post({ type: 'progress', id, stage: 'Tracing lines along the edges', value: 0.15 + v * 0.8 }));
    } else if (params.mode === 'rows') {
      paths = rowPaths(params.outW, params.outH, params.spacing);
    } else {
      paths = spiralPaths(params.outW, params.outH, params.spacing);
    }
    const transfer: Transferable[] = [field.ink.buffer, field.rgb.buffer, ...paths.map((p) => p.buffer)];
    post({
      type: 'layout', id, params, fieldW: field.w, fieldH: field.h, ink: field.ink, rgb: field.rgb, paths, ms: performance.now() - started,
    }, transfer);
  } catch (error) {
    post({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });
  }
});
