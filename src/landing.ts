import './shared/style.css';
import { footerHTML, topbarHTML } from './shared/shell';
import { makeDemoCanvas } from './shared/photo';
import { srgb8Lightness } from './shared/color';

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <div class="shell">
    ${topbarHTML('home', 'Two studies', 'no dependencies')}
    <main class="landing">
      <p class="kicker">Synédoque <span>—</span> Two studies in rebuilding a photo</p>
      <h1>A photo, rebuilt out of<br>other small things.</h1>
      <p class="landing-lede">Neither study knows what is in your picture. They only see light, colour and the direction edges run, then search for the arrangement of tiny pictures or letters that reads as the photo from across the room and as something else entirely up close.</p>
      <div class="study-grid">
        <a class="study-card" href="./mosaic.html">
          <div class="study-art"><canvas id="art-mosaic" width="640" height="400"></canvas></div>
          <p class="kicker">Study 01 <span>—</span> Photomosaic</p>
          <h2>Mosaic</h2>
          <p>Your photo rebuilt from thousands of 32×32 CIFAR-100 images. Each one is used once, and hovering any tile tells you what it really is.</p>
          <ul class="study-steps">
            <li><span>01</span>Split each cell into a 4×4 grid of colours</li>
            <li><span>02</span>Exact nearest-image search, pruned by lightness</li>
            <li><span>03</span>No repeats nearby, each picture used at most once</li>
          </ul>
        </a>
        <a class="study-card" href="./calligram.html">
          <div class="study-art"><canvas id="art-calligram" width="640" height="400"></canvas></div>
          <p class="kicker">Study 02 <span>—</span> Calligram</p>
          <h2>Calligram</h2>
          <p>Your photo written as one continuous sentence that follows the edges in the picture. Every letter is sized so its ink matches the darkness beneath it.</p>
          <ul class="study-steps">
            <li><span>01</span>Trace evenly spaced lines along the edges</li>
            <li><span>02</span>Measure how much ink every glyph lays down</li>
            <li><span>03</span>Size each letter to match the tone underneath</li>
          </ul>
        </a>
      </div>
    </main>
    ${footerHTML('Mosaic &amp; calligram')}
  </div>`;

const demo = makeDemoCanvas(640, 480);
const demoCtx = demo.getContext('2d', { willReadFrequently: true })!;
const pixels = demoCtx.getImageData(0, 40, 640, 400).data;

// Card art: a coarse block mosaic and a few rows of tone-sized type.
const mosaic = (document.querySelector('#art-mosaic') as HTMLCanvasElement).getContext('2d')!;
const cell = 16;
for (let y = 0; y < 400; y += cell) {
  for (let x = 0; x < 640; x += cell) {
    const i = ((y + cell / 2) * 640 + x + cell / 2) * 4;
    mosaic.fillStyle = `rgb(${pixels[i]},${pixels[i + 1]},${pixels[i + 2]})`;
    mosaic.fillRect(x, y, cell, cell);
  }
}

const type = (document.querySelector('#art-calligram') as HTMLCanvasElement).getContext('2d')!;
type.fillStyle = '#ffffff';
type.fillRect(0, 0, 640, 400);
type.fillStyle = '#111113';
type.textBaseline = 'middle';
const words = 'every picture is a long sentence read slowly ';
let k = 0;
for (let y = 6; y < 400; y += 11) {
  let x = 2;
  while (x < 640) {
    const i = (Math.min(399, y) * 640 + Math.min(639, Math.round(x))) * 4;
    const dark = 1 - srgb8Lightness(pixels[i], pixels[i + 1], pixels[i + 2]);
    const size = 3 + dark * 11;
    const ch = words[k++ % words.length];
    type.font = `${dark > 0.6 ? 700 : 400} ${size}px Georgia, serif`;
    type.fillText(ch, x, y);
    x += type.measureText(ch).width + 0.4;
  }
}
