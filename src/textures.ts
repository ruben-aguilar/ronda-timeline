import { cloneTexture, datedTexture } from "./images";
import * as THREE from "three";
import { constrainedDevice } from "./device";

// Photographic PBR textures from Poly Haven (CC0), exported by scripts/export_pbr.py:
// colour (diff), OpenGL normal map (nor) and ambient occlusion / roughness / metalness (arm).
// Geometry UVs are in metres; each set says how many metres one tile covers.

export type PbrKey =
  | "sandstone" | "blocks" | "rubble" | "tapial" | "plaster" | "roof" | "arena" | "cobble" | "gravel"
  | "ashlar" | "brick" | "wood" | "paving" | "masonry";

const METRES: Record<PbrKey, number> = {
  sandstone: 4,
  blocks: 4,
  rubble: 3,
  tapial: 3.5,
  plaster: 4,
  roof: 3,
  arena: 6,
  cobble: 3,
  gravel: 3,
  ashlar: 3.5,
  brick: 2.5,
  wood: 2,
  paving: 4,
  masonry: 3,
};

// Average linear colour of each texture (measured), used to aim a material at a target albedo.
const MEAN: Record<PbrKey, [number, number, number]> = {
  sandstone: [0.251, 0.141, 0.05],
  blocks: [0.103, 0.096, 0.077],
  rubble: [0.377, 0.245, 0.137],
  tapial: [0.328, 0.251, 0.169],
  plaster: [0.433, 0.395, 0.334],
  roof: [0.296, 0.193, 0.096],
  arena: [0.252, 0.176, 0.115],
  cobble: [0.281, 0.231, 0.15],
  gravel: [0.382, 0.256, 0.146],
  ashlar: [0.3, 0.246, 0.148],
  brick: [0.228, 0.133, 0.088],
  wood: [0.189, 0.153, 0.121],
  paving: [0.184, 0.188, 0.175],
  masonry: [0.266, 0.232, 0.162],
};

export interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  arm: THREE.Texture;
  metres: number;
}

const cache = new Map<PbrKey, PbrSet>();

let bark: THREE.MeshStandardMaterial | undefined;

/** One tile of plane tree bark, shared by all the planted rows. */
export function treeBark() {
  if (bark) return bark;
  const map = datedTexture("textures/bark-diff.webp", 1780, [94, 80, 69]);
  const normalMap = datedTexture("textures/bark-nor_gl.webp", 1780, [128, 128, 255]);
  for (const texture of [map, normalMap]) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.setScalar(1 / 1.5);
    texture.anisotropy = 4;
  }
  map.colorSpace = THREE.SRGBColorSpace;
  bark = new THREE.MeshStandardMaterial({ map, normalMap, color: new THREE.Color(1.45, 1.52, 1.42) });
  return bark;
}

export function pbr(key: PbrKey): PbrSet {
  let s = cache.get(key);
  if (!s) {
    const load = (part: string, srgb: boolean) => {
      const folder = constrainedDevice ? "mobile/pbr" : "pbr";
      const path = `textures/${folder}/${key}_${part}.webp`;
      // Prefetch house materials near the end of prehistory. More complex
      // monument materials can wait until the timeline approaches the town.
      const from = key === "plaster" || key === "masonry" || key === "roof" ? -5000 : 400;
      const rgb = part === "nor" ? [128, 128, 255] : part === "arm" ? [255, 235, 0]
        : new THREE.Color(...MEAN[key]).convertLinearToSRGB().toArray().map(c => c * 255);
      const t = datedTexture(path, from, rgb);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = constrainedDevice ? (srgb ? 4 : 2) : 8;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    // Shader-only surfaces need colour, not all three maps.
    let map: THREE.Texture | undefined, normal: THREE.Texture | undefined, arm: THREE.Texture | undefined;
    s = {
      get map() { return map ??= load("diff", true); },
      get normalMap() { return normal ??= load("nor", false); },
      get arm() { return arm ??= load("arm", false); },
      metres: METRES[key],
    };
    cache.set(key, s);
  }
  return s;
}

/** A standard material with a PBR set; geometry UVs must be in metres. */
export function texturedMaterial(
  key: PbrKey,
  opts: {
    /** Target average linear colour; the texture keeps its detail but is tinted to this. */
    albedo?: [number, number, number];
    color?: THREE.ColorRepresentation;
    normalScale?: number;
    scale?: number;
    roughness?: number;
  } = {},
): THREE.MeshStandardMaterial {
  const s = pbr(key);
  const rep = 1 / (s.metres * (opts.scale ?? 1));
  const tex = (t: THREE.Texture) => {
    const c = cloneTexture(t);
    c.repeat.set(rep, rep);
    c.needsUpdate = true;
    return c;
  };
  const arm = tex(s.arm);
  return new THREE.MeshStandardMaterial({
    map: tex(s.map),
    normalMap: tex(s.normalMap),
    normalScale: new THREE.Vector2(opts.normalScale ?? 1, opts.normalScale ?? 1),
    roughnessMap: arm,
    aoMap: arm,
    aoMapIntensity: 0.8,
    roughness: opts.roughness ?? 1,
    color: opts.albedo ? new THREE.Color(...opts.albedo.map((v, i) => v / MEAN[key][i])) : (opts.color ?? 0xffffff),
  });
}

/** Rewrite UVs as metres, projected on the plane that best faces each vertex normal. */
export function metricUV(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i));
    const ay = Math.abs(n.getY(i));
    const az = Math.abs(n.getZ(i));
    if (ay > 0.6 && ay >= ax && ay >= az) {
      uv[i * 2] = p.getX(i);
      uv[i * 2 + 1] = p.getZ(i);
    } else if (ax > az) {
      uv[i * 2] = p.getZ(i);
      uv[i * 2 + 1] = p.getY(i);
    } else {
      uv[i * 2] = p.getX(i);
      uv[i * 2 + 1] = p.getY(i);
    }
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}
