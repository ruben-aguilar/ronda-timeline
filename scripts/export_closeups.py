# /// script
# dependencies = ["pillow", "requests"]
# ///
"""Export 15 cm PNOA detail for selected close views, also used on phones.

The IGN service is a rolling mosaic. Check its date before using a new tile.
Coordinates in src/closeups.json are offsets from Puente Nuevo in metres.
"""
import io
import json
from pathlib import Path

import requests
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
config = json.loads((ROOT / "src/closeups.json").read_text())
city = json.loads((ROOT / "public/data/dem.json").read_text())
pixels = config["pixels"]
half = pixels * config["pixelMetres"] / 2
raw = ROOT / "raw/closeups"
output = ROOT / "public/textures/near"
raw.mkdir(parents=True, exist_ok=True)
output.mkdir(parents=True, exist_ok=True)

with requests.Session() as session:
    for name, (x, n) in config["centres"].items():
        x, n = city["cx"] + x, city["cy"] + n
        bbox = f"{x-half:.2f},{n-half:.2f},{x+half:.2f},{n+half:.2f}"
        common = {
            "SERVICE": "WMS", "VERSION": "1.3.0", "STYLES": "", "CRS": config["crs"],
            "BBOX": bbox, "WIDTH": pixels, "HEIGHT": pixels,
        }
        key = f"{name}-{config['flightMonth']}-{bbox}"
        source = raw / f"{key}.jpg"
        info = raw / f"{key}.json"
        if not source.exists() or not info.exists():
            result = session.get(config["source"], params={
                **common, "REQUEST": "GetFeatureInfo", "LAYERS": "OI.MosaicElement",
                "QUERY_LAYERS": "OI.MosaicElement", "INFO_FORMAT": "application/json",
                "I": pixels // 2, "J": pixels // 2,
            }, timeout=60)
            result.raise_for_status()
            properties = result.json()["features"][0]["properties"]
            if (properties["Fecha"] != config["flightMonth"] or
                    float(properties["Resolucion"]) != config["pixelMetres"]):
                raise ValueError(f"{name}: check the replacement survey before changing the year gate")
            image = session.get(config["source"], params={
                **common, "REQUEST": "GetMap", "LAYERS": "OI.OrthoimageCoverage", "FORMAT": "image/jpeg",
            }, timeout=90)
            image.raise_for_status()
            Image.open(io.BytesIO(image.content)).verify()
            source.write_bytes(image.content)
            info.write_text(json.dumps(properties, indent=2))
        with Image.open(source) as tile:
            if tile.size != (pixels, pixels):
                raise ValueError(f"Unexpected tile size for {name}")
            dest = output / f"{name}.webp"
            tile.convert("RGB").save(dest, quality=86, method=6)
            print(name, dest.stat().st_size, "bytes", flush=True)
