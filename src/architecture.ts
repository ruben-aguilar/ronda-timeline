import * as THREE from "three";
import type { Builder } from "./monuments";
import type { OBB } from "./building-geometry";
import { metricUV, texturedMaterial } from "./textures";

export type Materials = Record<"stone" | "darkStone" | "white" | "cream" | "iron" | "wood" | "tiles" | "brick" | "masonry" | "dark", THREE.Material>;

/** A through-opening with a rounded or pointed arch in a solid wall. */
export function arcade(width: number, height: number, radius: number, spring: number, rise: number, depth: number, pointed = false) {
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2, 0);
  shape.lineTo(-radius, 0);
  shape.lineTo(-radius, spring);
  if (pointed) {
    shape.quadraticCurveTo(-radius, spring + rise * 0.68, 0, spring + rise);
    shape.quadraticCurveTo(radius, spring + rise * 0.68, radius, spring);
  } else shape.absellipse(0, spring, radius, rise, Math.PI, 0, true, 0);
  shape.lineTo(radius, 0);
  shape.lineTo(width / 2, 0);
  shape.lineTo(width / 2, height);
  shape.lineTo(-width / 2, height);
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -depth / 2);
}

// OSM wall 596574314 and the two rounded projections 596574326 and 596574328.
export const almocabar = { x: 114.3, n: -706.62, yaw: Math.atan2(1.4, 18) };

export function buildAlmocabar(b: Builder, mat: Materials, base: number) {
  const { x, n, yaw } = almocabar;
  const axis = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, base, -n);
  const stone = texturedMaterial("rubble", { albedo: [0.71, 0.63, 0.54], normalScale: 0.38, scale: 0.62 });
  const add = (g: THREE.BufferGeometry, material: THREE.Material = stone) => b.add(g, material, axis);
  // Aligned outer and inner gates let the street and sunlight pass through.
  add(arcade(5.4, 8.94, 1.86, 4.62, 1.92, 2.68, true), mat.brick);
  add(arcade(4.86, 7.65, 1.74, 4.36, 1.74, 0.47, true).translate(0, 0, -1.52), mat.masonry);
  // Brick archivolt and a recessed panel above the arch.
  const trim = new THREE.Shape();
  trim.moveTo(-2.11, 4.56);
  trim.quadraticCurveTo(-2.11, 6.13, 0, 6.99);
  trim.quadraticCurveTo(2.11, 6.13, 2.11, 4.56);
  trim.lineTo(1.88, 4.56);
  trim.quadraticCurveTo(1.88, 5.91, 0, 6.58);
  trim.quadraticCurveTo(-1.88, 5.91, -1.88, 4.56);
  trim.closePath();
  add(new THREE.ExtrudeGeometry(trim, { depth: 0.19, bevelEnabled: false }).translate(0, 0, 1.33), mat.stone);
  for (const h of [7.26, 8.98]) add(new THREE.BoxGeometry(5.76, 0.18, 3.1).translate(0, h, 0), mat.darkStone);
  add(new THREE.BoxGeometry(4.16, 1.26, 0.12).translate(0, 8.11, 1.36), mat.masonry);
  for (const side of [-1, 1]) {
    const u = 4.12 * side;
    add(new THREE.BoxGeometry(0.24, 4.58, 0.22).translate(1.99 * side, 2.29, 1.41), mat.stone);
    // The flat backs of the two towers face the city. Only their outer ends are round.
    add(new THREE.BoxGeometry(4.12, 11.85, 5.5).translate(u, 5.925, 1.4));
    // Unwrap the round face in metres so the masonry courses continue
    // around the drum without a change of projection at each corner.
    const drum = metricUV(new THREE.CylinderGeometry(2.06, 2.06, 11.85, 24, 1, false, -Math.PI / 2, Math.PI)
      .translate(u, 5.925, 4.14));
    const { position, normal, uv } = drum.attributes;
    for (let i = 0; i < position.count; i++) {
      if (Math.abs(normal.getY(i)) > 0.5) continue;
      const angle = Math.atan2(position.getX(i) - u, position.getZ(i) - 4.14);
      uv.setXY(i, 4.14 + (Math.PI / 2 + angle) * 2.06, position.getY(i));
    }
    b.addRaw(drum.applyMatrix4(axis), stone);
    add(new THREE.BoxGeometry(4.22, 0.28, 5.55).translate(u, 11.83, 1.4), mat.masonry);
    add(new THREE.CylinderGeometry(2.11, 2.11, 0.28, 18, 1, false, -Math.PI / 2, Math.PI)
      .translate(u, 11.83, 4.17), mat.masonry);
    add(new THREE.BoxGeometry(3.26, 7.12, 2.18).translate(side * 7.72, 3.56, 0));
    add(new THREE.BoxGeometry(3.26, 0.22, 2.28).translate(side * 7.72, 7.16, 0), mat.masonry);
    for (const v of [7.91, 9.62, 11.25]) {
      add(new THREE.CylinderGeometry(0.1, 0.12, 0.27, 6).rotateX(Math.PI / 2).translate(u, v, 6.16), mat.darkStone);
    }
  }
}

/** Hip roof over an oriented box. Returns world geometry. */
export function hipRoof(b: OBB, y: number, riseFactor = 0.42, over = 0.6): THREE.BufferGeometry {
  const { cx, cn, ux, un, a, b: bb } = b;
  const vx = -un;
  const vn = ux;
  const A = a + over;
  const B = bb + over;
  const rise = bb * riseFactor;
  const P = (su: number, sv: number, h: number) => new THREE.Vector3(cx + ux * su + vx * sv, y + h, -(cn + un * su + vn * sv));
  const e1 = P(-A, -B, 0), e2 = P(A, -B, 0), e3 = P(A, B, 0), e4 = P(-A, B, 0);
  const r1 = P(-(a - bb), 0, rise), r2 = P(a - bb, 0, rise);
  const tris: THREE.Vector3[][] = [
    [e1, e2, r2], [e1, r2, r1], [e3, e4, r1], [e3, r1, r2], [e2, e3, r2], [e4, e1, r1],
  ];
  const pos: number[] = [];
  for (const t of tris) {
    const nrm = new THREE.Vector3().subVectors(t[1], t[0]).cross(new THREE.Vector3().subVectors(t[2], t[0]));
    const tt = nrm.y < 0 ? [t[0], t[2], t[1]] : t;
    for (const v of tt) pos.push(v.x, v.y, v.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

// Catastro fixes the position and bearing of the south gallery. The heights
// and articulation of the tower are estimated from the Plaza Duquesa de Parcent photo.
export function buildSantaMaria(b: Builder, mat: Materials, stone: THREE.Material, gallery: OBB, base: number) {
  const yaw = Math.atan2(gallery.un, gallery.ux) + (gallery.ux < 0 ? Math.PI : 0);
  const axis = new THREE.Matrix4().makeRotationY(yaw).setPosition(gallery.cx, base, -gallery.cn);
  const add = (g: THREE.BufferGeometry, material: THREE.Material = stone) => b.add(g, material, axis);
  const block = (x: number, y: number, z: number, w: number, h: number, d: number, material = stone) =>
    add(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), material);
  const roof = (x: number, z: number, y: number, w: number, d: number, slope: number) =>
    add(hipRoof({ cx: x, cn: -z, ux: Number(w >= d), un: Number(w < d),
      a: Math.max(d, w) / 2, b: Math.min(d, w) / 2 }, y, slope, 0.36), mat.tiles);
  // Separate rooflines for the narrow nave, the wider choir and the side chapel.
  roof(-4.68, -19.6, 15, 23.72, 34.2, 0.35);
  roof(-4.32, -48.7, 15, 30.85, 24.1, 0.48);
  roof(14.41, -52.5, 15, 7.5, 13.1, 0.46);
  for (let i = 0; i < 5; i++) {
    const z = -5.4 - i * 6.94;
    for (const x of [7.04, -16.32]) {
      block(x, -2, z, 1.28, 16.5, 1.22);
      block(x, 14.5, z, 1.44, 0.32, 1.34, mat.cream);
      block(x, 9.45, z - 3.47, 0.79, 3.4, 1.2, mat.dark);
    }
  }

  const railing = (x: number, y: number, z: number, width: number) => {
    for (const offset of [0.16, 0.96]) block(x, y + offset, z, width, 0.055, 0.065, mat.iron);
    const bars = Math.round(width / 0.185);
    for (let i = 0; i <= bars; i++) {
      block(x + width * (i / bars - 0.5), y, z, 0.029, 0.96, 0.029, mat.iron);
    }
  };
  const front = gallery.b - 0.25, bays = 5, step = gallery.a * 2 / bays;
  // Recessed white wall with shuttered windows behind the open galleries.
  block(0, -2, -0.9, 2 * gallery.a, 13.85, 4.75, mat.white);
  for (let i = 0; i < bays; i++) {
    const x = (i + 0.5) * step - gallery.a;
    add(arcade(step, 6.86, step * 0.43, 4.77, 1.42, 0.5).translate(x, -2, front));
    for (const y of [0, 5, 8.43]) {
      const door = i === 0 || (i === 3 && y === 0);
      const sill = y + (door ? 0 : 0.91);
      const height = y === 0 ? 3.12 : 2.35;
      block(x, sill, 1.5, door ? 1.32 : 1.02, y + height - sill, 0.12, mat.wood);
      if (!door) {
        block(x, sill + 0.08, 1.57, 0.86, height - 1.07, 0.035, mat.dark);
        block(x, sill + 0.08, 1.6, 0.056, height - 1.07, 0.04, mat.wood);
      }
    }
  }
  for (let i = 0; i <= bays; i++) {
    const x = i * step - gallery.a;
    add(new THREE.CylinderGeometry(0.19, 0.23, 3.68, 10).translate(x, 0.92, front));
    block(x, 2.71, front, 0.49, 0.18, 0.6);
    for (const y of [5, 8.43]) {
      block(x, y, front, 0.25, 3.43, 0.32);
      block(x, y, front, 0.36, 0.33, 0.44, mat.cream);
      block(x, y + 3.11, front, 0.4, 0.24, 0.46, mat.cream);
    }
  }
  for (const y of [5, 8.43, 11.86]) {
    block(0, y - 0.28, 0, 14.43, 0.28, 6.87, y === 5 ? stone : mat.wood);
    if (y < 11) railing(0, y, front + 0.07, 2 * gallery.a);
  }
  roof(0, 0, 11.86, 14.33, 6.94, 0.39);

  // Square base, then a hollow octagonal belfry with an arch in each face.
  const tx = -10.11;
  block(tx, 14.98, 0, 6.72, 4.53, 6.72);
  for (const y of [11.28, 18.95, 19.38]) block(tx, y, 0.11, 7.04, 0.26, 7.03, mat.cream);
  block(tx, 11.53, 3.8, 3.6, 0.26, 1.2, mat.darkStone);
  block(tx, 11.79, 3.41, 0.93, 1.95, 0.15, mat.dark);
  railing(tx, 11.79, 4.31, 3.57);
  for (const y of [6.93, 16.62]) block(tx, y, 3.41, 0.43, 1.25, 0.15, mat.dark);
  const drum = (y: number, r: number, height: number, material: THREE.Material = stone) =>
    add(new THREE.CylinderGeometry(r, r, height, 8).rotateY(Math.PI / 8).translate(tx, y + height / 2, 0), material);
  drum(19.52, 3.47, 0.6);
  const apothem = 2.95;
  const bell = bellGeometry();
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    const face = (g: THREE.BufferGeometry, material: THREE.Material) => add(g.rotateY(angle).translate(tx, 0, 0), material);
    face(arcade(2 * (apothem + 0.33) * Math.tan(Math.PI / 8), 4.91, 0.76, 3.37, 0.79, 0.67)
      .translate(0, 20.08, apothem), stone);
    face(new THREE.BoxGeometry(1.64, 0.18, 0.28).translate(0, 22.94, apothem - 0.2), mat.wood);
    face(bell.clone().translate(0, 22.02, apothem - 0.2), mat.iron);
    face(new THREE.CylinderGeometry(0.06, 0.09, 0.41, 6).translate(0, 22.01, apothem - 0.2), mat.iron);
    face(new THREE.ConeGeometry(0.17, 1.26, 5).translate(1.19, 26.88, 2.94), mat.cream);
  }
  drum(24.91, 3.77, 0.32, mat.cream);
  drum(25.23, 3.43, 1.04);
  drum(26.27, 3.6, 0.21, mat.cream);
  add(new THREE.ConeGeometry(3.45, 1.28, 8).rotateY(Math.PI / 8).translate(tx, 27.11, 0), mat.tiles);
  drum(27.42, 1.08, 2.52);
  drum(29.94, 1.39, 0.31, mat.cream);
  add(new THREE.ConeGeometry(1.24, 1.73, 8).translate(tx, 31.1, 0), mat.tiles);
  block(tx, 31.61, 0, 0.09, 1.99, 0.09, mat.iron);
  block(tx, 32.95, 0, 1.13, 0.09, 0.09, mat.iron);
}

export function bellGeometry() {
  return new THREE.LatheGeometry([
    [0.03, 0.92], [0.33, 0.79], [0.41, 0.26], [0.53, 0.04], [0.53, 0], [0.44, 0.01], [0.33, 0.23],
  ].map(([r, h]) => new THREE.Vector2(r, h)), 10);
}

/** The bell gable and pointed doorway face the approach from Puente Viejo. */
export function buildPadreJesus(b: Builder, mat: Materials, base: number) {
  const frame = new THREE.Matrix4().makeRotationY(Math.atan2(-11.4, 6.9)).setPosition(287.42, base, 72.02);
  const add = (g: THREE.BufferGeometry, material: THREE.Material = mat.stone) => b.add(g, material, frame);
  const block = (x: number, h: number, z: number, width: number, height: number, depth: number,
    material = mat.stone) => add(new THREE.BoxGeometry(width, height, depth).translate(x, h, z), material);
  block(0, 4.88, 0, 8.83, 19.76, 1.49);
  for (const x of [-4.04, 4.04]) {
    block(x, 4.72, 0.74, 0.77, 19.45, 0.54);
    block(x, 0, 0.81, 1.02, 2.63, 0.62, mat.darkStone);
  }
  for (const h of [6.71, 13.98, 14.56]) block(0, h, 0.12, 9.12, 0.26, 2.03, mat.darkStone);
  block(0, 2.03, 0.88, 3.62, 6.6, 0.28, mat.wood);
  add(arcade(4.64, 6.73, 1.56, 4.31, 1.76, 0.47, true).translate(0, -0.73, 1.27));
  block(0, 2.28, 1.03, 0.052, 5.26, 0.05, mat.iron);
  for (const side of [-1, 1]) {
    block(side * 1.97, 1.48, 1.55, 0.34, 4.88, 0.28);
    block(side * 1.97, 3.8, 1.55, 0.56, 0.21, 0.4, mat.darkStone);
    add(new THREE.ConeGeometry(0.31, 1.16, 5).translate(side * 1.97, 4.51, 1.55));
  }
  add(new THREE.CircleGeometry(0.98, 20).translate(0, 10.3, 0.78), mat.dark);
  add(new THREE.TorusGeometry(1.13, 0.25, 6, 24).translate(0, 10.3, 0.83), mat.darkStone);
  for (const x of [-2.84, 0, 2.84]) {
    add(arcade(2.84, 3.8, 0.91, 2.12, 0.94, 1.48).translate(x, 14.66, 0));
    block(x, 16.97, 0, 1.93, 0.21, 0.32, mat.wood);
    add(bellGeometry().translate(x, 16, 0), mat.iron);
  }
  block(0, 18.57, 0, 9.03, 0.31, 1.92, mat.darkStone);
  for (const x of [-4.1, -1.39, 1.39, 4.1]) {
    block(x, 19.01, 0, 0.55, 0.58, 0.59);
    add(new THREE.SphereGeometry(0.37, 8, 5).translate(x, 19.52, 0));
    add(new THREE.ConeGeometry(0.23, 0.88, 6).translate(x, 20.06, 0));
  }
}

/** Three shallow barrel vaults over the hammam. The skylight layout and
 * courtyard are illustrative, based on the exterior photo in the gallery. */
export function buildBaths(b: Builder, mat: Materials, o: OBB, base: number) {
  const frame = new THREE.Matrix4().makeRotationY(Math.atan2(o.ux, -o.un)).setPosition(o.cx, base, -o.cn);
  const add = (g: THREE.BufferGeometry, material: THREE.Material = mat.masonry) => b.add(g, material, frame);
  const roof = texturedMaterial("plaster", { albedo: [0.46, 0.39, 0.32], scale: 0.85 });
  const width = o.b * 2, court = 6.1, length = 2 * o.a - court;
  const front = o.a - court;
  add(new THREE.BoxGeometry(width, 7.18, length).translate(0, 0.17, -court / 2));
  // The long axis of each span runs across the building. Make a shallow
  // circular section with closed gables and the curved side facing up.
  const half = length / 6, rise = 0.86;
  const cap = new THREE.Shape();
  cap.moveTo(-half, 0);
  cap.lineTo(half, 0);
  cap.lineTo(half, 0.16);
  cap.absellipse(0, 0.16, half, rise, 0, Math.PI, false, 0);
  cap.closePath();
  const span = new THREE.ExtrudeGeometry(cap, { depth: width - 0.38, bevelEnabled: false, curveSegments: 9 })
    .translate(0, 0, 0.19 - width / 2).rotateY(Math.PI / 2);
  const star = new THREE.Shape();
  for (let k = 0; k < 16; k++) {
    const r = k % 2 ? 0.115 : 0.184, angle = k * Math.PI / 8;
    star[k ? "lineTo" : "moveTo"](r * Math.cos(angle), r * Math.sin(angle));
  }
  star.closePath();
  const light = new THREE.ShapeGeometry(star).rotateX(-Math.PI / 2);
  for (let i = 0; i < 3; i++) {
    const z = front - half * (1 + 2 * i);
    add(span.clone().translate(0, 3.71, z), roof);
    for (let k = -3; k <= 3; k++) {
      const x = k * 1.72;
      add(new THREE.CylinderGeometry(0.265, 0.39, 0.22, 10).translate(x, 4.78, z), mat.cream);
      add(light.clone().translate(x, 4.91, z), mat.dark);
    }
  }
  for (const end of [-o.a, front]) add(new THREE.BoxGeometry(width, 0.49, 0.43).translate(0, 3.93, end));
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.54, 7.3, 2 * o.a).translate(s * (o.b - 0.23), 0.54, 0));
    add(new THREE.BoxGeometry(0.62, 0.19, 2 * o.a).translate(s * (o.b - 0.23), 4.21, 0), roof);
  }
  // Open courtyard with three arches and a low boundary wall.
  for (const x of [-3.48, 0, 3.48]) {
    add(arcade(3.48, 4.59, 1.35, 2.95, 1.26, 0.49).translate(x, -1.32, front + 2.13), mat.brick);
    add(new THREE.BoxGeometry(1.44, 2.42, 0.12).translate(x, 1.28, front + 0.05), mat.dark);
  }
  add(new THREE.BoxGeometry(width, 3.8, 0.66).translate(0, -0.64, o.a - 0.32));
}
