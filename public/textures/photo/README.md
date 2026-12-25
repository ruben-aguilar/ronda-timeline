# Puente Nuevo photographic texture

`puente-nuevo-original.jpg` is the unmodified 2388 × 3528 original photograph:

- Title: Ronda - Puente Nuevo tall
- Photographer: Joe Mabel / Jmabel
- Date: late April or early May 1996
- Source: https://commons.wikimedia.org/wiki/File:Ronda_-_Puente_Nuevo_tall.jpg
- License: CC BY-SA 3.0, https://creativecommons.org/licenses/by-sa/3.0/
- Original file SHA-1: 0808e6a5de4e5b558408fbeaaf0f5fc6278670f8

The source pixels are not AI-generated or repainted. `src/puente-nuevo.ts`
corrects the UV mapping by architectural region in the shader. Piers, upper
openings and cornices use different mapping ranges to follow the real stone.
The stone courses on the parapet, returns and tunnel surfaces, and the fine
surface normals, use Poly Haven's CC0 `large_sandstone_blocks_01` material. The photograph is reused on the reverse facade; it is not a
separate photographic survey of that face. Source shadows and perspective
remain limitations of the single-photo reconstruction.

The adapted photographic texture is distributed under CC BY-SA 3.0, with
attribution and the changes identified here and in the site's credits.
`puente_nuevo.webp` is the older cropped derivative of this same source.


`../mobile/puente-nuevo.webp` is an uncropped, resized WebP derivative
of the same photograph, exported at 2048 pixels high by
`scripts/export_scenery.py materials`. The attribution is Joe Mabel / Jmabel.
It is distributed under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).

## El Tajo rock

The adapted colour and normal maps use the exposed rock beside the bridge in
[Tesla Delacroix, *Panorama of Ronda*, 2019](https://commons.wikimedia.org/wiki/File:Panorama_of_Ronda.jpg).
The source photograph and these four derivatives are distributed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

- `tajo-rock.webp` and `../mobile/tajo-rock.webp` are perspective-corrected crops
  with reduced cast shadows, adjusted colour and blended tile boundaries.
- `tajo-normal.webp` and `../mobile/tajo-normal.webp` approximate relief from
  luminance gradients. They do not contain surveyed surface normals.

Run `uv run scripts/export_scenery.py rock` to reproduce the four WebP images.
The script checks the original 8142 × 4832 photograph against its SHA-256.
Only the extracted material repeats on the gorge and foundations. The model
does not place individual cracks at their exact geographic coordinates.
