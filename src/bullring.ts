import * as THREE from "three";
import type { Builder } from "./monuments";
import { metricUV, texturedMaterial } from "./textures";
import { bridge } from "./bridge-site";

type Materials = Record<"stone" | "darkStone" | "white" | "cream" | "iron" | "wood" | "green", THREE.Material>;

// Catastro and OSM 199092230. The two bearings are estimates from the axis
// towards Puente Nuevo described by the RMR and the present roof in PNOA.
const x = -98, n = 158, outer = 41;
const original = Math.atan2(-bridge.z - n, bridge.x - x);
const relocated = 25 * Math.PI / 180;
export const bullring = { x, n, outer };

/** Approximate Maestranza, based on the two gallery photographs. */
export function buildBullring(b: Builder, mat: Materials, ground: (x: number, n: number) => number) {
  const arena = 33, arcade = 35.6;
  const bays = 68, steps = bays * 2;
  let low = Infinity, high = -Infinity;
  for (let r = 0; r <= outer; r += 4) {
    for (let a = 0; a < Math.PI * 2; a += 0.15) {
      const y = ground(x + Math.cos(a) * r, n + Math.sin(a) * r);
      low = Math.min(low, y);
      high = Math.max(high, y);
    }
  }
  const y = high + 0.2;
  const origin = new THREE.Matrix4().makeTranslation(x, y, -n);
  const add = (g: THREE.BufferGeometry, material: THREE.Material) => b.add(g, material, origin);
  const turn = (profile: number[][], material: THREE.Material) => {
    const points = profile.map(([r, h]) => new THREE.Vector2(r, h));
    const geo = new THREE.LatheGeometry(points, steps);
    // Carry a single continuous UV around the wall. Planar projections
    // change direction at 45 degrees and produce vertical streaks here.
    const uv = geo.attributes.uv, lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + points[i - 1].distanceTo(points[i]));
    const width = Math.PI * 2 * points[0].x;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * width, lengths[i % points.length]);
    b.addRaw(geo.applyMatrix4(origin), material);
  };
  // Limewashed wall, stone footing and projecting eaves.
  turn([[outer + 0.12, low - y - 3], [outer + 0.12, 0.42], [outer, 0.52]], mat.darkStone);
  // The gallery has a separate inner wall. Cast from the back of the
  // outer shell to avoid self-shadow stripes at grazing angles.
  const outside = mat.white.clone();
  outside.side = THREE.FrontSide;
  turn([[outer, 0.4], [outer, 9.56]], outside);
  turn([[outer, 9.27], [41.27, 9.42], [41.27, 9.6], [41.55, 9.7]], mat.cream);
  // Wrap the roof continuously, with clay tile courses running down the slope.
  const roof = texturedMaterial("roof", { albedo: [0.275, 0.194, 0.149], scale: 0.8 });
  roof.side = THREE.DoubleSide;
  turn([[41.6, 9.7], [38, 10.81], [arcade - 0.3, 10.31]], roof);

  const sand = texturedMaterial("gravel", { albedo: [0.69, 0.492, 0.283], scale: 0.82, normalScale: 0.21 });
  sand.onBeforeCompile = shader => {
    // Mix two scales of the same aggregate to break up repeating gravel on the sand.
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
      vec3 grain = texture2D(map, vMapUv).rgb;
      vec3 patches = texture2D(map, mat2(0.064, -0.048, 0.048, 0.064) * vMapUv).rgb;
      float r = length(vMapUv) * 2.46;
      float worn = smoothstep(20.0, 32.0, r) * (0.17 + 0.04 * sin(4.0 * r + patches.r * 4.0));
      diffuseColor.rgb *= mix(mix(grain, patches, 0.43), vec3(0.382, 0.256, 0.146), 0.35) * (1.04 - worn);`);
  };
  add(new THREE.CircleGeometry(arena, steps).rotateX(-Math.PI / 2).translate(0, 0.05, 0), sand);
  // A narrow passage separates the timber barrier from the gallery wall.
  turn([[arena, 0], [arena, 1.39], [arena + 0.13, 1.39], [arena + 0.13, 0]], mat.green);
  turn([[arena, 0.11], [35, 0.11], [35, 1.6], [arcade, 1.6]], mat.darkStone);
  turn([[34.9, 1.49], [34.9, 1.67], [arcade, 1.67]], mat.stone);
  turn([[arena, 1.3], [arena, 1.41], [arena + 0.14, 1.41]], mat.wood);

  // The arch springs from a narrow capital. Leave the full space between
  // shafts open, so the galleries have depth and admit real shadows.
  const half = arcade * Math.tan(Math.PI / bays);
  for (const [lo, hi] of [[1.6, 6.08], [6.08, 10.32]]) {
    const radius = half - 0.18, rise = 1.04, spring = hi - rise - 0.41;
    const spandrel = new THREE.Shape();
    spandrel.moveTo(-half, spring);
    spandrel.lineTo(-radius, spring);
    spandrel.absellipse(0, spring, radius, rise, Math.PI, 0, true, 0);
    spandrel.lineTo(half, spring);
    spandrel.lineTo(half, hi);
    spandrel.lineTo(-half, hi);
    spandrel.closePath();
    const arch = metricUV(new THREE.ExtrudeGeometry(spandrel, { depth: 0.48, bevelEnabled: false, curveSegments: 5 }));
    const shaft = new THREE.CylinderGeometry(0.16, 0.21, spring - lo, 8, 1, true).translate(0, (lo + spring) / 2, 0);
    const capital = new THREE.CylinderGeometry(0.31, 0.18, 0.22, 8, 1, true).translate(0, spring - 0.1, 0);
    const base = new THREE.BoxGeometry(0.48, 0.45, 0.48).translate(0, lo + 0.2, 0);
    for (let i = 0; i < bays; i++) {
      const angle = i * 2 * Math.PI / bays;
      const place = new THREE.Matrix4().makeRotationY(angle + Math.PI / bays).setPosition(
        x + Math.sin(angle + Math.PI / bays) * (arcade - 0.19), y, -n + Math.cos(angle + Math.PI / bays) * (arcade - 0.19));
      b.addRaw(arch.clone().applyMatrix4(place), mat.cream);
      for (const piece of [shaft, capital, base]) add(piece.clone().translate(0, 0, arcade).rotateY(angle), mat.cream);
    }
    turn([[arcade - 0.37, hi - 0.27], [arcade - 0.37, hi], [arcade + 0.48, hi]], mat.stone);
    turn([[arcade - 0.26, lo], [outer - 0.53, lo], [outer - 0.53, hi]], mat.darkStone);
    const benches: number[][] = [];
    for (let i = 0; i < 5; i++) {
      const r = 36.45 + i * 0.8;
      benches.push([r, lo + 0.32 * i], [r, lo + 0.32 * (i + 1)], [r + 0.8, lo + 0.32 * (i + 1)]);
    }
    turn(benches, mat.cream);
  }
  for (let i = 0; i < bays; i++) {
    const a = i * 2 * Math.PI / bays;
    add(new THREE.BoxGeometry(0.25, 1.58, 0.28).translate(0, 0.81, arena).rotateY(a), mat.darkStone);
    add(new THREE.CylinderGeometry(0.055, 0.13, 0.42, 6).translate(0, 10.52, arcade).rotateY(a), mat.cream);
    // Stagger the vents, leaving clearance for both positions of the portal.
    if (i % 2 || [original, relocated].some(angle => Math.sin(a - angle) > 0.993)) continue;
    const upper = i % 4 === 0, h = upper ? 8.31 : 4.76;
    const radial = (g: THREE.BufferGeometry) => g.translate(0, h, outer + 0.022).rotateY(a);
    add(radial(new THREE.PlaneGeometry(0.73, 1.12)), mat.iron);
    add(radial(new THREE.BoxGeometry(0.97, 0.1, 0.29).translate(0, -0.59, 0)), mat.cream);
  }
  return low;
}

/** Juan de Lamas's sandstone portal. Local +Z faces the street. */
export function buildPortal(b: Builder, mat: Materials, ground: (x: number, n: number) => number) {
  const cutStone = texturedMaterial("sandstone", { albedo: [0.575, 0.444, 0.309], normalScale: 0.35 });
  const gate = (geo: THREE.BufferGeometry, m: THREE.Material = cutStone) => b.add(geo, m);
  const block = (w: number, h: number, d: number, u: number, v: number, depth: number, m: THREE.Material = cutStone) =>
    gate(new THREE.BoxGeometry(w, h, d).translate(u, v, depth), m);
  // Recess the doors in the arch, behind the stone jambs.
  const surround = new THREE.Shape();
  surround.moveTo(-3.82, -0.65);
  surround.lineTo(-1.48, -0.65);
  surround.lineTo(-1.48, 3.12);
  surround.absellipse(0, 3.12, 1.48, 1.16, Math.PI, 0, true, 0);
  surround.lineTo(1.48, -0.65);
  surround.lineTo(3.82, -0.65);
  surround.lineTo(3.82, 10.73);
  surround.lineTo(-3.82, 10.73);
  surround.closePath();
  gate(new THREE.ExtrudeGeometry(surround, { depth: 1.1, bevelEnabled: false }).translate(0, 0, -0.7));
  const door = new THREE.Shape();
  door.moveTo(-1.48, -0.2);
  door.lineTo(-1.48, 3.12);
  door.absellipse(0, 3.12, 1.48, 1.16, Math.PI, 0, true, 0);
  door.lineTo(1.48, -0.2);
  door.closePath();
  gate(new THREE.ShapeGeometry(door).translate(0, 0, 0.17), mat.wood);
  block(0.036, 4.28, 0.04, 0, 2.14, 0.2, mat.iron);
  block(1.8, 2.6, 0.04, 0, 7.84, 0.43, mat.wood);
  block(2.5, 0.26, 0.4, 0, 9.15, 0.53);
  for (const side of [-1, 1]) {
    const u = side * 3.01;
    for (let i = 0; i < 4; i++) block(1.29, 0.057, 0.05, side * 0.744, 0.49 + i * 0.86, 0.204, mat.iron);
    block(1.28, 2.06, 1.33, u, 0.43, 0.65, mat.darkStone);
    block(1.4, 0.22, 1.45, u, 1.46, 0.65);
    gate(new THREE.CylinderGeometry(0.37, 0.48, 6.9, 12).translate(u, 4.95, 0.87));
    for (const h of [1.61, 1.78, 8.23, 8.49]) gate(new THREE.CylinderGeometry(0.54, 0.56, 0.114, 12).translate(u, h, 0.87));
    gate(new THREE.CylinderGeometry(0.64, 0.37, 0.4, 12).translate(u, 8.48, 0.87));
    block(1.34, 1.58, 1.3, u, 9.45, 0.68);
    block(1.54, 0.12, 1.44, u, 8.75, 0.68, mat.cream);
    block(3.16, 0.36, 1.84, side * 2.54, 10.54, 0.67);
    block(3.01, 0.14, 1.71, side * 2.54, 10.23, 0.67);
    block(0.36, 4.6, 0.36, side * 1.68, 2.3, 0.5, mat.cream);
    block(0.59, 0.23, 0.49, side * 1.65, 3.13, 0.54);
    block(0.53, 1.19, 0.5, side * 1.68, 5.25, 0.53);
    gate(new THREE.BoxGeometry(0.08, 1.35, 0.08).rotateX(Math.PI / 4).translate(side * 1.47, 5.61, 1.11), mat.iron);
    block(0.25, 2.55, 0.48, side * 1.12, 7.79, 0.51, mat.cream);
    const wing = new THREE.Shape([new THREE.Vector2(side * 4, 10.72), new THREE.Vector2(side * 0.79, 12.57),
      new THREE.Vector2(side * 0.79, 10.72)]);
    gate(new THREE.ExtrudeGeometry(wing, { depth: 1.3, bevelEnabled: false }).translate(0, 0, -0.08));
    gate(new THREE.BoxGeometry(3.85, 0.21, 1.56).rotateZ(-side * 0.524).translate(side * 2.4, 11.7, 0.6), mat.cream);
  }
  block(4.19, 0.16, 0.38, 0, 4.67, 0.48);
  block(0.43, 0.47, 0.41, 0, 4.54, 0.49, mat.cream);
  block(4.11, 0.21, 0.41, 0, 9.58, 0.49, mat.cream);
  block(1.6, 1.12, 0.66, 0, 11.1, 0.21);
  gate(new THREE.SphereGeometry(0.74, 12, 8).scale(1, 1.22, 0.48).translate(0, 11.46, 0.72));
  gate(new THREE.TorusGeometry(0.61, 0.069, 5, 16).scale(1, 1.17, 1).translate(0, 11.46, 0.94));
  gate(new THREE.CylinderGeometry(0.21, 0.48, 0.52, 8).translate(0, 12.4, 0.67));
  block(4.94, 0.31, 1.55, 0, 6.4, 1.06);
  block(4.76, 0.25, 1.18, 0, 6.12, 0.84);
  for (const h of [6.62, 7.51]) block(4.82, 0.065, 0.072, 0, h, 1.77, mat.iron);
  for (let i = -6; i <= 6; i++) {
    block(0.044, 0.99, 0.044, i * 0.4, 7.02, 1.77, mat.iron);
    if (i < 6) gate(new THREE.TorusGeometry(0.18, 0.018, 4, 10).scale(1, 2.05, 1)
      .translate(i * 0.4 + 0.2, 7.06, 1.77), mat.iron);
  }
  for (const i of [-1, 1]) {
    block(0.072, 0.065, 1.36, 2.38 * i, 7.51, 1.1, mat.iron);
    for (const d of [0.76, 1.1, 1.44]) block(0.045, 0.99, 0.045, i * 2.38, 7.02, d, mat.iron);
  }

  const group = b.build();
  group.name = "Portada de la Maestranza";
  const site = (angle: number) => {
    const u = x + outer * Math.cos(angle), v = n + outer * Math.sin(angle);
    return { position: new THREE.Vector3(u, ground(u, v), -v), yaw: Math.PI / 2 + angle };
  };
  const oldStreet = site(original), newStreet = site(relocated);
  function update(year: number) {
    group.visible = year >= 1788;
    const pose = year >= 1923 ? newStreet : oldStreet;
    group.position.copy(pose.position);
    group.rotation.y = pose.yaw;
  }
  return { group, update };
}
