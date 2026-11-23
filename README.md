<h1 align="center">Synédoque</h1>

<p align="center">
  <img src="demo/photomosaic.png" width="300" height="200" alt="First image">
  <img src="demo/calligram.png" width="300" height="200" alt="Second image">
</p>



## What it does

- **Mosaic.** Rebuilds your photo from real 32×32 CIFAR-100 images, by default with no image used twice. Zoom in and every tile is a recognisable picture. Hover a tile and it tells you which one it is ("maple tree · train #31,204").
- **Calligram.** Writes your photo as text running along the edges in the picture. Every letter is sized and weighted so the ink it lays down matches the darkness under it. Zoom in as far as you like and the type stays sharp, and you can export it as SVG for printing or a pen plotter.
- **Runs anywhere.** Plain TypeScript with no runtime dependencies. All the work happens in Web Workers in your browser, and the same photo and settings always give the same result.

## Try it on your computer

You need [Node.js](https://nodejs.org) 20+ and Python 3 with `numpy` and `pillow`.

```sh
npm install
pip install numpy pillow

# source ~/.venv/bin/activate

# One time: download CIFAR-100 and pack the tile library into public/cifar
npm run atlas                     # 200 images per class = 20,000 tiles (~17 MB)
# npm run atlas -- --per-class 600  # all 60,000 tiles (~50 MB)

npm run dev                       # open the printed URL
npm run build                     # static site in dist/, deploy anywhere
```

The Calligram study doesn't need the atlas.

## How the mosaic works

1. **Look.** It splits the photo into cells, then splits each cell into a 4×4 grid of colours in CIELAB. Colours are averaged in linear light, because that is how they blend when you step back.
2. **Search.** For each cell it finds the closest library image under a blend of *layout* distance (all 16 sub-blocks) and *average colour* distance. The search is exact. Because the average is the mean of the sub-blocks, the distance can never be smaller than the difference in lightness. The library is sorted by lightness and walked outward from the cell's value, and the walk stops as soon as that lower bound beats the best match so far. Mirrored copies double the library at no extra cost.
3. **Place.** Rare colours go first, so common colours don't use up their only good matches. An image can't repeat within a set radius and, by default, is used only once. When the grid is bigger than the library allows, the limit is relaxed and the UI tells you how many cells were affected.
4. **Finish.** Tiles are copied at full resolution. *Colour correction* nudges each tile's average toward its cell in linear light. It defaults to 20% and is honestly labelled. *Photo overlay* is labelled "cheat" and is off by default.

Views: **Mosaic**, **Target** (the 4×4 colour grid it tried to match), **Photo**, **Error** (a heatmap of the ΔE for each cell). Stats show unique images, mean ΔE and which CIFAR classes the picture is "made of".

## How the calligram works

1. **Look.** It levels the photo's lightness into a tone map (how much ink each spot wants) and builds a smoothed structure tensor. That tensor's minor eigenvector is the direction the edges run.
2. **Lines.** *Flow* traces evenly spaced streamlines along that direction (Jobard & Lefer), with spacing that tightens in dark areas. *Rows* and *Spiral* are the classic alternatives.
3. **Measure.** It renders every character in three weights and measures its advance width and its actual ink area.
4. **Set.** It walks each line and solves `size = tone × advance × spacing / ink` for each letter, picking the lightest weight that fits on the line. Highlights leave paper showing instead of printing unreadably small letters.
5. **Check.** It re-renders the letters at low resolution, blurs both images at one line spacing, and reports *tone match* = 1 − mean |difference|.

Views: **Ink**, **Colour** (each letter coloured from the photo), **Inverse** (light type on dark, where tone follows brightness), and **Lines** (the streamlines the text runs along).

## Project layout

```
scripts/build_cifar_atlas.py   CIFAR-100 binary release → JPEG atlas pages + meta.json
src/shared/                    UI shell, pan/zoom viewport, colour science, photo input
src/mosaic/worker.ts           features, exact bounded search, placement, composition
src/mosaic/main.ts             studio UI, tile inspector, class census, export
src/calligram/field.ts         tone map + structure tensor
src/calligram/streamlines.ts   flow / rows / spiral line layout
src/calligram/typeset.ts       glyph ink measurement and tone-matched sizing
src/calligram/render.ts        canvas, SVG, tone score
```

## Demo

<p align="center">
  <img src="demo/mosaic-mona-72x107.png" alt="First image">
  <img src="demo/calligram-mona.png" alt="Second image">
</p>


## Credits

The tile images are [CIFAR-100](https://www.cs.toronto.edu/~kriz/cifar.html) (Krizhevsky, 2009). Streamline placement follows Jobard & Lefer, *Creating Evenly-Spaced Streamlines of Arbitrary Density* (1997).

## License

MIT
