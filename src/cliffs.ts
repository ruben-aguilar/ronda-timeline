import * as THREE from "three";
import { Dem, surfaceHeight, Y_OFFSET } from "./data";
import { bridgeHeight } from "./bridge-site";
import { createCanopy } from "./trees";

/** Add eroded ledges between the 5 m survey samples on the steep faces of El Tajo.
 * This is visual relief. The survey heights, river, paths and plateau stay fixed.
 */
export function refineCliffs(dem: Dem, pos: number[], normals: number[], faces: Uint16Array, origin: THREE.Vector3) {
  const splits = new Map<number, number>();
  const result: number[] = [];
  const changed = (a: number, b: number) => {
    const x = (pos[a * 3] + pos[b * 3]) / 2 + origin.x;
    const z = (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2 + origin.z;
    const y = (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2 + origin.y;
    return Math.abs(surfaceHeight(dem, x, -z) - Y_OFFSET - y) > 0.025;
  };
  const lengthSq = (a: number, b: number) => {
    if (Math.min(normals[a * 3 + 1], normals[b * 3 + 1]) > 0.69) return 0;
    const dx = pos[a * 3] - pos[b * 3], dy = pos[a * 3 + 1] - pos[b * 3 + 1];
    const dz = pos[a * 3 + 2] - pos[b * 3 + 2];
    return dx * dx + dy * dy + dz * dz;
  };
  function midpoint(a: number, b: number) {
    const key = Math.min(a, b) * 0x100000 + Math.max(a, b);
    let m = splits.get(key);
    if (m === undefined) {
      m = pos.length / 3;
      splits.set(key, m);
      for (let j = 0; j < 3; j++) {
        pos.push((pos[a * 3 + j] + pos[b * 3 + j]) / 2);
        normals.push((normals[a * 3 + j] + normals[b * 3 + j]) / 2);
      }
    }
    return m;
  }
  // Bisect the longest eligible edge. Both incident triangles use the same
  // midpoint, even when they reach it through different subdivision paths.
  function triangle(a: number, b: number, c: number) {
    const ab = lengthSq(a, b), bc = lengthSq(b, c), ca = lengthSq(c, a);
    if (Math.max(ab, bc, ca) <= 12.25) {
      result.push(a, b, c);
      return;
    }
    if (bc > ab && bc >= ca) [a, b, c] = [b, c, a];
    else if (ca > ab && ca > bc) [a, b, c] = [c, a, b];
    const m = midpoint(a, b);
    triangle(a, m, c);
    triangle(m, b, c);
  }
  const baseCount = pos.length / 3;
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i], b = faces[i + 1], c = faces[i + 2];
    // First follow the NE–SW diagonals used by surfaceHeight and mapped
    // paving. Longest-edge splits alone can cut across the corrected grid.
    if (dem.gorge && (changed(a, b) || changed(b, c) || changed(c, a))) {
      const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
      triangle(a, ab, ca);
      triangle(b, bc, ab);
      triangle(c, ca, bc);
      triangle(ab, bc, ca);
    } else triangle(a, b, c);
  }
  // Apply relief only after all topology decisions. Fade to zero at tile seams
  // where a coarser neighbour could still be using the unsplit edge.
  for (let i = baseCount * 3; i < pos.length; i += 3) {
    const edge = 250 - Math.max(Math.abs(pos[i]), Math.abs(pos[i + 2]));
    const x = pos[i] + origin.x, z = pos[i + 2] + origin.z;
    if (dem.gorge) {
      pos[i + 1] = surfaceHeight(dem, x, -z) - Y_OFFSET - origin.y;
    }
    const steep = 1 - THREE.MathUtils.smoothstep(normals[i + 1], 0.32, 0.69);
    const y = pos[i + 1] + origin.y;
    const layer = Math.sin(y * 0.84 + Math.sin((x + z) * 0.09) * 1.6);
    const ledge = layer * 0.58 + Math.sin(x * 0.51 + z * 0.37 + y * 0.19) * 0.32;
    const offset = ledge * steep * THREE.MathUtils.smoothstep(edge, 0, 5);
    pos[i] += normals[i] * offset;
    pos[i + 2] += normals[i + 2] * offset;
  }
  return result;
}

/** Root each clump on the final triangle, including its lateral displacement.
 * The shrubs disappear along with this tile's highest level of detail. */
export function cliffScrub(positions: number[], indices: number[], origin: THREE.Vector3) {
  let seed = 19487;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const centre = new THREE.Vector3(), normal = new THREE.Vector3();
  const spots: number[] = [];
  const valley = origin.x < 0 && origin.z > 0;
  for (let i = 0; i < indices.length; i += 3) {
    const sample = random();
    if (sample > (valley ? 0.51 : 0.21)) continue;
    a.fromArray(positions, indices[i] * 3);
    b.fromArray(positions, indices[i + 1] * 3);
    c.fromArray(positions, indices[i + 2] * 3);
    centre.copy(a).add(b).add(c).multiplyScalar(1 / 3).add(origin);
    const { x, y, z } = centre;
    if (y < -48 || y > 113 || x * x + z * z > 440 * 440) continue;
    // Denser, larger shrubs on sheltered slopes around the lower cascade.
    // Keep a bare strip beside the channel and the exposed upper cliff.
    const bank = valley && x < -55 && x > -225
      ? (1 - THREE.MathUtils.smoothstep(Math.abs(z - 93), 28, 92))
        * THREE.MathUtils.smoothstep(Math.abs(z - 93), 4, 9)
        * (1 - THREE.MathUtils.smoothstep(y, -5, 79))
        * THREE.MathUtils.smoothstep(-x, 55, 83) * THREE.MathUtils.smoothstep(x, -225, -191) : 0;
    if (sample > 0.21 + bank * 0.30) continue;
    // Keep the bridge, its openings and the road surface clear.
    if (Number.isFinite(bridgeHeight(x, z, 2))) continue;
    normal.crossVectors(b.sub(a), c.sub(a));
    const area = normal.length() * 0.5;
    normal.normalize();
    if (normal.y < 0.055 || normal.y > 0.74 + 0.18 * bank) continue;
    // Patches follow the rock beds. Favour shelves over vertical faces.
    const patch = Math.sin(0.16 * y + 0.23 * z) + Math.sin(0.35 * x + 0.28 * z + Math.sin(0.23 * y));
    if (patch < 0.83 - 0.85 * bank || random() > Math.min(1, area * 0.66) * (0.31 + normal.y + bank * 0.35)) continue;
    centre.sub(origin);
    const r = (0.32 + 1.23 * random()) * (0.68 + normal.y + bank * 0.78);
    centre.addScaledVector(normal, 0.16 * r);
    spots.push(centre.x, centre.y, centre.z, r);
  }
  const canopy = createCanopy();
  const bushes = new THREE.InstancedMesh(canopy.geometry, canopy.material, spots.length / 4);
  bushes.name = "Cliff scrub";
  const matrix = new THREE.Matrix4(), color = new THREE.Color(), scale = new THREE.Vector3();
  for (let i = 0; i < spots.length; i += 4) {
    const r = spots[i + 3];
    const trailing = random() > 0.76;
    const height = r * (trailing ? 1.4 + random() : 0.56 + 0.4 * random());
    centre.fromArray(spots, i);
    if (trailing) centre.y -= height * 0.46;
    matrix.makeRotationY(random() * Math.PI).scale(scale.set(r, height, r)).setPosition(centre);
    bushes.setMatrixAt(i / 4, matrix);
    bushes.setColorAt(i / 4, color.setHSL(0.14 + 0.11 * random(), 0.20 + 0.2 * random(), 0.14 + 0.18 * random()));
  }
  bushes.castShadow = bushes.receiveShadow = true;
  return bushes;
}

/** Limestone on the exposed gorge and under the deepest cliff-side foundations.
 * Project in world metres so the beds run uninterrupted around corners. */
export const LIMESTONE_GLSL = /* glsl */ `
uniform sampler2D tCliff, tGrain;
float tNoise(vec2 p) { return texture2D(tGrain, p / 256.0).r; }
float tFbm(vec2 p) {
  return 0.56 * tNoise(p) + 0.29 * tNoise(p * 2.03) + 0.15 * tNoise(p * 4.09);
}
vec3 limestone(vec3 p, vec2 weights, float up, float bank, out vec2 px, out vec2 pz) {
  // Actual bedding and erosion from the exposed rock beside the bridge.
  // Anchor the more stratified upper part of the image to the plateau.
  float fold = tNoise(p.xz * 0.035);
  float seep = tFbm(p.xz * 0.096 + p.y * vec2(0.013, -0.007));
  float layer = p.y + 2.7 * fold + 2.1 * tNoise(vec2(p.y * 0.038, (p.x + p.z) * 0.021));
  float beds = tNoise(vec2(layer * 0.32, (p.x + p.z) * 0.071));
  float cut = tNoise(p.xz * 0.26 + p.y * 0.015 + beds * 0.22);
  px = vec2(p.z + seep - 15.0, layer + 28.0) / vec2(96.0, 157.0);
  pz = vec2(p.x - seep + 35.0, layer + 34.0) / vec2(119.0, 162.0);
  vec3 rock = texture2D(tCliff, px).rgb * weights.x + texture2D(tCliff, pz).rgb * weights.y;
  // Offset the smaller exposure to keep distinctive fissures from repeating.
  float crack = tNoise(p.xz * 0.021 + vec2(0.036, -0.016) * layer);
  vec2 patchUV = vec2(p.x * 0.83 - p.z + seep, layer) / vec2(32.1, 40.7);
  vec3 smaller = texture2D(tCliff, patchUV).rgb;
  float grain = dot(smaller, vec3(0.299, 0.587, 0.114)) / 0.295;
  // A second direction samples the sedimentary beds on the upper part of
  // the face. Vary the outcrop scale independently of the horizontal layers.
  vec2 strataUV = vec2(0.12 + 0.102 * sin((p.x + p.z * 0.73) * 0.19 + fold * 4.0),
    0.76 + 0.17 * sin(layer * 0.087 + fold * 0.58));
  vec3 strata = texture2D(tCliff, strataUV).rgb;
  vec3 stone = mix(rock, strata, 0.17 + 0.57 * smoothstep(0.28, 0.83, crack));
  stone = mix(stone, smaller, 0.08 + 0.28 * smoothstep(0.36, 0.84, seep));
  stone *= (0.73 + 0.29 * grain) * (0.79 + 0.33 * beds + 0.15 * fold) * vec3(0.96, 1.07, 1.21);
  float damp = smoothstep(0.54, 0.85, seep + 0.22 * (cut - 0.5));
  stone *= mix(vec3(1.0), vec3(0.36, 0.4, 0.4), min(1.0, 0.65 * bank + damp * 0.88));
  float moss = smoothstep(0.59, 0.79, seep + 0.35 * (cut - 0.5) + bank * 0.17)
    * smoothstep(0.05, 0.51, up);
  return mix(stone, vec3(0.064, 0.09, 0.027) * (0.25 + grain * 0.83), moss * 0.8);
}
`;
