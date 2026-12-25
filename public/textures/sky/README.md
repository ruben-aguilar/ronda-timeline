# Photographic sky

The runtime images use [Kloofendal 48d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky)
by Greg Zaal, with sky edits by Jarod Guest. Poly Haven distributes this panorama
under [CC0](https://creativecommons.org/publicdomain/zero/1.0/).

Run `uv run scripts/export_scenery.py sky` from the project root. The exporter reads the
[8192 × 4096 Radiance panorama](https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/8k/kloofendal_48d_partly_cloudy_puresky_8k.hdr)
(MD5 `28091ec4839b564f57f780c316d6e9fd`). The WebP files store the upper hemisphere.
The shader decodes the radiance curve, aligns the sun to the scene light and warms the
afternoon sky. This is an illustrative background. It does not record Ronda's weather.

| Image | Dimensions | Typical use |
| --- | ---: | --- |
| `clouds-8192.webp` | 8192 × 2048 | Desktop with support for 8192 px textures |
| `clouds-4096.webp` | 4096 × 1024 | Touch devices and desktops limited to 4096 px textures |
| `clouds-2048.webp` | 2048 × 512 | Devices reporting up to 2 GB or a graphics limit below 4096 px |

The unchanged [2K HDR](https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/kloofendal_48d_partly_cloudy_puresky_2k.hdr)
(MD5 `2eba3a4d7eeb23cbfbeca364c97e7980`) remains available for reference. The site
loads only one WebP panorama.
