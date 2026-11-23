# Synédoque

Synédoque takes a photo and rebuilds it out of other, smaller things, in two different ways. **Mosaic** rebuilds it from thousands of real photographs, each only 32 pixels across, taken from a dataset called CIFAR-100. **Calligram** writes it out as one long sentence, with the lines of text following the edges in the photo and every letter sized so its ink matches how dark the photo is underneath it. Neither one is a filter that makes a picture look like a mosaic or like text. Each one plans where every tile or letter goes and checks how close the result is to the photo. From across the room you see the photo. Up close you see apples, whales and tractors, or a sentence you can read.

There's no machine learning in it, no neural networks or trained models. CIFAR-100 is a machine learning dataset, but here it's just a box of tiny pictures. Every decision comes from a deterministic algorithm, so the same photo and settings always give exactly the same mosaic. The calligram is the same, with one exception: it measures whichever fonts your computer has, so the letters can look slightly different from one machine to another.

<!-- HERO: the finished mosaic of the demo scene, with a zoom into a single tile. -->
![](docs/images/hero.jpg)

The mosaic above is 72 tiles across and 54 down, which makes 3,888 cells filled by 3,888 different photographs. Not one is used twice. <!-- TODO: add "It took N ms on a <machine>" from the footnote under the inspector. -->

---

## Mosaic

### The library

CIFAR-100 is 60,000 photographs at 32 × 32 pixels, split into 100 classes such as *maple tree*, *lobster*, *tractor* and *sea*. They are tiny, blurry and badly framed, which is exactly why they work. From a distance, a 32-pixel photo of the sea is just a patch of blue with a lighter band at the top.

By default the mosaic uses the first 200 images of each class, 20,000 in all. A short script packs them into five sheets of 64 × 64 tiles. The sheets are JPEGs, but they are saved so that JPEG's 8-pixel compression blocks never cross from one tile into the next, and the colours are kept at full resolution. The browser then unpacks the sheets and measures every tile itself, so what gets matched is exactly what gets drawn.

### Reading the photo

The photo is laid over a grid of cells, 72 across by default, with as many rows as its shape needs. Each cell is then cut again into a 4 × 4 grid of smaller blocks, and the average colour of each block is worked out. Every library image is measured the same way, as sixteen 8 × 8 blocks.

So a cell isn't just "blue". It's dark at the top, bright in the bottom-left corner, and a little warmer on the right. That's the difference between a mosaic that feels like a photo and one that feels like a paint chart.

Colours are averaged in linear light, meaning the actual amount of light, not the 0–255 numbers stored in the file. Those numbers are bunched up toward the dark end to suit how eyes work, so averaging them directly gives a result that's slightly too dark. When you step back from a mosaic, your eye blends real light. Once averaged, each colour is converted to CIELAB, a colour space where the distance between two colours roughly matches how different they look to you.

<!-- FIGURE -->
![](docs/images/target.jpg)
*What the mosaic is trying to match. Each cell, split into its 4 × 4 grid of average colours.*

None of this involves recognising what's in the picture. It only ever looks at colour, so a face and a mountain get exactly the same treatment.

### Finding a match

For each cell, Synédoque looks for the library image that's closest to it. "Closest" mixes two measurements: how far apart all sixteen blocks are, and how far apart the two overall average colours are.

$$
D \;=\; \beta \cdot \frac{1}{16}\sum_{\text{16 blocks}} \lVert \text{cell block} - \text{tile block} \rVert^2 \;+\; (1-\beta)\cdot \lVert \text{cell average} - \text{tile average} \rVert^2
$$

The first term rewards a tile whose layout matches, light where the cell is light and dark where it's dark. The second rewards a tile with the right overall colour. The *Match layout* slider sets β, which is 0.7 by default. Turned all the way down, the mosaic gets flatter and calmer. Turned all the way up, it keeps more edges and highlights but gets busier.

Comparing every cell with every tile would be slow: 3,888 cells times 20,000 tiles, twice over, because every tile can also be used flipped left to right. But the search can be exact and still skip most of the library. The overall average is the mean of the sixteen blocks, so the block term can never be smaller than the difference in averages. That difference in turn can never be smaller than the difference in lightness alone. So

$$
D \;\ge\; (\text{cell lightness} - \text{tile lightness})^2 .
$$

The library is sorted by lightness once. For each cell, Synédoque starts at the tiles with the closest lightness and works outward in both directions. As soon as the lightness gap alone is worse than the best match found so far, no tile further out can win, and the search stops. This isn't an approximation. It returns the same tile a full comparison would, but most of the library never gets looked at.

Flipped tiles cost almost nothing extra. A flipped tile has the same average colour, so it passes or fails the lightness check together with the original, and only its sixteen blocks need comparing a second time. A beach that slopes the wrong way often fits perfectly once it's mirrored.

### Placing the tiles

The best tile for every cell doesn't make a good mosaic. Left alone, the same patch of blue sky fills a hundred cells in a row, and the illusion falls apart. So placement follows two rules. Each image is used once, and the same image can't appear again within three cells, a 7 × 7 neighbourhood. Both rules can be changed. An image can be allowed twice, four times or without limit, and the no-repeat distance can be anything from zero to eight cells.

Once images are being used up, order matters. If the sky is filled first, it takes all the good blues, and the lake gets the leftovers. So cells are filled in order of how unusual their colour is, measured as the distance from the library's average colour. A saturated sunset or a deep shadow picks first, and common mid-tones pick last, when there are still plenty of options for them. A tiny seeded random nudge breaks ties, so the order is always the same.

Sometimes the grid has more cells than the library can fill under the rules: at 160 tiles across there can be more cells than there are images. Then the limit is relaxed for just the cells that need it, and the studio says how many there were, instead of quietly breaking its own rule.

### Laying the tiles

Tiles are copied in at full resolution, 32 × 32 pixels each, so zooming into the mosaic eventually shows the original CIFAR pixels. Only very large grids, over 24 million pixels in total, are drawn at 16 or 8 pixels per tile to save memory.

There are two optional finishing touches. *Colour correction* shifts each tile's overall colour part of the way toward its cell's, in linear light. It's set to 20% by default, which is enough to smooth over the worst mismatches without washing out the tiles. *Photo overlay* fades the original photo over the top. Plenty of mosaic generators lean on it heavily. Here it's off by default and its slider is labelled *cheat*.

<!-- FIGURE -->
![](docs/images/hover.jpg)
*Every tile can tell you what it is.*

Hover over any tile and it tells you which image it is, such as *maple tree, CIFAR-100 train #31,204*, whether it was flipped, and how far its colour was from the cell's. The colour error is measured in ΔE, the standard distance in CIELAB, averaged over the sixteen blocks before any colour correction. A *Made of* list shows which of the hundred classes the picture is really built from. <!-- TODO: e.g. "The demo scene turns out to be mostly sea, cloud and plain." -->

<!-- FIGURE -->
![](docs/images/error.jpg)
*The Error view. Darker cells are where the library ran out of good answers.* <!-- TODO: describe what your run shows, likely saturated colours and deep shadows. -->

---

## Calligram

### Reading the photo

The calligram starts from two things in the photo: how much ink each spot needs, and which way the edges run.

For the first, the photo's lightness is stretched so that its darkest 2% and brightest 2% reach the two ends of the scale. The result is then bent by an *Ink weight* curve, where ink = (1 − lightness)<sup>1/w</sup>, and w is 1.1 by default. That gives the share of paper each spot should cover with ink, from 0 (leave it white) to 1 (solid black).

For the direction, Synédoque checks how much the lightness changes moving sideways and moving down, everywhere on the photo, and averages those changes over a small neighbourhood. Together these form what's called the structure tensor. Where the lightness changes a lot in one direction and hardly at all in the other, there's a clean edge, and it runs the way the lightness barely changes. That's the direction the text should run. In flat areas like empty sky there's no edge to follow, so the direction leans gently toward horizontal, and plain areas read like lines on a page instead of noise. The *Flow smoothing* slider sets how large a neighbourhood gets averaged. Small values follow every edge, and large values follow only the big shapes.

All of this is worked out on a copy of the photo 480 pixels on its long side. The calligram itself is laid out on a page 1,600 pixels long.

### Laying out the lines

The text needs paths to run along. The default layout, *Flow*, traces lines that follow the edge directions and keeps them evenly spaced. It uses Jobard and Lefer's method for evenly spaced streamlines. Start one line in the middle of the page and follow the edge direction both ways until it hits the border, comes too close to another line, or loops back on itself. Then plant new starting points one line spacing to either side of it, every half spacing along its length, and repeat. When no starting points are left, a fine grid over the page catches any gaps.

The spacing isn't constant. With a base spacing of 14 pixels, lines sit 9.8 pixels apart where the photo is darkest and up to 30.8 pixels apart where it's lightest:

$$
\text{spacing} \;=\; \text{base} \times \big(0.7 + 1.5 \times (1 - \text{ink})\big)
$$

So before a single letter is placed, the lines alone already sketch the picture. Each line is then turned so it reads left to right, or top to bottom where it's steep. The lines are put in reading order, top to bottom and then left to right, so the sentence moves down the page roughly the way you'd read it.

<!-- FIGURE -->
![](docs/images/lines.jpg)
*The Lines view: the paths the text runs along, before any letters are placed.*

There are two simpler layouts as well. *Rows* is an ordinary page of straight lines, where only the size and weight of the letters carry the picture. *Spiral* is one line spiralling out from the centre, read clockwise, with the tops of the letters facing outward.

### Measuring the letters

Most text portraits treat every letter as the same grey square, which is why they tend to look muddy. An "m" puts down far more ink than an "i", and a bold "e" far more than a light one. So before setting any type, Synédoque draws each character in three weights, light (300), regular (500) and heavy (800), at 100 pixels tall, and measures two things. One is how far it advances along the line. The other is how much ink it actually puts down, counted pixel by pixel.

### Setting the type

Then it walks along every line, one letter at a time. A letter at size s takes up a strip of the line as long as its advance, a × s, and as tall as the line spacing, h. It covers c × s² of that strip with ink, where c is the ink area it measured for that character and weight. To cover the right share of the strip, d, the ink value at that spot,

$$
d \;=\; \frac{c\,s^2}{a\,s\,h}
\qquad\Longrightarrow\qquad
s \;=\; \frac{d\,a\,h}{c}.
$$

It tries the light weight first, then regular, then heavy, and uses the first one whose letter still fits on its line. That keeps letters as large and readable as possible. Where even the heavy weight can't put down enough ink, as in the darkest shadows, it uses heavy type at full size. Where the letter would be smaller than about a sixth of the line spacing, it would be too small to read, so Synédoque leaves a little blank paper and tries the same letter again a bit further along. The highlights are white paper, and the sentence is never skipped, only spaced out.

<!-- FIGURE -->
![](docs/images/closeup.jpg)
*A close-up. The letters grow and get heavier as the photo gets darker.*

### Checking the result

After setting the type, Synédoque checks how close it came. It draws the letters again, small, at the same 480-pixel size as the ink map. Then it blurs both images by about one line spacing, roughly how they look from across the room, and compares them. *Tone match* is one minus the average difference. <!-- TODO: "On the demo scene, Flow scores N% and Rows N%." --> That makes honest comparisons possible: Flow against Rows, serif against mono, or tight letter spacing against loose.

*Inverse* puts light letters on a dark page. Then the ink follows the photo's brightness instead of its darkness, and the whole layout runs again.

### Drawing it

The letters are drawn as real type, not pixels. At normal zoom, the page is shown from a cached image, and once you zoom in past that, the visible letters are drawn fresh at the new size, so they never blur. The calligram can be exported as a PNG, or as an SVG where every letter is its own text element. You can open that in a design tool, print it at any size or send it to a pen plotter.

---

## References

**Creating Evenly-Spaced Streamlines of Arbitrary Density**
Jobard and Lefer

**Learning Multiple Layers of Features from Tiny Images**
Krizhevsky

**Analyzing Oriented Patterns**
Kass and Witkin

**Photomosaics**
Silvers and Hawley

UI adapted from [impasto](https://github.com/donghaxkim/impasto).
