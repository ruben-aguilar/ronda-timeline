# /// script
# dependencies = ["requests", "pyproj"]
# ///
"""Alameda del Tajo and the cliff walks. © OpenStreetMap contributors, ODbL."""
import json
from pathlib import Path
from xml.etree import ElementTree

import requests
from pyproj import Transformer

ROOT = Path(__file__).resolve().parent.parent
b = json.loads((ROOT / "public/data/dem.json").read_text())
t = Transformer.from_crs("EPSG:4326", "EPSG:25830", always_xy=True)
source = ROOT / "raw/park.osm"
if not source.exists():
    source.parent.mkdir(exist_ok=True)
    response = requests.get(
        "https://api.openstreetmap.org/api/0.6/map?bbox=-5.171,36.741,-5.1653,36.746",
        headers={"User-Agent": "ronda-timeline/0.1 (local 3D map)"}, timeout=60)
    response.raise_for_status()
    source.write_bytes(response.content)


def local(lon: float, lat: float) -> list[float]:
    x, y = t.transform(lon, lat)
    return [round(x - b["cx"], 1), round(y - b["cy"], 1)]


root = ElementTree.parse(source)
nodes = {p.attrib["id"]: local(float(p.attrib["lon"]), float(p.attrib["lat"])) for p in root.findall("node")}


def way(number: int):
    return [nodes[p.attrib["ref"]] for p in root.findall(f"way[@id='{number}']/nd")]


# Keep the five parallel parts of the footways in order, from the cliff
# towards town. Some ways also include turns and perpendicular links.
north, middle, south = way(180138348), way(26698961), way(193997631)
avenues = [north[3:], south[8:11], middle[1:3], south[:2], south[5:3:-1]]
if any(not 90 < path[-1][0] - path[0][0] < 110 for path in avenues):
    raise ValueError("The OSM paths have changed. Check the park junctions.")
park = way(199092249)[:-1]
first = park.index(min(park))
park = park[first:] + park[:first+1]
out = {
    "park": park,
    "ingleses": way(142900051),
    "blasInfante": way(306795432),
    "aldehuela": local(-5.165274, 36.740548),
    "avenues": avenues,
}
(ROOT / "public/data/alameda.json").write_text(json.dumps(out))
print({k: len(v) for k, v in out.items()})
