// Colour helpers shared by both studios and their workers. Everything that is
// averaged is averaged in linear light, because that is how colours blend when
// you step back from a mosaic or a page of small type.

export const SRGB8_TO_LINEAR: Float32Array = (() => {
  const table = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    table[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  return table;
})();

const LINEAR_STEPS = 4096;
const LINEAR_TO_SRGB8: Uint8ClampedArray = (() => {
  const table = new Uint8ClampedArray(LINEAR_STEPS + 1);
  for (let i = 0; i <= LINEAR_STEPS; i++) {
    const c = i / LINEAR_STEPS;
    const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    table[i] = Math.round(s * 255);
  }
  return table;
})();

export function linearToSrgb8(value: number): number {
  if (!(value > 0)) return 0;
  if (value >= 1) return 255;
  return LINEAR_TO_SRGB8[(value * LINEAR_STEPS + 0.5) | 0];
}

const EPSILON = 216 / 24389;
const KAPPA = 24389 / 27;
function labF(t: number): number {
  return t > EPSILON ? Math.cbrt(t) : (KAPPA * t + 16) / 116;
}

/** Linear sRGB (0..1) → CIELAB (D65), written to out[o..o+2]. */
export function linearToLab(r: number, g: number, b: number, out: Float32Array, o: number): void {
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);
  out[o] = 116 * fy - 16;
  out[o + 1] = 500 * (fx - fy);
  out[o + 2] = 200 * (fy - fz);
}

/** Perceptual lightness L* / 100 for an 8-bit sRGB pixel. */
export function srgb8Lightness(r: number, g: number, b: number): number {
  const y = 0.2126729 * SRGB8_TO_LINEAR[r] + 0.7151522 * SRGB8_TO_LINEAR[g] + 0.072175 * SRGB8_TO_LINEAR[b];
  return (116 * labF(y) - 16) / 100;
}
