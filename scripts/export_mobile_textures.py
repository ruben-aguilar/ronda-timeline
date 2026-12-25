# /// script
# dependencies = ["pillow"]
# ///
"""Export 1024 px previews and 2048 px detail images for the bounded mobile pool.

Run with: uv run scripts/export_mobile_textures.py
Repeat after regenerating the terrain orthophotos or urban mask.
"""
from pathlib import Path

from PIL import Image

textures = Path(__file__).resolve().parent.parent / "public/textures"
output = textures / "mobile"
output.mkdir(exist_ok=True)
detail = output / "detail"
detail.mkdir(exist_ok=True)
with Image.open(textures / "historic.webp") as rural:
    rural.resize((192, 192), Image.Resampling.LANCZOS).save(output / "rural-preview.webp", quality=76, method=6)
for source in sorted([textures / "historic.webp", textures / "urban_mask.png", *textures.glob("ortho_*.webp")]):
    with Image.open(source) as image:
        image.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
        options = {"quality": 85, "method": 6} if source.suffix == ".webp" else {}
        image.save(output / source.name, **options)
        print(f"{source.name}: {image.width} × {image.height}")
    if source.suffix == ".webp":
        with Image.open(source) as image:
            image.thumbnail((2048, 2048), Image.Resampling.LANCZOS)
            # The full-city layers cover 2–4 km and sit below native close-ups.
            # Keep the 15 cm insets independent of the district compression.
            wide = source.stem in ("historic", "ortho_2024", "ortho_2024_center")
            district = source.stem in ("ortho_tajo", "ortho_station", "ortho_south", "ortho_west", "ortho_northeast")
            image.save(detail / source.name, quality=86 if wide else 88 if district else 93, method=6)

# Native 600 m crops. Each replaces the 4 km overview in the three-slot budget
# only on close views. Origins in src/terrain.ts use the same PNOA grid.
for area, left, top in [("tajo", 1024, 1024), ("station", 1024, 1024), ("northeast", 2048, 0)]:
    with Image.open(textures / f"ortho_{area}.webp") as image:
        if image.size != (4096, 4096):
            raise ValueError(f"Expected a 4096 px source for {area}")
        image.crop((left, top, left + 2048, top + 2048)).save(
            detail / f"inset_{area}.webp", quality=92, method=6)
