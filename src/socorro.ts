import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { arcade, bellGeometry, Materials, hipRoof } from "./architecture";
import type { Builder } from "./monuments";
import type { MapPoint } from "./modern-geometry";
import { texturedMaterial } from "./textures";

// Simplified outline of OSM way 198846539 and the basin of way 1008716641.
// The square is pedestrian. The two streets at its ends follow different axes.
export const socorroSquare: MapPoint[] = [
  [-14.75, 260.29], [9.91, 274.18], [16.2, 279.36], [27.7, 253.15],
  [34.01, 240.89], [41.7, 221.65], [53.53, 197.04], [42.5, 188.53],
  [19.55, 206.76], [13.05, 214.48], [-9.96, 253.61],
];
export const fountain: MapPoint = [26.7, 220.75];
const casino: MapPoint = [0.3, 268.95];
const squareYaw = Math.atan2(10.7, 19);
const c = Math.cos(squareYaw), s = Math.sin(squareYaw);
const plazaPoint = (u: number, z: number): MapPoint => [casino[0] + c * u + s * z, casino[1] + s * u - c * z];

/** Set out the slabs parallel to the Casino. The large inlays in the 2025
 * aerial image run at a slight angle to this grid. Keep the early plaza plain. */
export function paveSocorro(b: Builder, geometry: THREE.BufferGeometry) {
  const pos = geometry.attributes.position;
  const uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
  for (let i = 0; i < pos.count; i++) {
    const dx = pos.getX(i) - casino[0], dn = -pos.getZ(i) - casino[1];
    uv.setXY(i, c * dx + s * dn, s * dx - c * dn);
  }
  geometry.setAttribute("uv", uv);
  const paving = texturedMaterial("paving", { albedo: [0.53, 0.48, 0.413], scale: 0.39, normalScale: 0.37 });
  const modern = { value: false };
  paving.onBeforeCompile = shader => {
    shader.uniforms.uInlay = modern;
    shader.fragmentShader = "uniform bool uInlay;\n" + shader.fragmentShader.replace("#include <map_fragment>", `
      vec3 slabs = texture2D(map, vMapUv).rgb;
      diffuseColor.rgb *= mix(vec3(0.184, 0.188, 0.175), slabs, 0.48);
      if (uInlay) {
        vec2 p = vMapUv * 1.56;
        // Three slabs fill one texture repeat. Filter the chequered field
        // as its smaller squares approach one screen pixel.
        vec2 cells = vMapUv * 3.0;
        vec2 span = max(fwidth(cells), vec2(0.001));
        vec2 wave = abs(fract(cells * 0.5) - 0.5) - 0.25;
        vec2 tile = 2.0 * smoothstep(-span * 0.25, span * 0.25, wave) - 1.0;
        if (abs(p.x + 1.04) < 3.12 && abs(p.y - 39.52) < 7.28) {
          float fade = 1.0 - smoothstep(0.4, 1.2, max(span.x, span.y));
          diffuseColor.rgb *= 0.91 + 0.22 * tile.x * tile.y * fade;
        }
        // The broad walk in front of the church has a pale diagonal cross
        // and a thin border repeated inside each pair of stone bands.
        vec2 panel = vec2(p.x + 0.062 * p.y - 6.22, p.y - 11.4) / vec2(4.16, 5.2);
        vec2 edge = abs(fract(panel) - 0.5);
        vec2 px = fwidth(panel);
        if (panel.x > 0.0 && panel.x < 2.0 && panel.y > 0.0 && panel.y < 10.0) {
          float aa = clamp(px.x + px.y, 0.001, 0.09);
          float crossBand = 1.0 - smoothstep(0.052 - aa, 0.052 + aa, abs(edge.x - edge.y));
          float trim = smoothstep(0.454 - aa, 0.454 + aa, max(edge.x, edge.y));
          float faces = smoothstep(-aa, aa, edge.y - edge.x);
          vec3 stone = mix(vec3(0.67, 0.66, 0.65), vec3(0.83, 0.81, 0.79), faces);
          diffuseColor.rgb *= mix(stone, vec3(1.04), max(trim, crossBand));
        }
      }`);
  };
  b.addRaw(geometry, paving);
  return (year: number) => { modern.value = year >= 2022; };
}

// Work in the frame of the photographed facade, +Z out onto the square.
function facade(b: Builder, x: number, n: number, y: number, yaw: number) {
  const axis = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, -n);
  const add = (g: THREE.BufferGeometry, m: THREE.Material) => b.add(g, m, axis);
  const block = (u: number, v: number, z: number, w: number, h: number, d: number, m: THREE.Material) =>
    add(new THREE.BoxGeometry(w, h, d).translate(u, v + h / 2, z), m);
  function rail(u: number, v: number, z: number, w: number, m: THREE.Material) {
    for (const dh of [0.09, 0.85]) block(u, v + dh, z, w, 0.052, 0.061, m);
    const count = Math.round(w / 0.17);
    for (let i = 0; i <= count; i++) block(u + w * (i / count - 0.5), v, z, 0.034, 0.89, 0.034, m);
  }
  return { add, block, rail };
}

const churchYaw = Math.atan2(-31.4, 14.2);
const pi = Math.PI;

// Blue and white glazed tiles on the two spires. The 32 px swatch repeats
// in metres and uses mipmaps so its diagonals settle down at a distance.
function spireTiles() {
  const data = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < 1024; i++) {
    const x = i % 32, y = i >> 5;
    const u = x + y, v = x - y + 32;
    const grout = u % 16 === 0 || v % 16 === 0;
    const blue = ((u >> 4) + (v >> 4)) % 2;
    data.set(grout ? [143, 152, 145, 255] : blue ? [50, 97, 131, 255] : [218, 221, 210, 255], i * 4);
  }
  const map = new THREE.DataTexture(data, 32, 32);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.setScalar(1.85);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;
  return new THREE.MeshStandardMaterial({ map, roughness: 0.41 });
}

/** Restored church. The two outer corners of the Catastro frontage are
 * (27.6, 253.1) and (41.8, 221.7). Heights are estimated from photographs. */
export function buildSocorro(b: Builder, mat: Materials, base: number) {
  const { add, block, rail } = facade(b, 34.7, 237.4, base, churchYaw);
  const { white, stone, darkStone, wood, iron, cream } = mat;
  const dark = new THREE.MeshStandardMaterial({ color: 0x393634, emissive: 0x161716, roughness: 0.37 });
  add(hipRoof({ cx: -1.22, cn: 10.84, ux: 0, un: 1, a: 10.84, b: 10.54 }, 11.11, 0.36, 0.28), mat.tiles);
  // The nave walls behind this front follow the irregular cadastral ring.
  block(0, -1.3, -0.5, 23.72, 12.44, 1.55, white);
  block(0, -1.3, 0.28, 23.72, 2.52, 0.16, stone);
  block(0, 10.46, 0.21, 24.2, 0.27, 0.37, cream);
  block(0, 11.04, 0.07, 24.4, 0.21, 0.86, stone);

  // Carved entrance with a recessed round arch and a split pediment.
  block(0, 0, 0.36, 4.46, 6.32, 0.24, wood);
  add(arcade(5.57, 7.02, 1.78, 4.04, 1.83, 0.49).translate(0, 0, 0.64), darkStone);
  for (const s of [-1, 1]) {
    for (const x of [2.39, 3.12]) {
      block(x * s, -0.16, 0.68, 0.77, 1.54, 0.95, darkStone);
      block(x * s, 1.36, 0.68, 0.55, 5.18, 0.7, stone);
      for (const y of [1.38, 5.66, 6.32]) block(x * s, y, 0.7, 0.82, 0.2, 0.98, stone);
    }
    block(s * 0.87, 0.32, 0.51, 0.076, 5, 0.09, darkStone);
    for (let i = 0; i < 5; i++) block(s * 0.91, 0.61 + i * 0.91, 0.51, 1.64, 0.075, 0.087, iron);
    add(new THREE.BoxGeometry(2.64, 0.35, 1.11).rotateZ(-s * 0.44).translate(s * 2.29, 7.04, 0.69), stone);
    block(s * 2.99, 6.37, 0.71, 1.62, 0.35, 1.17, darkStone);
  }
  for (let i = 0; i < 3; i++) block(0, 0.11 * i, 1.48 - i * 0.36, 4.36, 0.13, 1.22, stone);
  block(0, 6.2, 0.43, 2.81, 4.56, 0.61, darkStone);
  block(0, 6.92, 0.77, 1.52, 2.25, 0.16, dark);
  add(arcade(2.18, 2.79, 0.71, 1.48, 0.72, 0.39).translate(0, 6.97, 0.97), stone);
  add(new THREE.ConeGeometry(0.39, 1.43, 9).translate(0, 7.7, 1.04), cream);
  add(new THREE.SphereGeometry(0.23, 8, 6).translate(0, 8.48, 1.03), cream);
  block(0, 6.67, 0.98, 1.94, 0.26, 0.76, stone);
  block(0, 9.79, 0.24, 7.55, 1.69, 0.88, darkStone);
  const crown = new THREE.Shape();
  crown.moveTo(-3.88, 0);
  crown.quadraticCurveTo(0, 3.62, 3.88, 0);
  crown.closePath();
  add(new THREE.ExtrudeGeometry(crown, { depth: 0.86, bevelEnabled: false, curveSegments: 12 })
    .translate(0, 11.46, -0.14), darkStone);
  block(0, 11.39, 0.45, 8.2, 0.24, 0.95, stone);
  add(new THREE.SphereGeometry(0.94, 10, 7).scale(0.88, 1.07, 0.24).translate(0, 11.61, 0.83), stone);

  // Eight-lobed openings, with a projecting stone surround.
  function window(x: number, y: number, z: number) {
    const shape = new THREE.Shape();
    for (let j = 0; j <= 40; j++) {
      const t = j * pi / 20, r = 0.9 + 0.09 * Math.cos(8 * t);
      const u = Math.sin(t) * r, v = Math.cos(t) * r;
      if (!j) shape.moveTo(u, v);
      else shape.lineTo(u, v);
    }
    const pane = new THREE.ShapeGeometry(shape);
    add(pane.clone().scale(1.19, 1.19, 1).translate(x, y, z), stone);
    add(pane.translate(x, y, z + 0.044), dark);
    block(x, y - 0.93, z + 0.073, 0.048, 1.86, 0.06, iron);
    block(x, y, z + 0.073, 1.87, 0.048, 0.06, iron);
  }

  const bell = bellGeometry();
  const spire = spireTiles();
  for (const s of [-1, 1]) {
    const x = 14.01 * s;
    for (const y of [4.03, 7.14]) window(s * 7.33, y, 0.36);
    block(x, -1.68, -2.44, 6.37, 16.51, 6.47, white);
    block(x, -1.68, 0.83, 6.37, 2.94, 0.16, stone);
    block(x, -1.29, 1, 2.19, 5.29, 0.28, wood);
    block(x, 4.01, 1.02, 2.71, 0.27, 0.57, stone);
    window(x, 7.43, 0.96);
    block(x, 10, 0.93, 2, 3.19, 0.21, dark);
    block(x, 13.19, 0.93, 2.54, 0.22, 0.44, stone);
    for (const side of [-1, 1]) block(x + side * 1.1, 10, 0.93, 0.22, 3.19, 0.27, stone);
    block(x, 9.81, 1.29, 2.7, 0.23, 1.07, darkStone);
    rail(x, 10.04, 1.75, 2.66, iron);
    block(x, 14.42, -2.44, 6.78, 0.36, 6.81, stone);
    block(x, 14.78, -2.44, 5.79, 0.53, 5.83, cream);
    for (let k = 0; k < 4; k++) {
      const face = (g: THREE.BufferGeometry, m: THREE.Material) => add(g.rotateY(k * pi / 2).translate(x, 0, -2.44), m);
      face(arcade(4.96, 5.25, 0.97, 3.05, 1.03, 0.5).translate(0, 15.27, 2.24), white);
      face(new THREE.BoxGeometry(1.98, 0.19, 0.34).translate(0, 17.78, 2.07), wood);
      face(bell.clone().scale(1.24, 1.24, 1.24).translate(0, 16.62, 2.07), iron);
      face(new THREE.BoxGeometry(0.46, 5.28, 0.49).translate(2.19, 17.9, 2.37), stone);
      face(new THREE.ConeGeometry(0.19, 1.4, 7).translate(2.14, 21.72, 2.14), stone);
    }
    block(x, 20.46, -2.44, 5.7, 0.37, 5.7, stone);
    block(x, 20.83, -2.44, 5.34, 0.36, 5.34, cream);
    add(new THREE.ConeGeometry(3.58, 3.59, 4).rotateY(pi / 4).translate(x, 22.98, -2.44), spire);
    block(x, 24.45, -2.44, 0.091, 1.46, 0.091, iron);
    block(x, 25.45, -2.44, 0.71, 0.091, 0.091, iron);
  }

  // Central octagonal drum, tiled roof and lantern above the crossing.
  const drum = (radius: number, y: number, h: number, m: THREE.Material, top = radius) =>
    add(new THREE.CylinderGeometry(top, radius, h, 8).rotateY(pi / 8).translate(-0.74, y + h / 2, -14.28), m);
  drum(6.57, 11, 6.94, cream);
  drum(6.91, 17.78, 0.34, stone);
  drum(7, 18.12, 2.41, mat.tiles, 1.5);
  drum(1.62, 20.49, 2.39, white);
  drum(1.86, 22.87, 0.94, spire, 0.3);
  for (let i = 0; i < 8; i++) {
    const a = i * pi / 4;
    add(new THREE.BoxGeometry(0.63, 1.54, 0.15).translate(0, 21.72, 1.49).rotateY(a)
      .translate(-0.74, 0, -14.28), dark);
  }
  block(-0.74, 23.74, -14.28, 0.091, 1.82, 0.091, iron);
  block(-0.74, 24.94, -14.28, 1, 0.091, 0.091, iron);
}

/** Before 1936 a single nave ran parallel to the square. The side entrance
 * and the position of its red brick tower are schematic. */
export function buildOldSocorro(b: Builder, mat: Materials, base: number) {
  const { add, block } = facade(b, 34.7, 237.4, base, churchYaw);
  block(-0.9, -2.31, -7.69, 31.6, 12.71, 14.88, mat.white);
  add(hipRoof({ cx: -0.9, cn: 7.69, ux: 1, un: 0, a: 15.8, b: 7.44 }, 10.4, 0.47, 0.38), mat.tiles);
  for (const u of [-14.6, -6.55, 1.5, 9.55]) block(u, -2, -0.12, 1.15, 12.26, 1.18, mat.stone);
  for (const u of [-10.58, -2.52, 5.53]) {
    block(u, 6.91, -0.21, 1.17, 2.26, 0.13, mat.dark);
    block(u, 9.23, -0.12, 1.62, 0.24, 0.36, mat.stone);
  }
  block(-2.52, -0.49, -0.08, 3.5, 5.28, 0.44, mat.wood);
  add(arcade(4.6, 5.52, 1.47, 3.05, 1.54, 0.61).translate(-2.52, 0, 0.32), mat.stone);
  block(-2.52, 5.38, 0.39, 5.08, 0.39, 0.85, mat.darkStone);
  block(12.55, -2.23, -2.72, 5.08, 17.52, 5.46, mat.brick);
  for (const y of [10.41, 15.23, 19.82]) block(12.55, y, -2.72, 5.52, 0.33, 5.64, mat.stone);
  for (let i = 0; i < 4; i++) {
    const a = i * pi / 2;
    add(arcade(4.48, 4.42, 0.94, 2.8, 0.94, 0.61).translate(0, 15.51, 1.94)
      .rotateY(a).translate(12.55, 0, -2.72), mat.brick);
    add(bellGeometry().translate(0, 16.77, 1.8).rotateY(a).translate(12.55, 0, -2.72), mat.iron);
  }
  add(new THREE.ConeGeometry(3.57, 6.5, 4).rotateY(pi / 4).translate(12.55, 23.38, -2.72), mat.tiles);
}

/** The assembly took place at the Círculo de Artistas. Retain the survey
 * building and courtyard. The frontage follows the later gallery photo. */
export function buildCasino(b: Builder, mat: Materials, base: number) {
  const { add, block, rail } = facade(b, ...casino, base, squareYaw);
  const { white, stone, darkStone, iron, wood } = mat;
  const dark = new THREE.MeshStandardMaterial({ color: 0x423d38, emissive: 0x1d1d1b, roughness: 0.39 });
  block(0, -0.54, 0.19, 21.82, 11.15, 1.04, white);
  for (const x of [-10.77, -5.35, 5.35, 10.77]) block(x, 0, 0.73, 0.34, 10.4, 0.24, stone);
  for (const y of [3.53, 7.18, 10.29]) {
    block(0, y, 0.75, 22.05, 0.21, 0.61, darkStone);
    block(0, y + 0.19, 0.78, 22.26, 0.14, 0.72, stone);
  }
  for (const x of [-7.93, -3.74, 0, 3.74, 7.93]) {
    block(x, -0.28, 0.76, 2.71, 3.5, 0.19, wood);
    block(x, 0.32, 0.9, 2.53, 2.64, 0.15, dark);
    for (const dx of [-0.91, 0, 0.91]) block(x + dx, 0, 1, 0.066, 3, 0.16, wood);
    block(x, 2.34, 1, 2.56, 0.094, 0.14, wood);
    block(x, 3.83, 0.78, 1.96, 2.63, 0.23, stone);
    block(x, 3.87, 0.92, 1.51, 2.38, 0.15, dark);
    block(x, 3.87, 1.02, 0.083, 2.38, 0.11, wood);
    block(x, 6.39, 0.98, 2.28, 0.22, 0.47, stone);
    if (Math.abs(x) > 5) rail(x, 3.88, 1.18, 2.12, iron);
  }
  block(0, 3.66, 1.15, 9.24, 0.22, 0.96, stone);
  rail(0, 3.88, 1.58, 9.18, iron);
  for (const x of [-8.61, -7.26, -3.87, -2.58, -1.29, 0, 1.29, 2.58, 3.87, 7.26, 8.61]) {
    block(x, 7.57, 0.79, 1.08, 2.23, 0.17, wood);
    add(arcade(1.27, 2.51, 0.49, 1.63, 0.53, 0.23).translate(x, 7.55, 0.99), stone);
    block(x, 7.61, 0.91, 0.066, 2.12, 0.04, dark);
  }
  for (let i = 0; i <= 8; i++) block((i - 4) * 2.66, 10.53, 0.52, 0.24, 0.93, 0.31, stone);
  for (let i = -30; i <= 30; i++) {
    if (Math.abs(i) < 5) continue;
    add(new THREE.CylinderGeometry(0.084, 0.11, 0.62, 5).translate(i * 0.347, 10.84, 0.52), white);
  }
  block(0, 11.13, 0.52, 21.62, 0.13, 0.34, stone);
  block(0, 10.51, 0.53, 2.7, 0.87, 0.38, white);
}

/** Current setting of the monument, kept out of the 1918 reconstruction.
 * The bronze figures are small silhouettes at this scale. */
export function buildFountain(b: Builder, ground: (x: number, n: number) => number,
  kerb: THREE.Material, metal: THREE.Material) {
  const base = ground(...fountain);
  const { add, block } = facade(b, ...fountain, base, squareYaw);
  const bronze = new THREE.MeshStandardMaterial({ color: 0x52776b, roughness: 0.62, metalness: 0.27 });
  const water = new THREE.MeshStandardMaterial({ color: 0x659198, roughness: 0.18 });
  const white = new THREE.MeshLambertMaterial({ color: 0xf4ecdb, side: THREE.DoubleSide });
  const green = new THREE.MeshLambertMaterial({ color: 0x207345, side: THREE.DoubleSide });
  add(new THREE.CylinderGeometry(2.05, 2.1, 1.34, 32).translate(0, 0.06, 0), kerb);
  add(new THREE.TorusGeometry(1.99, 0.105, 6, 32).rotateX(pi / 2).translate(0, 0.75, 0), kerb);
  add(new THREE.CircleGeometry(1.94, 32).rotateX(-pi / 2).translate(0, 0.74, 0), water);
  block(0, 0.73, 0, 2.53, 0.57, 1.32, kerb);
  block(0, 1.3, 0, 2.65, 0.1, 1.45, kerb);
  const cast = (x: number, y: number, z: number, w: number, h: number, d: number, angle = 0) =>
    add(new THREE.SphereGeometry(1, 8, 6).scale(w, h, d).rotateZ(angle).translate(x, y, z), bronze);
  cast(0, 2.58, 0, 0.28, 0.54, 0.16);
  cast(0, 3.24, 0, 0.16, 0.19, 0.14);
  for (const s of [-1, 1]) {
    cast(s * 0.17, 1.92, 0, 0.107, 0.58, 0.11, s * 0.14);
    cast(s * 0.37, 2.64, 0, 0.087, 0.46, 0.09, s * 0.49);
    cast(s * 0.88, 1.93, 0, 0.36, 0.25, 0.22);
    cast(s * 0.68, 2.17, 0, 0.23, 0.29, 0.22);
    cast(s * 0.55, 2.19, 0.11, 0.12, 0.1, 0.14);
    for (const x of [0.68, 1.07]) cast(s * x, 1.62, 0, 0.084, 0.27, 0.15);
    add(new THREE.CylinderGeometry(0.095, 0.115, 2.44, 10).translate(s * 1.16, 2.56, -0.46), kerb);
    for (const y of [1.44, 3.73]) block(s * 1.16, y, -0.46, 0.33, 0.12, 0.33, kerb);
  }
  add(new THREE.TorusGeometry(1.19, 0.15, 6, 18, pi).scale(1, 0.61, 1).translate(0, 3.77, -0.46), bronze);

  // A folded Andalusian flag in front of the Casino. No animation is needed
  // while the user is reading or has paused the timeline.
  const plaza = facade(b, ...casino, ground(...casino), squareYaw);
  plaza.add(new THREE.CylinderGeometry(0.054, 0.109, 10.14, 8).translate(6.35, 5.07, 8.51), metal);
  for (let band = 0; band < 3; band++) {
    const cloth = new THREE.PlaneGeometry(3.39, 0.71, 14, 1);
    const pos = cloth.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const d = pos.getX(i) + 1.695, v = pos.getY(i) - band * 0.71;
      pos.setXYZ(i, 6.35 - d, 9.65 + v - d * 0.17, 8.51 + d * (0.24 + 0.13 * Math.sin(3.6 * d + v * 0.67)));
    }
    plaza.add(cloth, band === 1 ? white : green);
  }
  for (let i = 0; i < 5; i++) {
    const x = 4.26 * (i - 2);
    plaza.add(new THREE.BoxGeometry(4.21, 0.12, 3.01).rotateX(0.29).translate(x, 3.08, 2.39), white);
    plaza.block(x, 2.46, 3.81, 4.2, 0.22, 0.084, white);
  }

  // Eight stone benches with backs, OSM nodes 9307175966–9307175973.
  // The outer pairs face each other. Four look towards the fountain.
  const benches = [[17, 228.5, 1], [14.3, 233, 1], [25.2, 216.6], [22, 222.3],
    [28.3, 225.7], [31.3, 219.8], [25.4, 233.2, -1], [23.3, 237.1, -1]];
  for (const [x, n, side] of benches) {
    const yaw = side ? squareYaw + side * pi / 2 : Math.atan2(fountain[0] - x, n - fountain[1]);
    const bench = facade(b, x, n, ground(x, n) + 0.086, yaw);
    for (const end of [-0.68, 0.68]) bench.block(end, -0.15, 0, 0.22, 0.53, 0.47, kerb);
    bench.block(0, 0.37, 0, 1.97, 0.105, 0.57, kerb);
    bench.add(new THREE.BoxGeometry(1.91, 0.5, 0.1).rotateX(-0.15).translate(0, 0.69, -0.27), kerb);
  }

  // Café terraces traced on the May 2025 image. Chairs and table designs
  // are illustrative. One instanced mesh carries all the seating groups.
  const tables: THREE.Matrix4[] = [];
  function table(u: number, z: number, shade = false) {
    const [x, n] = plazaPoint(u, z);
    const y = ground(x, n) + 0.086;
    tables.push(new THREE.Matrix4().makeRotationY(squareYaw + 0.12 * Math.sin(x * n)).setPosition(x, y, -n));
    if (!shade) return;
    const canopy = facade(b, x, n, y, squareYaw);
    canopy.add(new THREE.CylinderGeometry(0.036, 0.046, 2.83, 6).translate(0, 1.4, 0), metal);
    const cloth = (top: number, bottom: number, h: number, v: number) =>
      canopy.add(new THREE.CylinderGeometry(top, bottom, h, 4, 1, true).rotateY(pi / 4).translate(0, v, 0), white);
    cloth(0.033, 2.2, 0.54, 2.56);
    cloth(2.2, 2.2, 0.16, 2.21);
  }
  for (const u of [-9.35, -6.83, -4.31, -1.79, 1.79, 4.31, 6.83, 9.35]) table(u, 2.84);
  for (const u of [7.14, 10.4]) for (const z of [63.08, 66.38, 69.68]) table(u - 0.06 * (z - 63), z, true);
  for (const z of [30.6, 33.92, 37.24, 40.56, 43.88]) table(-12.47, z, true);
  return cafeSeating(tables);
}

function cafeSeating(tables: THREE.Matrix4[]) {
  const parts: THREE.BufferGeometry[] = [];
  const piece = (geo: THREE.BufferGeometry, tint = 0x353531) => {
    const rgb = new THREE.Color(tint);
    const colors = new THREE.BufferAttribute(new Uint8Array(geo.attributes.position.count * 3), 3, true);
    for (let i = 0; i < colors.count; i++) colors.setXYZ(i, rgb.r, rgb.g, rgb.b);
    parts.push(geo.setAttribute("color", colors));
  };
  piece(new THREE.CylinderGeometry(0.36, 0.36, 0.053, 12).translate(0, 0.746, 0), 0xe2d7be);
  piece(new THREE.CylinderGeometry(0.051, 0.061, 0.73, 6).translate(0, 0.36, 0));
  piece(new THREE.CylinderGeometry(0.16, 0.25, 0.071, 8).translate(0, 0.032, 0));
  for (const side of [-1, 1]) {
    const x = 0.64 * side;
    piece(new THREE.BoxGeometry(0.42, 0.053, 0.43).translate(x, 0.44, 0), 0x926442);
    piece(new THREE.BoxGeometry(0.045, 0.22, 0.43).translate(x + side * 0.19, 0.75, 0), 0x926442);
    for (const z of [-0.18, 0.18]) {
      piece(new THREE.BoxGeometry(0.034, 0.8, 0.034).translate(x + side * 0.18, 0.33, z));
      piece(new THREE.BoxGeometry(0.034, 0.52, 0.034).translate(x - side * 0.18, 0.19, z));
    }
  }
  const mesh = new THREE.InstancedMesh(mergeGeometries(parts), new THREE.MeshLambertMaterial({ vertexColors: true }), tables.length);
  mesh.name = "Terrazas del Socorro";
  mesh.castShadow = mesh.receiveShadow = true;
  tables.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
  return mesh;
}
