// A pan / zoom viewport over a content rectangle. Both studios draw through it:
// the mosaic as one large bitmap, the calligram as live vector glyphs.

export interface View {
  /** CSS px per content px. */
  scale: number;
  /** Content origin in CSS px. */
  tx: number;
  ty: number;
  dpr: number;
  /** Canvas size in CSS px. */
  width: number;
  height: number;
}

export type DrawFn = (ctx: CanvasRenderingContext2D, view: View) => void;

export class Viewport {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  onHover?: (point: { x: number; y: number; clientX: number; clientY: number } | null) => void;
  onZoom?: (relative: number) => void;

  private readonly drawFn: DrawFn;
  private contentW = 1;
  private contentH = 1;
  private scale = 1;
  private tx = 0;
  private ty = 0;
  private dpr = 1;
  private cssW = 1;
  private cssH = 1;
  private fitted = true;
  private frame = 0;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinchDistance = 0;
  private moved = false;

  constructor(canvas: HTMLCanvasElement, draw: DrawFn) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.drawFn = draw;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    this.bind();
  }

  get view(): View {
    return { scale: this.scale, tx: this.tx, ty: this.ty, dpr: this.dpr, width: this.cssW, height: this.cssH };
  }

  /** Zoom relative to fit (1 = fit to window). */
  get relativeZoom(): number {
    return this.scale / this.fitScale();
  }

  setContent(width: number, height: number, refit: boolean): void {
    const changed = width !== this.contentW || height !== this.contentH;
    this.contentW = width;
    this.contentH = height;
    if (refit || changed || this.fitted) this.fit();
    else this.request();
  }

  fit(): void {
    this.scale = this.fitScale();
    this.tx = (this.cssW - this.contentW * this.scale) / 2;
    this.ty = (this.cssH - this.contentH * this.scale) / 2;
    this.fitted = true;
    this.onZoom?.(1);
    this.request();
  }

  zoomAt(cssX: number, cssY: number, factor: number): void {
    const fit = this.fitScale();
    const next = Math.max(fit * 0.6, Math.min(fit * 80, this.scale * factor));
    const k = next / this.scale;
    this.tx = cssX - (cssX - this.tx) * k;
    this.ty = cssY - (cssY - this.ty) * k;
    this.scale = next;
    this.fitted = false;
    this.onZoom?.(this.relativeZoom);
    this.request();
  }

  /** Client coordinates → content coordinates. */
  toContent(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: (clientX - rect.left - this.tx) / this.scale, y: (clientY - rect.top - this.ty) / this.scale };
  }

  request(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.drawFn(this.ctx, this.view);
    });
  }

  private fitScale(): number {
    return Math.min(this.cssW / this.contentW, this.cssH / this.contentH) * 0.94;
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.cssW = Math.max(1, rect.width);
    this.cssH = Math.max(1, rect.height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.cssW * this.dpr);
    this.canvas.height = Math.round(this.cssH * this.dpr);
    if (this.fitted) this.fit();
    else this.request();
  }

  private local(event: PointerEvent | WheelEvent | MouseEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private bind(): void {
    const c = this.canvas;
    c.addEventListener('wheel', (event) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      const p = this.local(event);
      this.zoomAt(p.x, p.y, Math.exp(-event.deltaY * unit * 0.0016));
    }, { passive: false });

    c.addEventListener('dblclick', (event) => {
      const p = this.local(event);
      this.zoomAt(p.x, p.y, event.shiftKey || event.altKey ? 0.4 : 2.5);
    });

    c.addEventListener('pointerdown', (event) => {
      c.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, this.local(event));
      this.moved = false;
      if (this.pointers.size === 2) this.pinchDistance = this.currentPinch().distance;
      c.parentElement?.classList.add('dragging');
      this.onHover?.(null);
    });

    c.addEventListener('pointermove', (event) => {
      const p = this.local(event);
      const previous = this.pointers.get(event.pointerId);
      if (!previous) {
        const content = this.toContent(event.clientX, event.clientY);
        this.onHover?.({ ...content, clientX: event.clientX, clientY: event.clientY });
        return;
      }
      if (this.pointers.size === 1) {
        this.tx += p.x - previous.x;
        this.ty += p.y - previous.y;
        if (Math.abs(p.x - previous.x) + Math.abs(p.y - previous.y) > 0) this.moved = true;
        this.fitted = false;
        this.pointers.set(event.pointerId, p);
        this.request();
      } else if (this.pointers.size === 2) {
        this.pointers.set(event.pointerId, p);
        const pinch = this.currentPinch();
        if (this.pinchDistance > 0) this.zoomAt(pinch.cx, pinch.cy, pinch.distance / this.pinchDistance);
        this.pinchDistance = pinch.distance;
      }
    });

    const release = (event: PointerEvent) => {
      this.pointers.delete(event.pointerId);
      if (this.pointers.size < 2) this.pinchDistance = 0;
      if (this.pointers.size === 0) c.parentElement?.classList.remove('dragging');
    };
    c.addEventListener('pointerup', release);
    c.addEventListener('pointercancel', release);
    c.addEventListener('pointerleave', () => { if (this.pointers.size === 0) this.onHover?.(null); });

    window.addEventListener('keydown', (event) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) return;
      if (event.key === '0') this.fit();
      if (event.key === '+' || event.key === '=') this.zoomAt(this.cssW / 2, this.cssH / 2, 1.5);
      if (event.key === '-') this.zoomAt(this.cssW / 2, this.cssH / 2, 1 / 1.5);
    });
  }

  /** True when the last pointer interaction was a drag, not a click. */
  get wasDrag(): boolean {
    return this.moved;
  }

  private currentPinch(): { distance: number; cx: number; cy: number } {
    const [a, b] = Array.from(this.pointers.values());
    return { distance: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  }
}
