import * as THREE from "three";
import { arcade, hipRoof, type Materials } from "./architecture";
import type { Builder } from "./monuments";

// The corner at the Puente Nuevo end of Plaza de España. Catastro places
// the two facades on perpendicular axes. +Z faces the river, +X the square.
function site(b: Builder, mat: Materials, base: number) {
  const origin = new THREE.Matrix4().makeRotationY(Math.atan2(17.2, 26.7)).setPosition(-31.2, base, 4);
  const add = (g: THREE.BufferGeometry, m: THREE.Material) => b.add(g, m, origin);
  const block = (x: number, y: number, z: number, w: number, h: number, d: number, m: THREE.Material) =>
    add(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), m);
  function facade(x: number, z: number, angle: number) {
    const axis = origin.clone().multiply(new THREE.Matrix4().makeRotationY(angle).setPosition(x, 0, z));
    const place = (g: THREE.BufferGeometry, m: THREE.Material) => b.add(g, m, axis);
    const panel = (u: number, y: number, depth: number, w: number, h: number, d: number, m: THREE.Material) =>
      place(new THREE.BoxGeometry(w, h, d).translate(u, y + h / 2, depth), m);
    const window = (u: number, y: number, depth: number, width: number, height: number) => {
      panel(u, y, depth, width, height, 0.18, mat.wood);
      panel(u, y + 0.12, depth + 0.1, width - 0.24, height - 0.24, 0.06, mat.dark);
      panel(u, y, depth + 0.14, 0.075, height, 0.065, mat.wood);
    };
    // Front strips of wrought iron. The railings project to only a few pixels
    // from across the gorge. Keep the gaps open without one box per bar.
    const bars: number[] = [];
    const railing = (u: number, y: number, d: number, w: number) => {
      const strip = (x: number, v: number, width: number, height: number) => {
        const a = x - width / 2, c = x + width / 2;
        bars.push(a,v,d, c,v,d, a,v+height,d, c,v,d, c,v+height,d, a,v+height,d);
      };
      strip(u, y + 0.84, w, 0.063);
      strip(u, y + 0.12, w, 0.046);
      const count = Math.round(w / 0.18);
      for (let i = 0; i <= count; i++) strip(u + w * (i / count - 0.5), y, 0.04, 0.88);
    };
    function finish() {
      const rails = new THREE.BufferGeometry();
      rails.setAttribute("position", new THREE.Float32BufferAttribute(bars, 3));
      place(rails, mat.iron);
    }
    return { panel, window, place, railing, finish, axis };
  }
  return { block, add, facade };
}

// Use the first local photographic evidence as the display date. The
// Interministerial flight shows the market sheds beside the former town hall.
export function buildMarket(b: Builder, mat: Materials, base: number) {
  const { block, add } = site(b, mat, base);
  block(-44.1, -8, -27.6, 33, 12.7, 29.8, mat.cream);
  for (const z of [-37.6, -27.6, -17.6]) {
    add(hipRoof({ cx: -44.1, cn: -z, ux: 1, un: 0, a: 16.5, b: 5 }, 4.7, 0.35, 0.06), mat.tiles);
  }
  for (let i = 0; i < 8; i++) {
    block(-60.6, 0.2, -14.8 - 3.66 * i, 0.2, 2.9, 1.82, mat.dark);
    block(-58.4 + 4.04 * i, 0.2, -12.7, 1.82, 2.9, 0.2, mat.dark);
  }
}

/** The retained frontage. Seven tall balcony doors face the ravine in
 * the 2019 panorama. The heights and the inner courtyard are schematic. */
export function buildTownHall(b: Builder, mat: Materials, base: number) {
  const { block, facade, add } = site(b, mat, base);
  block(-10.75, -7.1, -19.8, 32.3, 7.3, 39.6, mat.stone);
  block(-13.05, 0.2, -21.82, 27.7, 10.3, 35.56, mat.cream);
  block(-10.75, 5.09, -19.8, 32.3, 5.26, 39.6, mat.cream);
  for (const square of [false, true]) {
    const face = square ? facade(5.4, -19.8, Math.PI / 2) : facade(-10.75, 0, 0);
    const width = square ? 39.6 : 32.3, bays = square ? 9 : 7;
    const gap = width / bays;
    for (let i = 0; i < bays; i++) {
      const u = (i + 0.5) * gap - width / 2;
      face.place(arcade(gap, 4.94, 1.76, 2.78, 1.68, 0.79).translate(u, 0.18, -0.37), mat.stone);
      face.window(u, 0.23, square ? -4.58 : -4, 1.78, 3.34);
      face.panel(u, 5.42, 0.08, 1.92, 3.74, 0.18, mat.stone);
      face.window(u, 5.52, 0.19, 1.49, 3.43);
      face.panel(u, 5.28, 0.31, 2.05, 0.17, 0.79, mat.stone);
      face.railing(u, 5.45, 0.71, 1.98);
    }
    face.panel(0, 5.08, 0.04, width, 0.2, 0.32, mat.stone);
    face.panel(0, 9.72, 0.05, width + 0.26, 0.32, 0.45, mat.stone);
    face.panel(0, 10.13, 0.09, width + 0.58, 0.29, 0.62, mat.stone);
    face.panel(0, 10.42, -0.22, width, 0.84, 0.39, mat.cream);
    face.finish();
  }
  // The west return is visible above the garden. Leave the river end of
  // the arcade open and carry the two cornices around the corner.
  const west = facade(-26.9, -8.6, -Math.PI / 2);
  for (const u of [-6.5, -2.2, 2.1, 6.4]) {
    if (u < 4) west.window(u, 0.28, 0.04, 1.78, 3.26);
    west.panel(u, 5.42, 0.06, 1.91, 3.74, 0.18, mat.stone);
    west.window(u, 5.52, 0.18, 1.49, 3.43);
    west.panel(u, 5.28, 0.3, 2.05, 0.17, 0.79, mat.stone);
    west.railing(u, 5.45, 0.71, 1.98);
  }
  west.panel(0, 5.08, 0.04, 17.2, 0.2, 0.32, mat.stone);
  west.panel(0, 9.72, 0.05, 17.23, 0.32, 0.45, mat.stone);
  west.panel(0, 10.13, 0.09, 17.46, 0.29, 0.62, mat.stone);
  west.finish();
  // Low parapets around the flat roof, short chimneys and a glazed patio.
  block(-26.75, 10.3, -19.8, 0.36, 0.94, 39.6, mat.cream);
  block(-10.75, 10.3, -39.42, 32.3, 0.94, 0.36, mat.cream);
  block(-10, 10.48, -32, 13.8, 0.32, 10.55, mat.dark);
  for (let i = 0; i <= 8; i++) block(-16.9 + i * 1.725, 10.74, -32, 0.13, 0.17, 10.65, mat.cream);
  for (let i = 0; i <= 6; i++) block(-10, 10.73, -37.28 + i * 1.76, 13.91, 0.17, 0.14, mat.cream);
  for (const x of [-21.98, 0.88]) {
    add(hipRoof({ cx: x, cn: 19.9, ux: 0, un: 1, a: 16.1, b: 3.78 }, 10.49, 0.19, 0.05), mat.tiles);
  }
  add(hipRoof({ cx: -10.74, cn: 5.52, ux: 1, un: 0, a: 14.64, b: 4.21 }, 10.51, 0.2, 0.05), mat.tiles);
  for (const x of [-24, -8, 2.5]) {
    block(x, 10.3, -3.2, 0.71, 1.79, 0.71, mat.cream);
    block(x, 12.04, -3.2, 0.84, 0.16, 0.84, mat.dark);
  }
}

/** The hotel wing is on the lower garden terrace. Four rows of recessed
 * balconies and a hipped roof replace the stacked cadastral volumes. */
export function buildParador(b: Builder, mat: Materials, base: number, ground: (x: number, n: number) => number) {
  const { block, add, facade } = site(b, mat, base);
  block(-42.84, -2, -30.2, 32.08, 15.32, 20.8, mat.white);
  block(-54.6, -2, -16.95, 8.56, 15.32, 5.8, mat.white);
  block(-50.46, -2, -15.5, 0.28, 15.32, 6.46, mat.white);
  block(-56, 12.92, -27.56, 10.7, 0.4, 30.56, mat.white);
  const gallery = (x: number, z: number, angle: number, width: number, bays: number) => {
    const face = facade(x, z, angle);
    const step = width / bays;
    for (let i = 0; i < bays; i++) {
      const u = (i + 0.5) * step - width / 2;
      // The square is six metres above the lawn. Close the bays below
      // grade with a stone plinth instead of projecting rails into the hill.
      const p = new THREE.Vector3(u, 0, 2.4).applyMatrix4(face.axis);
      const first = THREE.MathUtils.clamp(Math.ceil((ground(p.x, -p.z) - base - 0.45) / 3.23), 0, 3);
      face.panel(u, -2, 1.15, step, 2.18 + 3.23 * first, 2.34, mat.masonry);
      for (let j = first; j < 4; j++) {
        const y = 0.18 + 3.23 * j;
        face.panel(u, y, 1.2, step, 0.2, 2.45, mat.cream);
        face.window(u, y + 0.2, 0.02, 2.37, 2.49);
        face.railing(u, y + 0.2, 2.38, step - 0.17);
      }
    }
    for (let i = 0; i <= bays; i++) {
      face.panel(i * step - width / 2, -1.6, 1.19, 0.27, 14.92, 2.4, mat.white);
    }
    face.panel(0, 13.04, 1.17, width + 0.37, 0.29, 3.02, mat.wood);
    face.finish();
  };
  gallery(-58.88, -27.56, -Math.PI / 2, 30.54, 7);
  gallery(-38.58, -19.8, 0, 23.47, 6);
  gallery(-42.86, -40.6, Math.PI, 32.02, 8);
  const garden = facade(-54.6, -12.27, 0);
  garden.panel(0, -2, -0.89, 8.56, 2.18, 1.78, mat.masonry);
  for (let j = 0; j < 4; j++) {
    const y = 0.18 + j * 3.23;
    garden.panel(0, y, -0.9, 8.56, 0.19, 1.8, mat.cream);
    for (const u of [-2.14, 2.14]) {
      garden.place(arcade(4.28, 3.23, 1.72, 1.63, 1.26, 0.48).translate(u, y, -0.24), mat.white);
      garden.window(u, y + 0.19, -1.76, 2.32, 2.46);
      garden.railing(u, y + 0.19, -0.14, 3.45);
    }
  }
  garden.finish();
  add(hipRoof({ cx: -44.02, cn: 30.15, ux: 1, un: 0, a: 17.26, b: 12.9 }, 13.31, 0.28, 0.55), mat.tiles);
  add(hipRoof({ cx: -55.9, cn: 22.6, ux: 0, un: 1, a: 10.35, b: 5.54 }, 13.33, 0.31, 0.56), mat.tiles);
  for (let i = 0; i < 4; i++) {
    const u = -54.1 + 7.01 * i;
    block(u, 14.1, -30.2, 0.9, 2.86, 0.84, mat.cream);
    block(u, 16.96, -30.2, 1.04, 0.19, 1.02, mat.dark);
  }
}
