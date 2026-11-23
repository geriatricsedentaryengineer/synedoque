#!/usr/bin/env python3
"""Build the CIFAR-100 tile library used by the Mosaic studio.

Reads the official *binary* release of CIFAR-100 (raw bytes, no pickle), keeps a
class-balanced subset, and packs the 32x32 images into a few JPEG atlas pages
plus a meta.json with labels. The browser decodes the pages and computes every
matching feature itself, so what is matched is exactly what is displayed.

    python3 scripts/build_cifar_atlas.py                 # 200 per class = 20,000 tiles (~17 MB)
    python3 scripts/build_cifar_atlas.py --per-class 600 # all 60,000 tiles (~50 MB)

Requires numpy and Pillow:  pip install numpy pillow
"""
from __future__ import annotations

import argparse
import json
import sys
import tarfile
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

URL = "https://www.cs.toronto.edu/~kriz/cifar-100-binary.tar.gz"
ROOT = Path(__file__).resolve().parent.parent
RECORD = 2 + 3072  # coarse label, fine label, 32*32*3 planar pixels


def download(dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(".part")
    print(f"Downloading CIFAR-100 (~161 MB) from {URL}")

    def hook(blocks: int, block_size: int, total: int) -> None:
        if total > 0:
            done = min(1.0, blocks * block_size / total)
            sys.stdout.write(f"\r  {done * 100:5.1f}%")
            sys.stdout.flush()

    urllib.request.urlretrieve(URL, tmp, hook)
    print()
    tmp.rename(dest)


def read_member(tar: tarfile.TarFile, name: str) -> bytes:
    for member in tar.getmembers():
        if member.isfile() and member.name.endswith(name):
            handle = tar.extractfile(member)
            if handle is None:
                break
            return handle.read()
    raise SystemExit(f"{name} not found in archive; is this cifar-100-binary.tar.gz?")


def parse_split(raw: bytes) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    buf = np.frombuffer(raw, dtype=np.uint8)
    if buf.size % RECORD:
        raise SystemExit("Unexpected CIFAR-100 record size")
    rec = buf.reshape(-1, RECORD)
    coarse = rec[:, 0].copy()
    fine = rec[:, 1].copy()
    images = rec[:, 2:].reshape(-1, 3, 32, 32).transpose(0, 2, 3, 1).copy()  # N, 32, 32, RGB
    return images, fine, coarse


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--per-class", type=int, default=200, help="images kept per fine class (1-600, default 200)")
    parser.add_argument("--source", type=Path, default=ROOT / "scripts" / ".cache" / "cifar-100-binary.tar.gz")
    parser.add_argument("--out", type=Path, default=ROOT / "public" / "cifar")
    parser.add_argument("--quality", type=int, default=90, help="JPEG quality (default 90)")
    parser.add_argument("--grid", type=int, default=64, help="tiles per atlas row/column (default 64 -> 2048 px pages)")
    args = parser.parse_args()

    per_class = max(1, min(600, args.per_class))
    if not args.source.exists():
        download(args.source)

    with tarfile.open(args.source, "r:gz") as tar:
        train = parse_split(read_member(tar, "train.bin"))
        test = parse_split(read_member(tar, "test.bin"))
        fine_names = read_member(tar, "fine_label_names.txt").decode().split()
        coarse_names = read_member(tar, "coarse_label_names.txt").decode().split()

    images = np.concatenate([train[0], test[0]])
    fine = np.concatenate([train[1], test[1]])
    coarse = np.concatenate([train[2], test[2]])
    origin = np.arange(images.shape[0], dtype=np.int64)  # 0..49999 train, 50000..59999 test

    # Deterministic class-balanced subset: the first N of each class (train first).
    keep = np.sort(np.concatenate([np.flatnonzero(fine == c)[:per_class] for c in range(100)]))
    images, fine, coarse, origin = images[keep], fine[keep], coarse[keep], origin[keep]
    count = images.shape[0]

    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    for stale in out.glob("atlas-*.jpg"):
        stale.unlink()

    g = args.grid
    per_page = g * g
    pages = []
    for p, start in enumerate(range(0, count, per_page)):
        chunk = images[start:start + per_page]
        rows = (len(chunk) + g - 1) // g
        sheet = np.zeros((rows * 32, g * 32, 3), dtype=np.uint8)
        for i, tile in enumerate(chunk):
            r, c = divmod(i, g)
            sheet[r * 32:(r + 1) * 32, c * 32:(c + 1) * 32] = tile
        name = f"atlas-{p:02d}.jpg"
        # 4:4:4 chroma and 32 px tiles keep every JPEG block inside a single tile.
        Image.fromarray(sheet).save(out / name, quality=args.quality, subsampling=0, optimize=True)
        pages.append(name)
        print(f"  wrote {name} ({len(chunk)} tiles)")

    meta = {
        "dataset": "CIFAR-100",
        "source": URL,
        "tile": 32,
        "grid": g,
        "count": int(count),
        "pages": pages,
        "fineNames": fine_names,
        "coarseNames": coarse_names,
        "fine": fine.astype(int).tolist(),
        "coarse": coarse.astype(int).tolist(),
        "origin": origin.astype(int).tolist(),
    }
    (out / "meta.json").write_text(json.dumps(meta, separators=(",", ":")))
    size = sum(f.stat().st_size for f in out.iterdir()) / 1e6
    print(f"Done: {count:,} tiles, {len(pages)} pages, {size:.1f} MB in {out}")


if __name__ == "__main__":
    main()
