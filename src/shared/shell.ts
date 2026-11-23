// Page chrome and small DOM helpers shared by the landing page and both studios.

export type StudioId = 'home' | 'mosaic' | 'calligram';

export function topbarHTML(current: StudioId, status: string, badge: string): string {
  const link = (id: StudioId, href: string, label: string) =>
    `<a href="${href}" class="${id === current ? 'current' : ''}">${label}</a>`;
  return `
    <header class="topbar">
      <a class="wordmark" href="./index.html" aria-label="Synédoque home">
        <span class="mark" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
        <span>SYNÉDOQUE<span class="wordmark-dot">.</span></span>
      </a>
      <nav class="topbar-center">
        ${link('mosaic', './mosaic.html', 'Mosaic')}${link('calligram', './calligram.html', 'Calligram')}
      </nav>
      <div class="topbar-right"><span class="gpu-indicator" id="status-indicator"><i></i><span id="status-label">${status}</span></span><span class="version">${badge}</span></div>
    </header>`;
}

export function footerHTML(left: string): string {
  return `<footer class="footer"><span>Synédoque <span class="footer-separator">/</span> ${left}</span><span>Built for close looking <span class="footer-spark">✳</span></span></footer>`;
}

export function $(selector: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`Missing element ${selector}`);
  return el;
}

export function input(selector: string): HTMLInputElement {
  return $(selector) as HTMLInputElement;
}

export function setStatus(label: string, state: 'busy' | 'ready' | 'failed'): void {
  const indicator = $('#status-indicator');
  indicator.classList.toggle('ready', state === 'ready');
  indicator.classList.toggle('failed', state === 'failed');
  $('#status-label').textContent = label;
}

/** Overlay message on the canvas: a spinner, a progress bar, or an error. */
export function showMessage(el: HTMLElement, text: string, opts: { error?: boolean; progress?: number; soft?: boolean; html?: boolean } = {}): void {
  el.classList.toggle('error', !!opts.error);
  el.classList.toggle('soft', !!opts.soft);
  el.replaceChildren();
  const indicator = document.createElement('span');
  indicator.className = opts.error ? 'error-symbol' : 'loader';
  if (opts.error) indicator.textContent = '!';
  const label = document.createElement('span');
  if (opts.html) label.innerHTML = text;
  else label.textContent = text;
  el.append(indicator, label);
  if (opts.progress !== undefined) {
    const bar = document.createElement('span');
    bar.className = 'progress';
    const fill = document.createElement('i');
    fill.style.width = `${Math.round(Math.max(0, Math.min(1, opts.progress)) * 100)}%`;
    bar.append(fill);
    el.append(bar);
  }
  el.classList.remove('hidden');
}

export function hideMessage(el: HTMLElement): void {
  el.classList.add('hidden');
}

export function syncRange(range: HTMLInputElement): void {
  const progress = ((Number(range.value) - Number(range.min)) / (Number(range.max) - Number(range.min))) * 100;
  range.style.setProperty('--range-progress', `${progress}%`);
}

export function syncAllRanges(): void {
  document.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach(syncRange);
}

/** Wire a group of buttons sharing a data attribute so exactly one is selected. */
export function bindChoice(attribute: string, onChange: (value: string) => void): (value: string) => void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(`[data-${attribute}]`));
  const select = (value: string) => buttons.forEach((b) => b.classList.toggle('selected', b.dataset[toCamel(attribute)] === value));
  buttons.forEach((button) => button.addEventListener('click', () => {
    const value = button.dataset[toCamel(attribute)]!;
    select(value);
    onChange(value);
  }));
  return select;
}

function toCamel(attribute: string): string {
  return attribute.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function formatInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function debounce<T extends unknown[]>(fn: (...args: T) => void, ms: number): (...args: T) => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (...args: T) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; fn(...args); }, ms);
  };
}
