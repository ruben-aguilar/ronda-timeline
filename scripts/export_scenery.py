# /// script
# dependencies = ["numpy", "opencv-python-headless", "pillow", "requests", "tifffile"]
# ///
"""Build the distant Sierra de Ronda, upper sky panorama and mobile material maps.

Run with uv run scripts/export_scenery.py [sierra|sky|rock|bark|materials|terrain]. Source images
are cached under raw/. Only the small runtime assets belong in public/.
"""
import hashlib
import json
import sys
from pathlib import Path

import cv2
import numpy as np
import requests
import tifffile
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "raw"
RAW.mkdir(exist_ok=True)
DATA = ROOT / "public/data"
TEX = ROOT / "public/textures"


def fetch(name, url):
    source = RAW / name
    if not source.exists():
        response = requests.get(url, timeout=300)
        response.raise_for_status()
        source.write_bytes(response.content)
    return source


def sierra():
    # IGN MDT25 and PNOA in ETRS89 / UTM 30N, centred on the original MDT05.
    city = json.loads((DATA / "dem.json").read_text())
    cx, cy = city["cx"], city["cy"]
    x0, x1, y0, y1 = cx - 16000, cx + 16000, cy - 16000, cy + 16000
    dem = tifffile.imread(fetch("sierra.tif",
        "https://servicios.idee.es/wcs-inspire/mdt?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage"
        f"&COVERAGEID=Elevacion25830_25&SUBSET=x({x0},{x1})&SUBSET=y({y0},{y1})&FORMAT=image/tiff"))
    if dem.shape != (1280, 1280) or not 0 < dem.min() < dem.max() < 2500:
        raise ValueError("Expected 32 km of MDT25 elevations in metres")

    # Same square rings as src/sierra.ts. Shorter edges near the city. Store
    # one copy of each corner. The client stitches the innermost ring to MDT05.
    radius = np.geomspace(2000, 16000, 65)[1:, None]
    across = np.arange(-64, 64)[None, :] * radius / 64
    x = np.concatenate([across, radius + across * 0, -across, -radius + across * 0], axis=1)
    z = np.roll(x, 128, axis=1)
    samples = cv2.remap(dem, (x / 25 + 639.5).astype('f'), (z / 25 + 639.5).astype('f'),
                        cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    samples.astype("<u2").tofile(DATA / "sierra.bin")

    # The first kilometres should retain field boundaries and roads. Store four
    # trapezoidal strips in a single atlas. The radius grows faster towards the
    # horizon, so a texel near the city covers ~3 m instead of ~20 m.
    def ortho(radius, x0, y0, name):
        tile = Image.open(fetch(name,
            "https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap"
            f"&LAYERS=OI.OrthoimageCoverage&STYLES=&CRS=EPSG:25830&BBOX={x0},{y0},{x0+radius},{y0+radius}"
            "&WIDTH=2048&HEIGHT=2048&FORMAT=image/jpeg")).convert("RGB")
        if tile.size != (2048, 2048):
            raise ValueError("Expected 2048 px square PNOA tiles")
        return np.array(tile)

    sources = []
    for extent in (4000, 8000):
        sources.append(np.vstack([np.hstack([
            ortho(extent, cx + (i - 1) * extent, cy - j * extent, f"sierra-{extent}-{i}-{j}.jpg")
            for i in range(2)]) for j in range(2)]))
    sources.append(ortho(32000, x0, y0, "sierra.jpg"))
    # Match the exposures of successive PNOA levels in their overlap.
    previous = np.asarray(Image.open(TEX / "ortho_2024.webp").resize((256, 256)))
    edge = np.maximum(*map(abs, np.mgrid[-128:128, -128:128])) > 104
    for pixels in sources:
        side = len(pixels)
        overlap = cv2.resize(pixels[side//4:-side//4, side//4:-side//4], (256, 256), interpolation=cv2.INTER_AREA)
        gains = previous[edge].mean(axis=0) / overlap[edge].mean(axis=0)
        for i in range(3):
            pixels[:, :, i] = cv2.convertScaleAbs(pixels[:, :, i], alpha=gains[i])
        previous = cv2.resize(pixels, (256, 256), interpolation=cv2.INTER_AREA)

    w, h, pad = 2048, 1024, 16
    u = np.clip((np.arange(w, dtype="f") + 0.5 - pad) / (w - 2 * pad), 0, 1)[None, :] * 2 - 1
    v = np.clip((np.arange(h, dtype="f") + 0.5 - pad) / (h - 2 * pad), 0, 1)[:, None]
    r = 2000 / (1 - (1 - 8 ** -0.5) * v) ** 2
    across = r * u
    radius = np.broadcast_to(r, across.shape)
    atlas = np.empty((h * 2, w * 2, 3), dtype=np.uint8)
    for side, (x, z) in enumerate(((across, -radius), (radius, across), (-across, radius), (-radius, -across))):
        image = None
        for extent, source in zip((4000, 8000, 16000), sources):
            scale = len(source) / (extent * 2)
            tile = cv2.remap(source, (x + extent) * scale - 0.5, (z + extent) * scale - 0.5,
                             cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
            if image is None:
                image = tile
            else:
                mix = np.clip((r / extent - 0.43) / 0.07, 0, 1)[:, :, None]
                image = image * (1 - mix) + tile * mix
        left, top = (side % 2) * w, (side // 2) * h
        atlas[top:top+h, left:left+w] = image
    result = Image.fromarray(atlas)
    result.resize((1280, 640), Image.Resampling.LANCZOS).save(TEX / "sierra-preview.webp", quality=75, method=6)
    result.save(TEX / "sierra.webp", quality=81, method=6)
    result.resize((2048, 1024), Image.Resampling.LANCZOS).save(TEX / "mobile/sierra.webp", quality=82, method=6)


def sky():
    source = fetch("sky8.hdr", "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/8k/"
                   "kloofendal_48d_partly_cloudy_puresky_8k.hdr")
    hdr = cv2.imread(str(source), cv2.IMREAD_UNCHANGED)
    if hdr is None or hdr.shape != (4096, 8192, 3):
        raise ValueError("Expected the Poly Haven 8K panorama")
    # Only the upper hemisphere is visible. Encode radiance with a soft
    # shoulder so white clouds still have headroom for ACES and late sun.
    for width in (2048, 4096, 8192):
        rgb = cv2.resize(hdr[:2048], (width, width // 4), interpolation=cv2.INTER_AREA)
        encoded = np.rint(255 * rgb / (rgb + 0.45)).astype('uint8')
        Image.fromarray(encoded[:, :, ::-1]).save(
            TEX / f"sky/clouds-{width}.webp", quality=93, method=6)


def rock():
    # Tesla Delacroix, Panorama of Ronda (2019). The adapted colour and normal
    # maps are CC BY-SA 4.0. See public/textures/photo/README.md for the credit.
    path = RAW / "tajo-panorama.jpg"
    if not path.exists():
        response = requests.get("https://upload.wikimedia.org/wikipedia/commons/7/7a/Panorama_of_Ronda.jpg",
                                headers={"User-Agent": "ronda-timeline/0.1 (personal project)"}, timeout=180)
        response.raise_for_status()
        path.write_bytes(response.content)
    if hashlib.sha256(path.read_bytes()).hexdigest() != "bc22da6ce03f4f1fbebcc0fd50cc90e817521725a8d5f5904f0058a4cf9938e8":
        raise ValueError("The panorama changed. Check the source and control points before exporting.")
    photo = np.asarray(Image.open(path).convert("RGB"))
    # Trace the exposed face to the left of Puente Nuevo, excluding buildings,
    # sky and the bridge. Rectify converging lines from the base of the valley.
    size, overlap = 2048, 256
    u = (np.arange(size + overlap) + 0.5) / (size + overlap)
    v = (np.arange(size + overlap)[:, None] + 0.5) / (size + overlap)

    def interpolate(top, bottom):
        columns = np.linspace(0, 1, len(top))
        return ((1 - v) * np.interp(u, columns, top) + v * np.interp(u, columns, bottom)).astype("f")

    x = interpolate([2520, 2740, 3000, 3250, 3460, 3715, 3900, 4100, 4320, 4490],
                    [2590, 2760, 2950, 3100, 3260, 3450, 3590, 3720, 3880, 4005])
    y = interpolate([1000, 850, 840, 760, 790, 858, 946, 1140, 1240, 1250],
                    [3150, 3180, 3180, 3160, 3110, 3100, 3040, 3020, 3000, 2940])
    rgb = cv2.remap(photo, x, y, cv2.INTER_CUBIC).astype("f") / 255
    # Reduce broad lighting and cast shadows, keeping fissures and particles.
    light = np.maximum(0.04, cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY))
    exposure = cv2.resize(cv2.GaussianBlur(cv2.resize(light, (144, 144), interpolation=cv2.INTER_AREA),
                                         (0, 0), 5), light.shape, interpolation=cv2.INTER_CUBIC)
    detail = np.log(light / np.maximum(exposure, 0.09))
    shade = 0.59 + 0.20 * (exposure - 0.5) + 0.25 * detail
    tint = 0.38 * rgb / light[:, :, None] + np.float32([0.68, 0.606, 0.51])
    face = shade[:, :, None] * tint

    def blend(p):
        t = smoothstep[:, None, None]
        p[:overlap] = p[:overlap] * t + p[size:] * (1 - t)
        return p[:size]

    # Overlap and blend opposite borders, including the corners. Wrap the
    # resulting surface before filtering normals to keep them seamless.
    f = np.arange(overlap, dtype="f") / (overlap - 1)
    smoothstep = f * f * (3 - 2 * f)
    face = blend(blend(face).transpose(1, 0, 2)).transpose(1, 0, 2)
    face = np.roll(face, -overlap // 2, axis=(0, 1))
    color = Image.fromarray(np.clip(face * 255, 0, 255).astype("uint8"))
    color.save(TEX / "photo/tajo-rock.webp", quality=92, method=6)
    color.resize((1536, 1536), Image.Resampling.LANCZOS).save(
        TEX / "mobile/tajo-rock.webp", quality=89, method=6)
    gray = cv2.cvtColor(face, cv2.COLOR_RGB2GRAY)
    for pixels, folder in [(1024, "photo"), (512, "mobile")]:
        depth = cv2.resize(gray, (pixels, pixels), interpolation=cv2.INTER_AREA)
        halo = np.pad(depth, 12, mode="wrap")
        depth += 0.8 * cv2.GaussianBlur(halo, (0, 0), 2.4)[12:-12, 12:-12]
        dx, dy = [np.roll(depth, -1, axis=k) - np.roll(depth, 1, axis=k) for k in (1, 0)]
        normal = np.stack([-dx * 2, dy * 2, np.ones_like(dx)], axis=2)
        normal /= np.linalg.norm(normal, axis=2)[:, :, None]
        Image.fromarray(np.rint(127.5 + 127.5 * normal).astype("uint8")).save(
            TEX / folder / "tajo-normal.webp", quality=89, method=6)


def bark():
    # Bark Platanus, Dimitrios Savva (Poly Haven, CC0). The source is a
    # seamless 1.5 m square. Reuse both small maps on desktop and mobile.
    for part, size in [("diff", 512), ("nor_gl", 256)]:
        name = f"bark_platanus_{part}_1k.jpg"
        path = fetch(name, f"https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/bark_platanus/{name}")
        image = Image.open(path).convert("RGB").resize((size, size), Image.Resampling.LANCZOS)
        image.save(TEX / f"bark-{part}.webp", quality=86, method=6)


def materials():
    out = TEX / "mobile/pbr"
    out.mkdir(exist_ok=True)
    for path in sorted((TEX / "pbr").glob("*.webp")):
        key, part = path.stem.split('_')
        if key in ('arena', 'blocks', 'cliff'):
            continue  # The gorge has its own photographic material.
        size = 512 if part == 'diff' else 256
        im = Image.open(path).resize((size, size), Image.Resampling.LANCZOS)
        im.save(out / path.name, quality=90, method=6)
    # Keep the entire original frame so photoX/photoY in the bridge shader
    # sample exactly the same masonry. The older crop has different framing.
    bridge = Image.open(TEX / "photo/puente-nuevo-original.jpg")
    bridge.thumbnail((1536, 2048), Image.Resampling.LANCZOS)
    bridge.save(TEX / "mobile/puente-nuevo.webp", quality=92, method=6)


def terrain():
    # Horizon angles from the local DEM. The average sky blocked by land gives
    # a soft, time-independent fill shadow inside the gorge, also on mobile.
    meta = json.loads((DATA / "dem.json").read_text())
    rows, cols = meta["rows"], meta["cols"]
    cell = meta["size"] / cols
    dem = np.fromfile(DATA / "dem.bin", dtype="<u2").reshape(rows, cols).astype("f") / 10
    gorge = np.fromfile(DATA / "gorge.bin", dtype="<u2").reshape(-1, 3)
    row, col, heights = gorge[(gorge[:, :2] % 2 == 0).all(axis=1)].T
    dem[300 + row // 2, 300 + col // 2] = heights / 10
    padded = np.pad(dem, 40, mode="edge")
    blocked = np.zeros_like(dem)
    for angle in np.arange(16) * np.pi / 8:
        slope = np.zeros_like(dem)
        for step in (1, 2, 4, 8, 14, 24, 40):
            dx, dz = np.rint(np.array([np.cos(angle), np.sin(angle)]) * step).astype(int)
            y, x = dz + 40, dx + 40
            rise = padded[y:y+rows, x:x+cols] - dem
            slope = np.maximum(slope, rise / (cell * np.hypot(dx, dz)))
        blocked += slope / np.sqrt(1.0 + slope * slope) / 16
    mask = np.asarray(Image.open(TEX / "urban_mask.png").convert("L"))
    h, w = mask.shape
    occlusion = cv2.resize(blocked, (w, h), interpolation=cv2.INTER_CUBIC)
    # Smooth distance from the mapped Guadalevín, for damp stone and bank cover.
    lines = json.loads((DATA / "tajo.json").read_text())["lines"]
    river = np.ones_like(mask)
    for line in lines:
        if line["kind"] == "river":
            points = np.array(line["points"]) * [w, -h] / meta["size"] + [w / 2, h / 2]
            cv2.polylines(river, [points.astype("int32")], False, 0)
    distance = cv2.distanceTransform(river, cv2.DIST_L2, 5) * meta["size"] / w
    channels = np.stack([mask, np.clip(occlusion, 0, 1) * 255,
                         np.clip(1 - distance / 32, 0, 1) * 255], axis=2)
    # The middle channel contributes only a soft shadow. Quantize it to
    # 33 levels, preserving full spatial resolution and independent channels.
    step = np.array([4, 8, 4])
    packed = np.clip(np.rint(channels / step) * step, 0, 255).astype("uint8")
    Image.fromarray(packed).save(TEX / "mobile/terrain-mask.webp", lossless=True, method=6)


if __name__ == "__main__":
    jobs = {"sierra": sierra, "sky": sky, "rock": rock, "bark": bark, "materials": materials, "terrain": terrain}
    for job in sys.argv[1:] or jobs:
        jobs[job]()
        print(job, "done")
