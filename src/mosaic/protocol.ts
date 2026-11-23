export interface MatchParams {
  /** Tiles across. Rows follow from the photo's aspect ratio. */
  cols: number;
  /** 0 = match only each cell's average colour, 1 = match its 4×4 layout. */
  structure: number;
  /** Also consider every library image flipped left-to-right. */
  mirror: boolean;
  /** No image may appear twice within this many cells. */
  radius: number;
  /** Maximum uses per library image; 0 = unlimited. */
  cap: number;
  /** 0..1: how far each tile's average colour is nudged toward its cell. */
  correction: number;
}

export type ToWorker =
  | { type: 'init'; base: string }
  | { type: 'photo'; image: ImageData }
  | { type: 'run'; id: number; params: MatchParams; rematch: boolean };

export interface MosaicStats {
  cells: number;
  unique: number;
  meanDeltaE: number;
  capRelaxed: number;
  matchMs: number;
}

export type FromWorker =
  | { type: 'progress'; stage: string; value: number }
  | { type: 'ready'; count: number; fineNames: string[]; fine: Uint8Array; origin: Int32Array }
  | {
      type: 'result';
      id: number;
      cols: number;
      rows: number;
      tilePx: number;
      mosaic: ImageBitmap;
      target: ImageBitmap;
      error: ImageBitmap;
      /** Per cell: library index * 2 + mirrored flag. */
      assignment: Int32Array;
      /** Per cell: RMS ΔE over the 4×4 sub-blocks, before colour correction. */
      deltaE: Float32Array;
      stats: MosaicStats;
    }
  | { type: 'error'; message: string };
