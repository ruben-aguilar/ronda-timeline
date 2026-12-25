import { datedTexture, SceneTextureLoader, optionalImages } from "./images";
import * as THREE from "three";
import { Dem } from "./data";
import { buildTerrainGrid } from "./terrain-grid";
import { LIMESTONE_GLSL } from "./cliffs";
import { createPlateauScrub } from "./trees";
import { MODERN_PHOTO_GLSL } from "./modern-photo";
import { constrainedDevice } from "./device";
import { createTerrainTexturePool } from "./terrain-textures";
import closeups from "./closeups.json";

// Texture keyframes by year. Before 1935 the terrain uses the "historic" texture: the 2024
// photo with the town replaced by countryside (scripts/make_landscape.py).
const PHOTO_KEYS: Array<[number, [number, number, number, number, number]]> = [
  // year, weights: [historic, 1956, 1980, 2004, 2024]
  [1935, [1, 0, 0, 0, 0]],
  [1956, [0, 1, 0, 0, 0]],
  [1977, [0, 0, 1, 0, 0]],
  [2004, [0, 0, 0, 1, 0]],
  [2020, [0, 0, 0, 0, 1]],
];
// The earliest landscape needs only the small rural colour reference. Fetch
// the photo before it begins to show through the thinning brush at 5200 BCE.
export const RURAL_PREFETCH = -9500;

export function photoWeights(year: number): [number, number, number, number, number] {
  if (year <= PHOTO_KEYS[0][0]) return PHOTO_KEYS[0][1];
  for (let i = 1; i < PHOTO_KEYS.length; i++) {
    const [y1, w1] = PHOTO_KEYS[i];
    if (year <= y1) {
      const [y0, w0] = PHOTO_KEYS[i - 1];
      const t = (year - y0) / (y1 - y0);
      return w0.map((v, k) => v + (w1[k] - v) * t) as [number, number, number, number, number];
    }
  }
  return PHOTO_KEYS[PHOTO_KEYS.length - 1][1];
}

export interface Terrain {
  mesh: THREE.Group;
  ready: Promise<void>;
  roofTextures: Record<string, THREE.IUniform>;
  grain: THREE.DataTexture;
  wild: THREE.IUniform<number>;
  update(camera: THREE.Camera, focus: THREE.Vector3): boolean;
  setYear(year: number): boolean;
  setDetail(level: number): void;
  textureStats(): ReturnType<ReturnType<typeof createTerrainTexturePool>["stats"]>;
}

// One small, mipmapped channel replaces dozens of trigonometric hashes per pixel.
function grainTexture() {
  const data = new Uint8Array(256 * 256);
  let seed = 1889;
  for (let i = 0; i < data.length; i++) {
    seed = Math.imul(seed, 1664525) + 1013904223;
    data[i] = seed >>> 24;
  }
  const texture = new THREE.DataTexture(data, 256, 256, THREE.RedFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createTerrain(dem: Dem, loader: SceneTextureLoader, initialYear: number, anisotropy: number, maxTextureSize: number, invalidate: () => void): Terrain {
  const compact = constrainedDevice || maxTextureSize < 4096;
  let imagesChanged = true;
  const refreshImages = () => { imagesChanged = true; invalidate(); };
  const images = createTerrainTexturePool(anisotropy, refreshImages, compact);
  const tex = (name: string) => {
    const t = loader.load(`textures/mobile/${name}`);
    t.anisotropy = Math.min(anisotropy, 8);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };
  const rock = (path: string, colour = false) => {
    // Do not hold the timeline behind high-frequency rock maps. Start
    // with the mean limestone colour and a flat normal on the same geometry.
    const texture = datedTexture(`textures/${path}`, -Infinity, colour ? [163, 146, 122] : [128, 128, 255]);
    // The two rock projections favour the face-on axis. At grazing angles
    // the fine normal map can use ordinary mip filtering on a phone.
    texture.anisotropy = Math.min(anisotropy, compact ? (colour ? 2 : 1) : 8);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    if (colour) texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  };
  // A direct link to a recent year only needs a small rural fallback for
  // fast seeks. The normal preview is requested when the timeline reaches it.
  const ruralStart = initialYear >= RURAL_PREFETCH && photoWeights(initialYear)[0] > 0;
  const uniforms = {
    uMapSize: { value: dem.size },
    tHist: { value: tex(ruralStart ? "historic.webp" : "rural-preview.webp") },
    t1956: { value: null as THREE.Texture | null },
    t1980: { value: null as THREE.Texture | null },
    t2004: { value: null as THREE.Texture | null },
    t2024: { value: null as THREE.Texture | null },
    t2024c: { value: null as THREE.Texture | null },
    tMask: { value: tex("terrain-mask.webp") },
    tGrain: { value: grainTexture() },
    tRockNormal: { value: rock(compact ? "mobile/tajo-normal.webp" : "photo/tajo-normal.webp") },
    tCliff: { value: rock(compact ? "mobile/tajo-rock.webp" : "photo/tajo-rock.webp", true) },
    // Only adjacent years can be blended. Keep every inactive photo off the GPU.
    tArchiveA: { value: null as THREE.Texture | null },
    uTintA: { value: new THREE.Vector3() },
    uTintB: { value: new THREE.Vector3() },
    uModern: { value: 0 },
    // A dated crossfade and a modern close-up never overlap. Sharing the
    // sampler leaves room on devices with 16 fragment texture units.
    tOverlay: { value: null as THREE.Texture | null },
    uInset: { value: new THREE.Vector3() },
    uHist: { value: 1 },
    uWild: { value: 0 },
    tNortheast: { value: null as THREE.Texture | null },
    uNortheast: { value: 0 },
    tStation: { value: null as THREE.Texture | null },
    uStation: { value: 0 },
    tWest: { value: null as THREE.Texture | null },
    uWest: { value: 0 },
    tSouth: { value: null as THREE.Texture | null },
    uSouth: { value: 0 },
    tTajo: { value: null as THREE.Texture | null },
    uTajo: { value: 0 },
  };
  const archives = [uniforms.tHist, uniforms.t1956, uniforms.t1980, uniforms.t2004];
  const basePhotos = [...archives, uniforms.t2024, uniforms.t2024c];
  const photoNames = ["historic.webp", "ortho_1956.webp", "ortho_1980.webp", "ortho_2004.webp",
    "ortho_2024.webp", "ortho_2024_center.webp"];
  const centreOverview = "mobile/detail/ortho_2024_center.webp";
  const requested = new Set<string>();
  const decoding = new Set<string>();
  if (ruralStart) {
    images.register(photoNames[0], uniforms.tHist);
    requested.add(photoNames[0]);
  }
  // Always have rural imagery for fast seeks, without showing the modern
  // town in an older period. Decode dated previews only as they are needed.
  function previews(weights: number[], source: SceneTextureLoader) {
    for (let i = 0; i < photoNames.length; i++) {
      const name = photoNames[i], uniform = basePhotos[i];
      if (!weights[Math.min(i, 4)] || requested.has(name)) continue;
      // The 4 km preview already covers the entire city. Fetch the extra
      // centre layer when that preview arrives, without blocking the first draw.
      if (source === loader && uniform === uniforms.t2024c) continue;
      requested.add(name);
      decoding.add(name);
      source.load(`textures/mobile/${name}`, texture => {
        decoding.delete(name);
        texture.anisotropy = Math.min(anisotropy, 8);
        uniform.value = texture;
        images.register(name, uniform);
        // Both variants restore this same preview on eviction. Only one
        // can be selected at a time, even while a request is in progress.
        if (!compact && uniform === uniforms.t2024c) images.register(centreOverview, uniform);
        if (source === loader && uniform === uniforms.t2024) previews(weights, optionalImages);
        refreshImages();
      }, undefined, () => {
        decoding.delete(name);
        console.warn(`Terrain preview unavailable: ${name}`);
      });
    }
  }
  if (initialYear >= RURAL_PREFETCH) previews(photoWeights(initialYear), loader);
  const tints = [new THREE.Vector3(1, 1, 1), new THREE.Vector3(1.07, 0.98, 0.83),
    new THREE.Vector3(1.04, 1, 0.92), new THREE.Vector3(1, 1, 1)];
  let left = -1, right = -1;
  const photo = () => ({ value: null as THREE.Texture | null });
  const inset = (name: string, x: number, n: number, size: number) => {
    const uniform = photo();
    images.register(name, uniform);
    return { name, x, n, size, uniform };
  };
  const nearTiles = Object.entries(closeups.centres).map(([name, [x, n]]) =>
    inset(`near/${name}.webp`, x, n, closeups.pixels * closeups.pixelMetres));
  const surveyYear = Number(closeups.flightMonth.slice(0, 4));
  const mobileTiles = compact ? [
    inset("inset_tajo.webp", -50, -50, 600),
    inset("inset_station.webp", 600, 1100, 600),
    inset("inset_northeast.webp", 1700, 1700, 600),
  ] : [];
  type Inset = typeof nearTiles[number];
  let selected: Inset | undefined;
  let overview = true;
  function closeView(focus: THREE.Vector3, distance: number) {
    // A small dead band prevents repeated downloads at seams and zoom limits.
    const contains = (tile: Inset, pad: number) =>
      Math.max(Math.abs(focus.x - tile.x), Math.abs(-focus.z - tile.n)) < tile.size / 2 - pad;
    if (currentYear < 2022 || distance > (selected ? 900 : 820)) return undefined;
    if (currentYear >= surveyYear) {
      if (selected && nearTiles.includes(selected) && contains(selected, 6)) return selected;
      const tile = nearTiles.find(area => contains(area, 21));
      if (tile) return tile;
    }
    return mobileTiles.find(area => contains(area, 10));
  }
  const roofTextures = {
    tCliff: uniforms.tCliff, tGrain: uniforms.tGrain, tOverlay: uniforms.tOverlay, uInset: uniforms.uInset,
    uModernReady: { value: 0 }, tModernBase: photo(), tModernCenter: photo(),
    tModernWest: photo(), tModernSouth: photo(), tModernStation: photo(), tModernNortheast: photo(), tModernTajo: photo(),
    uRoofWest: uniforms.uWest, uRoofSouth: uniforms.uSouth, uRoofStation: uniforms.uStation,
    uRoofNortheast: uniforms.uNortheast, uRoofTajo: uniforms.uTajo,
  };
  const details = [
    { name: "west", west: -850, south: 500, distance: 650, texture: uniforms.tWest, active: roofTextures.tModernWest, weight: uniforms.uWest, requested: false, ready: false },
    { name: "south", west: -650, south: -1750, distance: 650, texture: uniforms.tSouth, active: roofTextures.tModernSouth, weight: uniforms.uSouth, requested: false, ready: false },
    { name: "northeast", west: 800, south: 800, distance: 1300, texture: uniforms.tNortheast, active: roofTextures.tModernNortheast, weight: uniforms.uNortheast, requested: false, ready: false },
    { name: "station", west: 0, south: 500, distance: 900, texture: uniforms.tStation, active: roofTextures.tModernStation, weight: uniforms.uStation, requested: false, ready: false },
    { name: "tajo", west: -650, south: -650, distance: 650, texture: uniforms.tTajo, active: roofTextures.tModernTajo, weight: uniforms.uTajo, requested: false, ready: false },
  ];
  let detailYear = 0;
  let currentYear = initialYear;
  let weights = photoWeights(currentYear);

  const mat = constrainedDevice ? new THREE.MeshLambertMaterial() : new THREE.MeshStandardMaterial({ roughness: 0.93 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, roofTextures);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uMapSize;\nvarying vec2 vTUv;\nvarying float vUp;\nvarying vec3 vWPos;\nvarying vec3 vTN;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvUp = normal.y;\nvWPos = (modelMatrix * vec4(position, 1.0)).xyz;\nvTUv = vec2(vWPos.x, -vWPos.z) / uMapSize + 0.5;\nvTN = normal;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec2 vTUv;
varying float vUp;
varying vec3 vWPos;
uniform sampler2D tArchiveA, tMask, tRockNormal;
varying vec3 vTN;
vec3 gRelief;
uniform vec3 uTintA, uTintB;
uniform float uModern, uHist, uWild;
float gSteep;
${LIMESTONE_GLSL}
${MODERN_PHOTO_GLSL}`,
      )
      .replace(
        "#include <map_fragment>",
        /* glsl */ `
vec2 uv = vTUv;
vec2 du = dFdx(uv), dv = dFdy(uv);
float dist = length(vViewPosition);
// Steepness from the triangle itself (derivatives), so cliff tops do not inherit the flat
// plateau's averaged vertex normals.
vec3 faceN = normalize(cross(dFdx(vWPos), dFdy(vWPos)));
gSteep = 1.0 - smoothstep(0.48, 0.84, mix(vUp, min(vUp, abs(faceN.y)), 0.45));
vec3 site = texture2D(tMask, uv).rgb; // Town mask, terrain occlusion, river proximity.
float detail = 1.0 - smoothstep(180.0, 1050.0, dist);
gRelief = vec3(0.0);

vec3 col = vec3(0.0);
// Fully exposed stone replaces all aerial imagery. Avoid sampling the
// ground texture and its overlays behind vertical faces.
if (uModern > 0.0 && gSteep < 1.0) {
  col = (uModernReady > 0.5 ? modernPhoto(uv, du, dv) : sRGBTransferEOTF(textureGrad(tArchiveA, uv, du, dv)).rgb) * uModern;
}
if (uTintA.x > 0.0 && gSteep < 1.0) {
  vec3 older = sRGBTransferEOTF(textureGrad(tArchiveA, uv, du, dv)).rgb;
  if (uHist > 0.0) {
    float mask = site.r;
    if (mask > 0.005 && uWild < 1.0) {
      float fields = tFbm(vWPos.xz * 0.06);
      older *= mix(1.0, 0.86 + 0.28 * tNoise(vWPos.xz * 0.9) * fields, mask);
    }
    if (uWild > 0.0) {
      // Keep the relief, but break up the straight rows of today's orchards
      // and roads. The exposed plateau is drier than the sheltered slopes.
      vec2 p = vWPos.xz;
      float cover = 0.68 * tNoise(p * 0.013) + 0.32 * tNoise(p * 0.041);
      float soil = tFbm(p * 0.054 + 0.021 * vWPos.y);
      float tufts = tFbm(p * 0.31 + soil);
      float wet = 0.19 * site.g + 0.14 * clamp(vTN.z * -2.0, -1.0, 1.0);
      float brush = smoothstep(0.32, 0.78, cover + (tufts - 0.5) * 0.67 + (soil - 0.5) * 0.49 + wet);
      vec3 wild = mix(vec3(0.46, 0.346, 0.201), vec3(0.123, 0.152, 0.055), brush);
      wild *= (0.44 + 1.18 * tufts) * (0.76 + 0.46 * soil);
      float local = 1.0 - 0.48 * smoothstep(1440.0, 1990.0, max(abs(p.x), abs(p.y)));
      older = mix(older, wild, uWild * local);
    }
  }
  col += older * uTintA;
}
if (uTintB.x > 0.0 && gSteep < 1.0) col += sRGBTransferEOTF(textureGrad(tOverlay, uv, du, dv)).rgb * uTintB;

// Aerial images already contain the shadows of houses and trees. Recover
// some diffuse colour in those areas before applying the scene's sunlight.
float shade = 1.0 - smoothstep(0.0, 0.185, dot(col, vec3(0.299, 0.587, 0.114)));
col += vec3(0.066, 0.057, 0.046) * shade * shade * uModern;

// Riverbanks retain more moisture and vegetation than the exposed plateau.
float bank = smoothstep(0.08, 0.95, site.b);
if (bank > 0.0 && gSteep < 1.0) {
  float plant = tFbm(vWPos.xz * 0.32);
  col = mix(col, mix(vec3(0.105, 0.078, 0.048), vec3(0.105, 0.144, 0.055), plant),
    bank * (0.45 + 0.38 * plant));
}
if (gSteep > 0.0) {
  // Weathering follows near-horizontal bedding with occasional vertical fissures.
  // Distort both projections with the same field, including their normal maps.
  vec2 slope = abs(normalize(vTN).xz);
  vec2 weights = slope * slope;
  weights /= max(weights.x + weights.y, 0.001);
  vec2 px, pz;
  vec3 stone = limestone(vWPos, weights, vUp, bank, px, pz);
  if (detail > 0.0) {
    vec2 nx = texture2D(tRockNormal, px).rg * 2.0 - 1.0;
    vec2 nz = texture2D(tRockNormal, pz).rg * 2.0 - 1.0;
    vec3 relief = vec3(nz.x * weights.y, dot(vec2(nx.y, nz.y), weights), nx.x * weights.x);
    gRelief = detail * gSteep * (0.85 * relief + 0.42 * (faceN - normalize(vTN)));
  }
  col = mix(col, stone, gSteep);
}
if (detail > 0.0) {
  vec2 grit = vec2(tNoise(vWPos.xz * 1.8 + vWPos.y), tNoise(vWPos.zx * 2.9 - vWPos.y)) - 0.5;
  col *= 1.0 + grit.x * 0.19 * detail;
  gRelief.xz += grit * detail * 0.11 * (1.0 - gSteep);
}
float lumC = dot(col, vec3(0.299, 0.587, 0.114));
diffuseColor.rgb *= max(vec3(0.0), mix(vec3(lumC), col, 1.06)) * (1.0 - 0.68 * site.g);
`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        /* glsl */ `#include <normal_fragment_maps>
normal = normalize(normal + mat3(viewMatrix) * gRelief);`,
      );
  };

  // Tiles retain the original 5 m DEM near the camera. Skirts cover LOD seams.
  const mesh = new THREE.Group();
  mesh.name = "Terrain tiles";
  let scrub: THREE.InstancedMesh | undefined;
  const tiles: THREE.LOD[] = [];
  const ready = buildTerrainGrid(dem, mat, mesh, tiles);

  const lastCamera = new THREE.Vector3(Infinity, 0, 0);
  const lastFocus = new THREE.Vector3();
  const bind = (target: THREE.IUniform<THREE.Texture | null>, image: THREE.Texture | null) => {
    if (target.value && !image && target.value.image) target.value.dispose();
    target.value = image;
  };
  return {
    mesh, ready,
    // Reuse the terrain's images: no duplicate downloads or GPU textures for roofs.
    roofTextures,
    grain: uniforms.tGrain.value,
    wild: uniforms.uWild,
    setDetail(level) { images.setEnabled(level > 0); },
    textureStats() {
      const stats = images.stats();
      // The first visit to an era must decode a preview before its large
      // image can enter the queue. Include that work in the loading status.
      stats.loading ??= decoding.values().next().value ?? null;
      return stats;
    },
    update(camera, focus) {
      // Time can change on every frame while the camera stays still.
      // Refresh bindings only on an era boundary, image decode or camera move.
      const moved = !lastCamera.equals(camera.position);
      if (!imagesChanged && !moved && lastFocus.equals(focus)) return false;
      lastCamera.copy(camera.position);
      lastFocus.copy(focus);
      imagesChanged = false;
      if (currentYear >= RURAL_PREFETCH) previews(weights, optionalImages);
      for (const detail of details) {
        const dx = Math.max(detail.west - camera.position.x, 0, camera.position.x - detail.west - 1200);
        const dn = Math.max(detail.south + camera.position.z, 0, -camera.position.z - detail.south - 1200);
        if (detail.requested || detailYear <= 0 || ((detail.name === "west" || detail.name === "south") && currentYear < 2022) || Math.hypot(dx, dn) >= detail.distance) continue;
        detail.requested = true;
        // Independent manager: this optional image does not block initial loading.
        const name = `ortho_${detail.name}.webp`;
        decoding.add(name);
        optionalImages.load(`textures/mobile/${name}`, (texture) => {
          decoding.delete(name);
          texture.anisotropy = Math.min(anisotropy, 8);
          detail.texture.value = texture;
          images.register(name, detail.texture);
          detail.ready = true;
          detail.weight.value = detail.name === "west" || detail.name === "south" ? (currentYear >= 2022 ? 1 : 0) : detailYear;
          refreshImages();
        }, undefined, () => decoding.delete(name));
      }
      const names = currentYear < RURAL_PREFETCH ? [] : photoNames.filter((_, i) => weights[Math.min(i, 4)] > 0);
      let insetPhoto: THREE.Texture | null = null;
      uniforms.uInset.value.z = 0;
      if (weights[4] > 0) {
        const distance = camera.position.distanceTo(focus);
        // Rank the areas being decoded as well. An adjoining district may
        // finish first, but must not take a large slot ahead of the subject.
        const nearby = details.filter(detail => detailYear > 0
          && (currentYear >= 2022 || (detail.name !== "west" && detail.name !== "south"))
          && (detail.ready || decoding.has(`ortho_${detail.name}.webp`)))
          .sort((a, b) => Math.hypot(focus.x - a.west - 600, -focus.z - a.south - 600)
            - Math.hypot(focus.x - b.west - 600, -focus.z - b.south - 600));
        const region = nearby[0];
        selected = closeView(focus, distance);
        // Inside the 2 km image the 4 km layer only contributes distant
        // fields. Use its preview and spend the bandwidth on the subject.
        // Near an outer district keep the wide layer instead of the centre.
        if (weights[4] === 1 && distance < 1450) {
          const central = Math.max(Math.abs(focus.x), Math.abs(focus.z)) <= 1100;
          if (central || selected) names.splice(central ? 0 : 1, 1);
          // A 1.2 km district photo already covers the subject. On the
          // distant rim the 2 km preview suffices on a phone. Use the
          // intermediate image there on desktop and reserve 4K for zoom.
          overview = distance > (overview ? 790 : 880);
          if (overview && central && region &&
            Math.max(Math.abs(focus.x - region.west - 600), Math.abs(-focus.z - region.south - 600)) < 300) {
            if (compact) names.length = 0;
            else names[0] = centreOverview;
          }
          if (region?.ready) names.unshift(`ortho_${region.name}.webp`);
        }
        if (selected) {
          // Both roofs and ground share the same feathered overlay.
          names.unshift(selected.name);
          const { x, n, size, uniform } = selected;
          if (uniform.value) {
            insetPhoto = uniform.value;
            uniforms.uInset.value.set((x - size / 2) / dem.size + 0.5, (n - size / 2) / dem.size + 0.5, size / dem.size);
          }
        }
      } else selected = undefined;
      images.select(names);
      const present = weights[4] > 0 && !!uniforms.t2024.value;
      roofTextures.uModernReady.value = present ? (uniforms.t2024c.value ? 2 : 1) : 0;
      bind(roofTextures.tModernBase, present ? uniforms.t2024.value : null);
      bind(roofTextures.tModernCenter, present ? uniforms.t2024c.value : null);
      for (const { active, texture, weight } of details) bind(active, weight.value > 0 ? texture.value : null);
      // A preview can migrate from one slot to the other. Release its GPU
      // storage only after both bindings for this frame have been chosen.
      const a = left >= 0 || !present ? (archives[left]?.value ?? uniforms.tHist.value) : null;
      const b = right >= 0 ? (archives[right]?.value ?? uniforms.tHist.value) : insetPhoto;
      const oldA = uniforms.tArchiveA.value, oldB = uniforms.tOverlay.value;
      if (oldA?.image && oldA !== a && oldA !== b) oldA.dispose();
      if (oldB?.image && oldB !== a && oldB !== b && oldB !== oldA) oldB.dispose();
      uniforms.tArchiveA.value = a;
      uniforms.tOverlay.value = b;
      if (!moved) return false;
      let changed = false;
      for (const tile of tiles) {
        const before = tile.getCurrentLevel();
        tile.update(camera);
        // Coarse outer LOD switches are well outside the close-up shadow map.
        changed ||= before !== tile.getCurrentLevel() && tile.position.distanceTo(focus) < 800 + camera.position.distanceTo(focus);
      }
      return changed;
    },
    setYear(year: number) {
      const next = photoWeights(year);
      imagesChanged ||= next.some((w, i) => (w > 0) !== (weights[i] > 0))
        || (year >= RURAL_PREFETCH) !== (currentYear >= RURAL_PREFETCH)
        || (year > 2020) !== (currentYear > 2020) || (year >= 2022) !== (currentYear >= 2022)
        || (year >= surveyYear) !== (currentYear >= surveyYear);
      currentYear = year;
      weights = next;
      uniforms.uHist.value = weights[0];
      uniforms.uModern.value = weights[4];
      left = archives.findIndex((_, i) => weights[i] > 0);
      right = archives.findIndex((_, i) => i > left && weights[i] > 0);
      uniforms.uTintA.value.copy(tints[left] ?? tints[0]).multiplyScalar(weights[left] ?? 0);
      uniforms.uTintB.value.copy(tints[right] ?? tints[0]).multiplyScalar(weights[right] ?? 0);
      const wild = 1 - THREE.MathUtils.smoothstep(year, -5200, -800);
      uniforms.uWild.value = wild;
      detailYear = THREE.MathUtils.smoothstep(year, 2020, 2022);
      for (const detail of details) detail.weight.value = detail.ready ? (detail.name === "west" || detail.name === "south" ? (year >= 2022 ? 1 : 0) : detailYear) : 0;
      if (wild && !scrub) {
        scrub = createPlateauScrub(dem, uniforms.tGrain.value);
        mesh.add(scrub);
        scrub.count = 0;
      }
      if (!scrub) return false;
      const before = scrub.count;
      scrub.count = Math.round(scrub.instanceMatrix.count * wild);
      scrub.visible = scrub.count > 0;
      return scrub.count !== before;
    },
  };
}
