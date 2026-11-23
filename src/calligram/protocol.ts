import type { LayoutMode } from './streamlines';

export interface LayoutParams {
  mode: LayoutMode;
  /** Base line spacing in output pixels. */
  spacing: number;
  /** Structure-tensor smoothing radius in field pixels (flow mode). */
  smooth: number;
  /** >1 lays down more ink, <1 less. */
  inkWeight: number;
  /** Light letters on a dark ground: ink follows brightness instead of darkness. */
  invert: boolean;
  outW: number;
  outH: number;
}

export type ToWorker = { type: 'layout'; id: number; image: ImageData; params: LayoutParams };

export type FromWorker =
  | { type: 'progress'; id: number; stage: string; value: number }
  | {
      type: 'layout';
      id: number;
      params: LayoutParams;
      fieldW: number;
      fieldH: number;
      ink: Float32Array;
      rgb: Uint8ClampedArray;
      paths: Float32Array[];
      ms: number;
    }
  | { type: 'error'; id: number; message: string };
