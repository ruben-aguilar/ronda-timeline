# /// script
# dependencies = ["numpy", "opencv-python-headless", "pillow", "requests"]
# ///
"""Fit the steepest part of El Tajo to the IGN MDT02 height bands.

The public WMS images give contours at 600 m, about 668 m and 700 m.
Retain the MDT05 surface outside the gorge. The corrected half-cell samples
are an interpretation, including the bed and the clearance around the bridge.
"""
import json
import math
from pathlib import Path

import cv2
import numpy as np
import requests
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "raw"
DATA = ROOT / "public/data"


def smooth(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def bands(cx, cy):
    # Centre a 2 m pixel on the scene origin, including a sample at each end.
    # A 500 x 500 request puts the origin at a corner of four pixels instead.
    def read(name, style, legend):
        path = RAW / f"mdt-{name}-aligned.png"
        if not path.exists():
            RAW.mkdir(exist_ok=True)
            response = requests.get("https://servicios.idee.es/wms-inspire/mdt", params={
                "SERVICE": "WMS", "VERSION": "1.3.0", "REQUEST": "GetMap",
                "LAYERS": "EL.ElevationGridCoverage", "STYLES": style, "CRS": "EPSG:25830",
                "BBOX": f"{cx-501},{cy-501},{cx+501},{cy+501}", "WIDTH": 501, "HEIGHT": 501,
                "FORMAT": "image/png",
            }, timeout=60)
            response.raise_for_status()
            path.write_bytes(response.content)
        rgb = np.asarray(Image.open(path).convert("RGB"))
        ids = np.array([(rgb == colour).all(axis=2) for colour in legend])
        if rgb.shape != (501, 501, 3) or not ids.any(axis=0).all() or not ids.any(axis=(1, 2)).all():
            raise ValueError(f"Unexpected IGN MDT02 elevation legend or extent for {style}")
        return ids.argmax(axis=0)

    rgb = read("rgb", "EL.ElevationGridCoverage.Default", [[138, 98, 43], [148, 118, 92], [150, 137, 146]])
    grey = read("grey", "Elevaciones", [[n, n, n] for n in (54, 61, 69, 77, 84)])
    # The intermediate contour is estimated from IGN GetFeatureInfo samples
    # on either side of the 69/77 transition of the greyscale rendering.
    return (rgb >= 1, grey >= 3, rgb == 2)


def triangle_grid(h):
    # Halfway along a grid diagonal use the same NE/SW vertices as Three.
    out = np.empty((401, 401), dtype="f")
    out[::2, ::2] = h
    out[1::2, ::2] = (h[:-1, :] + h[1:, :]) / 2
    out[::2, 1::2] = (h[:, :-1] + h[:, 1:]) / 2
    out[1::2, 1::2] = (h[1:, :-1] + h[:-1, 1:]) / 2
    return out


def shape_cliffs(h, band, x, z):
    # Signed distance (metres) to the mapped contour. Interpolate the field
    # before applying the height limits to avoid a staircase around each pixel.
    def distance(mask):
        def dist(a):
            return cv2.distanceTransform(a.astype('uint8'), cv2.DIST_L2, 5)
        field = dist(mask) - dist(~mask)
        # The contour runs halfway between pixel centres of opposite signs.
        field = cv2.GaussianBlur((field - 0.5 * np.sign(field)) * 2, (5, 5), 0.66)
        return cv2.remap(field, (x + 500) / 2, (z + 500) / 2, cv2.INTER_LINEAR,
                         borderMode=cv2.BORDER_REPLICATE)

    low, middle, high = map(distance, band)
    slope = np.hypot(*np.gradient(h, 2.5))
    steep = cv2.dilate(slope, np.ones((5, 5), np.uint8))
    fade = smooth(0.85, 2.8, steep) * (1 - smooth(7, 17, np.maximum(high, -low)))
    # Undo part of the smoothing across narrow ridges. The 5 m ground
    # surface extends too far into the gorge below the rim. Offset the face
    # by up to half a survey cell along the slope, limiting the drop to 8 m.
    local = cv2.GaussianBlur(slope, (5, 5), 1)
    sharper = 2 * h - cv2.GaussianBlur(h, (0, 0), 2.4)
    sharper -= np.minimum(8, 2.5 * local) * (1 - smooth(670, 700, h))
    area = np.ones((9, 9), np.uint8)
    sharper = np.clip(sharper, cv2.erode(h, area), cv2.dilate(h, area))

    # Use the contour bounds where the two datasets disagree. Continue
    # the local slope a short distance into the band to avoid flat shelves.
    lower, upper = np.full_like(h, -np.inf), np.full_like(h, np.inf)
    for field, level in [(low, 600), (middle, 668), (high, 700)]:
        margin = np.minimum(11, np.abs(field) * local)
        lower = np.where(field > 0, np.maximum(lower, level + margin), lower)
        upper = np.where(field < 0, np.minimum(upper, level - margin), upper)
    target = np.clip(sharper, lower, upper)
    for _ in range(2):
        correction = cv2.GaussianBlur(target - sharper, (5, 5), 0.84)
        target = np.clip(sharper + 0.7 * correction, lower, upper)

    plateau = cv2.dilate(h, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)))
    foot = cv2.erode(h, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    rim = 700 + np.clip(plateau - 700, 0, 27) * smooth(0, 6, high)
    bed = 600 - np.clip(600 - foot, 0, 24) * smooth(0, 8, -low)
    target = np.where(high > 0, np.maximum(target, rim), target)
    target = np.where(low < 0, np.minimum(target, bed), target)
    result = h + cv2.GaussianBlur((target - h) * fade, (3, 3), 0.54)
    # A corrected cliff lip can leave a trough where the old slope used to
    # be. Fill only new depressions on the plateau, preserving the original
    # relief and all lower elevations (including the river).
    disk = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
    def pits(grid):
        return cv2.morphologyEx(grid, cv2.MORPH_CLOSE, disk) - grid
    return result + np.maximum(0, pits(result) - pits(h)) * smooth(0, 4, high)


def alameda(h, x, z):
    # The OSM promenade continues along a terrace above the 700 m contour.
    # MDT05 blends the cliff with up to 20 m of that path. Carry the level
    # of its inland side (720–722 m) out to the railing.
    park = json.loads((DATA / "alameda.json").read_text())["park"]
    rim = np.array([park[0], park[2], park[13]])[::-1]
    depth = (x - np.interp(-z, rim[:, 1], rim[:, 0])) * 0.81
    grade = 720 + 2 * smooth(168, 209, -z)
    weight = smooth(-2, 2, depth) * (1 - smooth(17, 27, depth))
    weight *= smooth(145, 156, -z) * (1 - smooth(277, 285, -z))
    h += (grade - h) * weight
    # Soften the one-metre steps on the five avenues without blurring the
    # cliff edge or changing the levels along neighbouring building fronts.
    xy = np.array(park) * [0.4, -0.4] + 199
    mask = np.zeros(h.shape, dtype="uint8")
    cv2.fillPoly(mask, [np.rint(xy).astype("int32")], 1)
    interior = cv2.distanceTransform(mask, cv2.DIST_L2, 5)
    return h + (cv2.GaussianBlur(h, (9, 9), 2.2) - h) * smooth(3, 6, interior) * smooth(12, 20, depth)


def parador_terrace(h, x, z):
    # The bare-earth model puts the middle of OSM pool 198978807 some
    # 60 m down the cliff. The 1956, Interministerial and modern flights
    # all show a shelf. Follow the western railing and the southern lip
    # traced on PNOA. The exact shape of the overhang is unknown.
    features = json.loads((DATA / "modern.json").read_text())["features"]
    railing = next(f["points"] for f in features if f["id"] == 1022224805)
    edge = np.array(railing[::-1] + [
        [-80, -41.6], [-75, -40.8], [-69.4, -38.9], [-59, -31.1],
        [-50, -24.5], [-41.2, -16.4], [-28, -7.1], [-24.5, -3.7],
        [-40, 23], [-70, 30],
    ], dtype="f")
    distance = np.full_like(h, -20)
    for i, j in zip(*np.where((x > -122) & (x < -14) & (z > -41) & (z < 52))):
        distance[i, j] = cv2.pointPolygonTest(edge, (float(x[i, j]), float(-z[i, j])), True)
    # West promenade at ~717 m and Plaza de España at ~724 m. Keep the
    # basin level. Blend the inland side back into the measured streets.
    east = 0.841 * (x + 31.2) - 0.542 * (z - 4)
    south = 0.542 * (x + 31.2) + 0.841 * (z - 4)
    terrace = 717.3 + 6.1 * smooth(-44, -28, east)
    terrace += 2.6 * smooth(20, 43, -south) * smooth(-64, -46, east) * (1 - smooth(-44, -28, east))
    terrace -= 1.6 * smooth(-6, 6, east)
    weight = smooth(-9, -2.2, distance) * smooth(-49, -38, south) * (1 - smooth(1, 10, east))
    return h + (terrace - h) * weight


def bridge(h, x, z):
    # In the 5 m DEM the deck and piers partly fill the watercourse. Work in
    # bridge coordinates, as in src/puente-nuevo.ts. Keep the abutments.
    yaw = math.atan2(-51.4, 29.6)
    c, s = math.cos(yaw), math.sin(yaw)
    along = np.abs(c * (x - 5.8) - s * (z - 25.9))
    across = s * (x - 5.8) + c * (z - 25.9)
    shoulder = ((1 - smooth(20.5, 32, along)) * smooth(0, 6, across)
                * (1 - smooth(18, 30, across)))
    floor = 623 + np.maximum(along - 9, 0) * 0.65
    h = h - np.maximum(0, h - floor) * shoulder
    # The surface raster also bridges the lateral arch openings. Its upper
    # pixels include deck returns that are modelled separately in the scene.
    opening = (1 - smooth(30, 36.5, along)) * smooth(-21, -8, across) * (1 - smooth(14, 25, across))
    h -= np.maximum(0, h - (686.5 + 0.22 * along)) * opening
    channel = ((1 - smooth(5.5, 12, along)) * smooth(-28, -7, across)
               * (1 - smooth(12, 26, across)))
    bed = 620 - np.clip(across * 0.1, -1, 2)
    return h - np.maximum(0, h - bed) * channel


def lower_crossings(h, x, z):
    """Restore the two narrow ledges smoothed into the ravine in the 5 m DEM.

    Keep the measured river course clear. Reconstruct a short grade at each
    end, blending back into the survey before the next street junction.
    """
    data = json.loads((ROOT / "src/crossings.json").read_text())
    for key in ("viejo", "arabe"):
        site = data[key]
        yaw = math.radians(site["bearingFromEast"])
        c, s = math.cos(yaw), math.sin(yaw)
        u = (x - site["x"]) * c - (z + site["n"]) * s
        v = (x - site["x"]) * s + (z + site["n"]) * c
        deck, width = site["deck"], site["halfWidth"]
        if key == "viejo":
            # A rock shelf is visible under each spring in the photos.
            shelf = deck - 10 + 0.32 * (abs(u) - 6) + 0.65 * np.sin(v * 0.62)
            weight = smooth(2, 5.7, abs(u)) * (1 - smooth(5, 14, abs(v)))
            h += np.maximum(shelf - h, 0) * weight * (1 - smooth(9, 17, abs(u)))
        clear = smooth(site["start"] - 2, site["start"], u) * (1 - smooth(site["finish"], site["finish"] + 2, u))
        h -= np.maximum(h - deck + 0.27, 0) * clear * (1 - smooth(width, width + 3, abs(v)))
        for approach in site["approaches"]:
            distance = np.full_like(h, np.inf)
            target = h.copy()
            for (ax, an, ay), (bx, bn, by) in zip(approach, approach[1:]):
                dx, dn = bx - ax, bn - an
                k = np.clip(((x - ax) * dx - (z + an) * dn) / (dx * dx + dn * dn), 0, 1)
                d = np.hypot(x - ax - k * dx, z + an + k * dn)
                target = np.where(d < distance, ay + k * (by - ay), target)
                distance = np.minimum(distance, d)
            weight = (1 - smooth(width + 0.6, width + 5.6, distance)) * smooth(3.2, 5.7, abs(u))
            h += (target - h) * weight
    return h


def riverbed(h, x, z):
    # The centreline runs downstream. Cut through short spurious rises caused
    # by averaging the water with high banks, rather than raising the water.
    lines = json.loads((DATA / "tajo.json").read_text())["lines"]
    points = np.array(next(line["points"] for line in lines if line["kind"] == "river"))
    points[:, 1] *= -1
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]
    stations = np.arange(0, d[-1], 0.8)
    xp, zp = [np.interp(stations, d, axis) for axis in points.T]
    ix = ((xp - x[0, 0]) / 2.5).astype("f")
    iz = ((zp - z[0, 0]) / 2.5).astype("f")
    y = cv2.remap(h, ix, iz, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).ravel()
    inside = (ix > 4) & (iz > 4) & (ix < 396) & (iz < 396)
    profile = np.minimum.accumulate(np.where(inside, y, np.inf))
    result = h.copy()
    for a, b, height in zip(ix[inside], iz[inside], profile[inside]):
        i, j = int(b), int(a)
        rows, cols = slice(i - 3, i + 5), slice(j - 3, j + 5)
        radius = 2.5 * np.hypot(np.arange(i - 3, i + 5)[:, None] - b, np.arange(j - 3, j + 5) - a)
        patch = h[rows, cols]
        bed = patch - np.maximum(0, patch - height) * (1 - smooth(1.1, 4.6, radius))
        result[rows, cols] = np.minimum(result[rows, cols], bed)
    return result


def cascade(h, x, z):
    # The OSM river crosses a stone lip just beyond Puente Nuevo. MDT02
    # samples upstream contain the span. Below it the bed is at ~608.5 m
    # from (-20, -46) to (-36, -62). Keep the bridge clearance upstream.
    # The sill and plunge pool are an interpretation of the 2019 panorama.
    down = (z - 39.5 - (x + 13)) / math.sqrt(2)
    across = (z - 39.5 + (x + 13)) / math.sqrt(2)
    drop = smooth(-1.9, 1.7, down)
    pool = smooth(1, 6, down) * (1 - smooth(10, 16, down))
    floor = 618.4 - 9.9 * drop - 0.65 * pool
    width = 1.8 + 2.6 * pool
    weight = (1 - smooth(width, width + 4.2, abs(across)))
    weight *= smooth(-7, -2, down) * (1 - smooth(30, 44, down))
    return h - np.maximum(h - floor, 0) * weight


if __name__ == "__main__":
    meta = json.loads((DATA / "dem.json").read_text())
    dem = np.fromfile(DATA / "dem.bin", dtype="<u2").reshape(800, 800).astype("f") / 10
    base = triangle_grid(dem[300:501, 300:501])
    coord = (np.arange(401, dtype="f") - 199) * 2.5
    x, z = np.meshgrid(coord, coord)
    h = shape_cliffs(base, bands(meta["cx"], meta["cy"]), x, z)
    h = alameda(h, x, z)
    h = parador_terrace(h, x, z)
    h = riverbed(lower_crossings(bridge(h, x, z), x, z), x, z)
    h = cascade(h, x, z)
    change = (h - base) * (1 - smooth(476, 495, np.maximum(abs(x), abs(z))))
    row, col = np.nonzero(abs(change) > 0.1)
    # Only write the changed cells. Absolute decimetres, as for dem.bin.
    packed = np.stack([row, col, np.rint(10 * (base + change)[row, col])], axis=1)
    if not np.isfinite(packed).all() or abs(change).max() > 125:
        raise ValueError("Unexpected change in elevation")
    packed.astype('<u2').tofile(DATA / "gorge.bin")
    print(len(row), "adjusted samples,", len(row) * 6, "bytes")
