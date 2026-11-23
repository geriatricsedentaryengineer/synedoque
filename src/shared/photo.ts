// Getting a photo in: file picker, drag and drop, paste, or the built-in demo scene.
import { mulberry32 } from './rng';

export type PhotoSource = ImageBitmap;

export async function bitmapFromBlob(blob: Blob): Promise<ImageBitmap> {
  // Respect EXIF rotation so phone photos come in upright.
  const options = { imageOrientation: 'from-image' } as unknown as ImageBitmapOptions;
  return createImageBitmap(blob, options);
}

/** Resample a bitmap so its long side is at most maxSide and read its pixels. */
export function imageDataFrom(source: ImageBitmap | HTMLCanvasElement, maxSide: number): ImageData {
  const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

/**
 * A deterministic, procedurally painted dusk landscape so the studio has
 * something to show before anyone drops in a photo: graded sky, a low sun,
 * three mountain ranges, a lake with a reflection and a few pines.
 */
export function makeDemoCanvas(width = 1200, height = 900): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(7);
  const sx = width / 1200;
  const sy = height / 900;
  ctx.scale(sx, sy);

  const sky = ctx.createLinearGradient(0, 0, 0, 640);
  sky.addColorStop(0, '#1c2a52');
  sky.addColorStop(0.38, '#5b5a8e');
  sky.addColorStop(0.7, '#e7906a');
  sky.addColorStop(1, '#ffd79c');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1200, 660);

  const glow = ctx.createRadialGradient(790, 540, 10, 790, 540, 360);
  glow.addColorStop(0, 'rgba(255, 244, 214, .95)');
  glow.addColorStop(0.18, 'rgba(255, 214, 160, .55)');
  glow.addColorStop(1, 'rgba(255, 190, 140, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1200, 700);
  ctx.fillStyle = '#fff3d6';
  ctx.beginPath();
  ctx.arc(790, 540, 62, 0, Math.PI * 2);
  ctx.fill();

  // A few long cloud bands.
  for (let i = 0; i < 7; i++) {
    const y = 120 + rand() * 300;
    const x = rand() * 1200;
    const w = 220 + rand() * 420;
    ctx.fillStyle = `rgba(${i % 2 ? '255, 214, 190' : '120, 100, 150'}, ${0.18 + rand() * 0.2})`;
    ctx.beginPath();
    ctx.ellipse(x, y, w, 10 + rand() * 14, -0.04, 0, Math.PI * 2);
    ctx.fill();
  }

  const ridge = (base: number, amp: number, color: string, seed: number) => {
    const r = mulberry32(seed);
    const phases = [r() * 6, r() * 6, r() * 6, r() * 6];
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 900);
    for (let x = 0; x <= 1200; x += 6) {
      const t = x / 1200;
      const y = base
        - amp * (0.55 * Math.sin(t * 5.1 + phases[0]) + 0.3 * Math.sin(t * 11.3 + phases[1]) + 0.15 * Math.sin(t * 27 + phases[2]))
        - amp * 0.35 * Math.abs(Math.sin(t * 3.2 + phases[3]));
      ctx.lineTo(x, y);
    }
    ctx.lineTo(1200, 900);
    ctx.closePath();
    ctx.fill();
  };
  ridge(560, 120, '#6b5a86', 11);
  ridge(615, 95, '#433b67', 23);
  ridge(672, 60, '#25233f', 37);

  const water = ctx.createLinearGradient(0, 690, 0, 900);
  water.addColorStop(0, '#7b6a8e');
  water.addColorStop(0.4, '#3a3256');
  water.addColorStop(1, '#151426');
  ctx.fillStyle = water;
  ctx.fillRect(0, 690, 1200, 210);
  for (let i = 0; i < 26; i++) {
    const y = 700 + i * 7.5;
    const w = 150 - i * 4 + rand() * 40;
    ctx.fillStyle = `rgba(255, 224, 176, ${0.75 - i * 0.026})`;
    ctx.fillRect(790 - w / 2 + (rand() - 0.5) * 30, y, w, 2.4);
  }

  ctx.fillStyle = '#0f0f1a';
  for (let i = 0; i < 9; i++) {
    const x = 40 + i * 52 + rand() * 30;
    const h = 120 + rand() * 150;
    const base = 900 - rand() * 30;
    ctx.beginPath();
    for (let k = 0; k < 5; k++) {
      const yk = base - (h * k) / 5;
      const wk = (h * (5 - k)) / 5 * 0.32;
      ctx.moveTo(x - wk, yk);
      ctx.lineTo(x, yk - h * 0.34);
      ctx.lineTo(x + wk, yk);
    }
    ctx.fill();
    ctx.fillRect(x - 3, base - 10, 6, 14);
  }
  return canvas;
}

export async function makeDemoPhoto(): Promise<ImageBitmap> {
  return createImageBitmap(makeDemoCanvas());
}

/** Wire a file input, drag-and-drop onto a target, and clipboard paste. */
export function bindPhotoInputs(options: {
  dropTarget: HTMLElement;
  fileInput: HTMLInputElement;
  onPhoto: (bitmap: ImageBitmap, name: string) => void;
  onError: (message: string) => void;
}): void {
  const accept = async (file: File | null | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      options.onError('That file is not an image. Try a JPG, PNG or WebP photo.');
      return;
    }
    try {
      options.onPhoto(await bitmapFromBlob(file), file.name);
    } catch {
      options.onError('That image could not be decoded by this browser.');
    }
  };
  options.fileInput.addEventListener('change', () => {
    void accept(options.fileInput.files?.[0]);
    options.fileInput.value = '';
  });
  const target = options.dropTarget;
  target.addEventListener('dragover', (event) => { event.preventDefault(); target.classList.add('drop-active'); });
  target.addEventListener('dragleave', () => target.classList.remove('drop-active'));
  target.addEventListener('drop', (event) => {
    event.preventDefault();
    target.classList.remove('drop-active');
    void accept(event.dataTransfer?.files?.[0]);
  });
  window.addEventListener('paste', (event) => {
    const item = Array.from(event.clipboardData?.items ?? []).find((entry) => entry.type.startsWith('image/'));
    if (item) void accept(item.getAsFile());
  });
}

export function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9-_]+/gi, '-').slice(0, 40) || 'photo';
}
