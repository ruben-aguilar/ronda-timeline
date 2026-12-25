# Puente Nuevo and El Tajo

![Model of the bridge in 1793](puente-1793.webp)

## Bridge and crossings

[Ronda tourism](https://info.turismoderonda.es/patrimonio-cultural/puente-nuevo-sobre-el-tajo/)
gives the height of Puente Nuevo as 98 m. The [bridge model](../src/puente-nuevo.ts)
uses this height and the road axis of OpenStreetMap way 26698947. The four
openings, two projecting piers, stone arch rings, chamber window, parapets
and paving are based on photographs. Dimensions and ornament positions are
approximate. Two meshes carry the stonework and the road surface.

The two facades use the same photograph by Joe Mabel. Different parts of
the photograph fit the piers and arches. Some light and shadows from the
photograph remain visible. The arch interiors, side faces and parapet use
stone blocks from Poly Haven. The desktop version uses the original
2388 × 3528 image. The mobile version uses the same frame at 2048 pixels
high. See the [image credits and changes](../public/textures/photo/README.md).

The [crossing definitions](../src/bridge-site.ts) also set the walking
surface. The earlier span opens in the model in 1740 and disappears in 1741.
Construction of Puente Nuevo runs from 1759 to 1793. Its road becomes
available in 1793. Puente Viejo and Puente Árabe have separate arches and
approaches. The earlier span and the dates of the earliest crossing are
illustrative.

## Gorge and water

The terrain starts with IGN MDT05. The [gorge exporter](../scripts/export_gorge.py)
uses elevation bands from the IGN MDT02 service, aerial images and mapped
features to adjust a local 2.5 m grid. It corrects the cliff edges, riverbed,
bridge openings and terraces. The grid spacing is finer than the underlying
survey. The model estimates the shape of the riverbed and the steep slopes.

The [Guadalevín](../src/tajo.ts) follows the mapped channel. The water
surface stays level or drops as it moves downstream. A short curved section
forms the fall below the bridge. Its height, width and flow speed are visual
estimates. The shader uses the existing sky and a noise texture for glints,
ripples and foam. Water moves while the scene draws frames. It does not
keep a paused view active. The modern path appears from 2022.

The [geometry checks](../tools/check-modern-geometry.mjs) measure the
clearance at the centre of the bridge, the drop to the pool, the entire
river profile, vegetation in the channel and the connection of the lower
bridge decks to their approaches.

## Rebuild the data

Run these commands from the project root with the source data described
in the [project notes](../README.md#datos-y-reproducción).

- `uv run scripts/fetch_tajo.py` exports the mapped river and Camino del Albacar.
- `uv run scripts/export_gorge.py` generates the local corrections. Then run
  `uv run scripts/export_scenery.py terrain` to update the surface masks.
- `uv run scripts/fetch_northeast.py tajo` fetches the 1.2 km PNOA mosaic.
  The [metadata](../public/data/tajo-imagery.json) gives July 2022 and
  25 cm source resolution. A 4096 px image samples it at 29.3 cm per pixel.
- `uv run scripts/export_mobile_textures.py` prepares mobile previews,
  including a 600 m crop for the gorge.
- `uv run scripts/export_closeups.py` prepares the [May 2025 areas](../src/closeups.json).
  The 307.2 m square at Puente Nuevo has 15 cm pixels on mobile and desktop.

Terrain and aerial imagery © Instituto Geográfico Nacional, CC BY 4.0.
Street and river data © OpenStreetMap contributors, ODbL.
See [sources and licences](../README.md#fuentes-y-licencias) and
[performance tests](performance/README.md).
