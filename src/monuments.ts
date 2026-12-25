import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { orientedBox, OBB } from "./buildings";
import { BuildingData, Dem, elevation, surfaceHeight, Y_OFFSET } from "./data";
import { metricUV, texturedMaterial } from "./textures";
import { almocabar, buildAlmocabar, buildBaths, buildPadreJesus, buildSantaMaria, hipRoof } from "./architecture";
import { buildCasino, buildOldSocorro, buildSocorro, paveSocorro, socorroSquare } from "./socorro";
import { terrainSurface } from "./modern-geometry";
import { buildBullring, buildPortal, bullring } from "./bullring";
import { buildMarket, buildParador, buildTownHall } from "./parador";
import { createPuenteNuevo } from "./puente-nuevo";
import { stoneBridges } from "./bridge-site";
import { buildStoneBridge } from "./stone-bridges";
import { yieldToBrowser } from "./scheduling";

// Hand-built models for the main monuments. Where a monument stands on a Catastro footprint,
// the model uses that footprint (so it sits exactly where the real building is) and the generic
// building for it is removed (see `exclude`).

type Pt = [number, number];

export interface Monuments {
  group: THREE.Group;
  puenteNuevo: THREE.Group;
  /** True for a Catastro part (by its centroid) that a monument model replaces. */
  exclude(x: number, n: number): boolean;
  update(year: number, mappedWalls?: boolean): void;
}

/** Collects geometry per material, then merges it into one mesh per material. */
export class Builder {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(geo: THREE.BufferGeometry, mat: THREE.Material, m?: THREE.Matrix4) {
    let g = metricUV(geo);
    if (m) g = g.applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(k)) g.deleteAttribute(k);
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat)!.push(g);
  }
  /** Add geometry that already has world coordinates and metric UVs. */
  addRaw(geo: THREE.BufferGeometry, mat: THREE.Material) {
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat)!.push(geo);
  }
  build(): THREE.Group {
    const g = new THREE.Group();
    for (const [mat, geos] of this.parts) {
      const merged = mergeGeometries(geos.map((x) => (x.index ? x.toNonIndexed() : x)), false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
    }
    return g;
  }
}

const M = (x: number, y: number, z: number, rotY = 0, s: [number, number, number] = [1, 1, 1]) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY), new THREE.Vector3(...s));

/** Rotation about Y that turns local +X into the direction (ux, un) of the map. */
const yawOf = (ux: number, un: number) => Math.atan2(un, ux);

function centroid(pts: Pt[]): Pt {
  let x = 0;
  let n = 0;
  for (const p of pts) {
    x += p[0];
    n += p[1];
  }
  return [x / pts.length, n / pts.length];
}

function ringArea(pts: Pt[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return Math.abs(a / 2);
}

/** Vertical prism on a footprint, from y0 to y1 (world). */
function prism(pts: Pt[], y0: number, y1: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(pts.map(([x, n]) => new THREE.Vector2(x, n)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return g;
}

/** Gable roof (a prism with a triangular section) centred at the origin, ridge along local X. */
function gable(len: number, width: number, rise: number): THREE.BufferGeometry {
  const s = new THREE.Shape([new THREE.Vector2(-width / 2, 0), new THREE.Vector2(width / 2, 0), new THREE.Vector2(0, rise)]);
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false });
  g.translate(0, 0, -len / 2);
  g.rotateY(Math.PI / 2);
  return g;
}

/** A row of battlements (merlons) along local X, starting at the origin. */
function merlons(len: number, thick: number, size = 1.1, gap = 1.0): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const n = Math.max(1, Math.floor(len / (size + gap)));
  const step = len / n;
  for (let i = 0; i < n; i++) {
    const b = new THREE.BoxGeometry(size, 1.4, thick);
    b.translate(-len / 2 + step * (i + 0.5), 0.7, 0);
    out.push(b);
  }
  return out;
}

function box(w: number, h: number, d: number): THREE.BufferGeometry {
  const b = new THREE.BoxGeometry(w, h, d);
  b.translate(0, h / 2, 0);
  return b;
}

/** Grows a group upwards between two years and hides it outside [from, end). */
function timed(group: THREE.Group, base: number, from: number, to: number, end = 1e9) {
  const pivot = new THREE.Group();
  pivot.position.y = base;
  group.position.y -= base;
  pivot.add(group);
  return {
    pivot,
    update(year: number) {
      const t = to <= from ? (year >= from ? 1 : 0) : THREE.MathUtils.clamp((year - from) / (to - from), 0, 1);
      pivot.visible = t > 0 && year < end;
      pivot.scale.y = Math.max(t, 0.001);
    },
  };
}

export async function createMonuments(dem: Dem, data: BuildingData): Promise<Monuments> {
  // The monuments use many small extrusions. Yield between sites so network
  // completions, input and paints can run during scene construction.
  // Target colours (linear) chosen from photos of Ronda: warm sandstone, ochre rammed earth,
  // whitewash, light yellow arena sand.
  const mat = {
    stone: texturedMaterial("ashlar", { albedo: [0.55, 0.44, 0.3] }),
    darkStone: texturedMaterial("ashlar", { albedo: [0.4, 0.33, 0.24], scale: 0.7 }),
    masonry: texturedMaterial("masonry", { albedo: [0.5, 0.42, 0.3] }),
    rubble: texturedMaterial("rubble", { albedo: [0.47, 0.39, 0.28] }),
    tapial: texturedMaterial("tapial", { albedo: [0.52, 0.42, 0.29] }),
    brick: texturedMaterial("brick", { albedo: [0.46, 0.25, 0.14] }),
    white: texturedMaterial("plaster", { albedo: [0.82, 0.8, 0.74] }),
    cream: texturedMaterial("plaster", { albedo: [0.78, 0.68, 0.5] }),
    ochre: texturedMaterial("plaster", { albedo: [0.7, 0.52, 0.3] }),
    rose: texturedMaterial("plaster", { albedo: [0.72, 0.46, 0.34] }),
    tiles: texturedMaterial("roof", { albedo: [0.4, 0.2, 0.1], scale: 0.8 }),
    wood: texturedMaterial("wood", { albedo: [0.2, 0.11, 0.06] }),
    green: texturedMaterial("wood", { albedo: [0.07, 0.16, 0.1] }),
    paving: texturedMaterial("paving", { albedo: [0.56, 0.5, 0.41] }),
    dark: new THREE.MeshStandardMaterial({ color: 0x15110e, roughness: 1 }),
    road: texturedMaterial("cobble", { albedo: [0.32, 0.3, 0.27] }),
    iron: new THREE.MeshStandardMaterial({ color: 0x23201d, roughness: 0.6, metalness: 0.4 }),
  };

  // Lathe and ring pieces can face either way; draw both sides.
  for (const m of Object.values(mat)) m.side = THREE.DoubleSide;

  const ground = (x: number, n: number) => elevation(dem, x, n) - Y_OFFSET;
  const minGround = (pts: Pt[]) => Math.min(...pts.map(([x, n]) => ground(x, n)));
  const group = new THREE.Group();
  let schematicWall: THREE.Group;
  const updaters: Array<(y: number) => void> = [];
  const excluded = new Set<string>();
  const exclusionCircles: Array<[number, number, number]> = [];
  const key = (x: number, n: number) => `${x.toFixed(1)},${n.toFixed(1)}`;

  // Footprints of all Catastro parts with their centroid (same formula as buildings.ts).
  const footprints = data.parts.map((p) => {
    const flat = p[3][0];
    const pts: Pt[] = [];
    for (let k = 0; k < flat.length; k += 2) pts.push([flat[k] / 10, flat[k + 1] / 10]);
    const c = centroid(pts);
    return { pts, c, area: ringArea(pts) };
  });
  /** The largest Catastro part whose centroid is within r metres of a point. */
  const takePart = (x: number, n: number, r: number): Pt[] => {
    let best: (typeof footprints)[number] | null = null;
    for (const f of footprints) if (Math.hypot(f.c[0] - x, f.c[1] - n) < r && (!best || f.area > best.area)) best = f;
    if (!best) throw new Error(`no footprint near ${x},${n}`);
    excluded.add(key(best.c[0], best.c[1]));
    return best.pts;
  };

  /** All Catastro parts whose centroid is within r metres of a point, largest first. */
  const takeParts = (x: number, n: number, r: number): Pt[][] => {
    const found = footprints.filter((f) => Math.hypot(f.c[0] - x, f.c[1] - n) < r).sort((p, q) => q.area - p.area);
    for (const f of found) excluded.add(key(f.c[0], f.c[1]));
    return found.map((f) => f.pts);
  };

  const add = (b: Builder, base: number, from: number, to: number, end?: number) => {
    const t = timed(b.build(), base, from, to, end);
    group.add(t.pivot);
    updaters.push(t.update);
    return t.pivot;
  };

  // ---------------------------------------------------------------- Plaza de toros (1779–1785)
  await yieldToBrowser();
  {
    exclusionCircles.push([bullring.x, bullring.n, bullring.outer + 5]);
    const b = new Builder();
    const gmin = buildBullring(b, mat, ground);
    add(b, gmin - 3, 1779, 1785);
    const portal = buildPortal(new Builder(), mat, (x, n) => surfaceHeight(dem, x, n) - Y_OFFSET);
    group.add(portal.group);
    updaters.push(portal.update);
  }

  // ------------------------------------------------- Main mosque (c. 1000–1485) / Santa María
  await yieldToBrowser();
  {
    const fp = takePart(32, -363, 25);
    const obb = orientedBox(fp);
    const y0 = minGround(fp) - 2;
    const yawU = yawOf(obb.ux, obb.un);
    const plaza: Pt = [53, -448];
    // Corner of the box nearest the plaza: tower there.
    const corners: Pt[] = [];
    for (const su of [-1, 1]) for (const sv of [-1, 1]) corners.push([obb.cx + obb.ux * su * obb.a - obb.un * sv * obb.b, obb.cn + obb.un * su * obb.a + obb.ux * sv * obb.b]);
    corners.sort((p, q) => Math.hypot(p[0] - plaza[0], p[1] - plaza[1]) - Math.hypot(q[0] - plaza[0], q[1] - plaza[1]));
    const [tx, tn] = corners[0];
    const inward: Pt = [(obb.cx - tx) * 0.12, (obb.cn - tn) * 0.12];

    // Mosque: low lime walls, parallel tiled naves, an open courtyard and a minaret.
    const m = new Builder();
    m.add(prism(fp, y0, y0 + 9), mat.ochre);
    const naves = Math.max(3, Math.round((2 * obb.a) / 7));
    const nw = (2 * obb.a) / naves;
    const roofLen = 2 * obb.b * 0.62;
    for (let i = 0; i < naves; i++) {
      const su = -obb.a + nw * (i + 0.5);
      const sv = obb.b - roofLen / 2;
      const x = obb.cx + obb.ux * su - obb.un * sv;
      const n = obb.cn + obb.un * su + obb.ux * sv;
      // Ridge along the short axis (v): rotate local X onto v.
      m.add(gable(roofLen, nw + 0.4, 2.2), mat.tiles, M(x, y0 + 9, -n, yawOf(-obb.un, obb.ux)));
    }
    const minaret = M(tx + inward[0], y0, -(tn + inward[1]), yawU);
    m.add(box(5, 26, 5), mat.ochre, minaret);
    m.add(box(3.2, 4, 3.2).translate(0, 26, 0), mat.ochre, minaret);
    m.add(new THREE.ConeGeometry(2.3, 2.5, 4).rotateY(Math.PI / 4).translate(0, 31.2, 0), mat.tiles, minaret);
    for (const s of [-1, 1]) {
      m.add(box(1.0, 1.8, 0.3).translate(0, 21.5, s * 2.55), mat.dark, minaret);
      m.add(box(0.3, 1.8, 1.0).translate(s * 2.55, 21.5, 0), mat.dark, minaret);
    }
    add(m, y0, 1000, 1060, 1485);

    // The gallery is a second part of the same church in Catastro.
    const gallery = orientedBox(takePart(51, -404, 7));
    const ch = new Builder();
    const stone = texturedMaterial("sandstone", { albedo: [0.65, 0.54, 0.37], normalScale: 0.32, scale: 0.6 });
    ch.add(prism(fp, y0, y0 + 17), stone);
    buildSantaMaria(ch, mat, stone, gallery, y0 + 2);
    add(ch, y0, 1485, 1500).name = "Santa María la Mayor";
  }

  // ------------------------------------------------------------------ Arab baths (13th–14th c.)
  {
    const fp = takePart(280, -239, 15);
    const obb = orientedBox(fp);
    const y0 = minGround(fp) - 1;
    const b = new Builder();
    buildBaths(b, mat, obb, y0 + 2.68);
    add(b, y0, 1280, 1300).name = "Baños árabes";
  }

  // ------------------------------------------------- Iglesia del Espíritu Santo (1505), fortress-like
  {
    const fp = takePart(170, -670, 15);
    const obb = orientedBox(fp);
    const y0 = minGround(fp) - 2;
    const b = new Builder();
    b.add(prism(fp, y0, y0 + 15), mat.masonry);
    b.addRaw(metricUV(hipRoof(obb, y0 + 15, 0.32, 0.4)), mat.tiles);
    const t = M(obb.cx - obb.ux * (obb.a - 5), y0, -(obb.cn - obb.un * (obb.a - 5)), yawOf(obb.ux, obb.un));
    b.add(box(10, 25, 10), mat.masonry, t);
    for (const g of merlons(10, 10.4, 1.2, 1.2)) b.add(g.translate(0, 25, 0), mat.masonry, t);
    for (const s of [-1, 1]) b.add(box(0.5, 3, 1.4).translate(s * 5.05, 19, 0), mat.dark, t);
    add(b, y0, 1505, 1515);
  }

  // ----------------------------------------------------- Iglesia de Padre Jesús (15th–16th c.)
  {
    const fp = takePart(297, -58, 15);
    const obb = orientedBox(fp);
    const y0 = minGround(fp) - 2;
    const b = new Builder();
    b.add(prism(fp, y0, y0 + 13), mat.white);
    b.addRaw(metricUV(hipRoof(obb, y0 + 13, 0.4, 0.5)), mat.tiles);
    buildPadreJesus(b, mat, ground(287.42, -72.02));
    add(b, y0, 1500, 1520).name = "Padre Jesús";
  }

  // ---------------------------------------------------------------------------------- Bridges
  await yieldToBrowser();
  const puenteNuevo = createPuenteNuevo();
  {
    const nuevo = timed(puenteNuevo, 621 - Y_OFFSET, 1759, 1793);
    group.add(nuevo.pivot);
    updaters.push(nuevo.update);
    for (const site of stoneBridges) {
      const b = new Builder();
      const base = buildStoneBridge(b, mat, site, dem);
      add(b, base, site.from, site.open, site.end).name = site.name;
    }
  }

  // ------------------------------------------------------ Plaza de España and the cliff terrace
  if (dem.gorge) {
    // Only replace the ten hotel parts on this site. Without the optional
    // terrain correction keep the ordinary ground-following buildings.
    data.parts.forEach(([year, , , , use], i) => {
      if (year !== 1994 || use !== "4") return;
      const [x, n] = footprints[i].c;
      if (x > -108 && x < -26 && n > -28 && n < 33) excluded.add(key(x, n));
    });
    const plaza = ground(-47, 14), terrace = ground(-80, -32);
    await yieldToBrowser();
    const hall = new Builder();
    buildTownHall(hall, mat, plaza);
    add(hall, plaza, 1956, 1956).name = "Antiguo Ayuntamiento";
    const market = new Builder();
    buildMarket(market, mat, plaza);
    add(market, plaza, 1956, 1956, 1974).name = "Mercado de abastos";
    await yieldToBrowser();
    const hotel = new Builder();
    buildParador(hotel, mat, terrace, ground);
    add(hotel, terrace, 1994, 1994).name = "Parador de Ronda";
  }

  // ------------------------------------------------------------- City walls and Almocábar gate
  await yieldToBrowser();
  {
    const MEDINA: Pt[] = [[-20, -45], [-80, -60], [-130, -130], [-150, -230], [-140, -330], [-100, -430], [-50, -520], [10, -620], [70, -700], [107, -707.2], [122, -706], [160, -703], [210, -660], [205, -520], [175, -400], [165, -280], [180, -165], [110, -100], [50, -55]];
    const b = new Builder();
    let base = 1e9;
    for (let i = 0; i < MEDINA.length; i++) {
      const [x0, n0] = MEDINA[i];
      const [x1, n1] = MEDINA[(i + 1) % MEDINA.length];
      // The schematic medieval wall must not place a tower in the gorge beside Puente Nuevo.
      if (n0 > -180 || n1 > -180) continue;
      if (x0 === 107 && x1 === 122) continue; // Filled separately until the gate is built.
      const len = Math.hypot(x1 - x0, n1 - n0);
      const steps = Math.max(1, Math.ceil(len / 12));
      for (let k = 0; k < steps; k++) {
        const ax = x0 + ((x1 - x0) * k) / steps, an = n0 + ((n1 - n0) * k) / steps;
        const bx = x0 + ((x1 - x0) * (k + 1)) / steps, bn = n0 + ((n1 - n0) * (k + 1)) / steps;
        const ga = ground(ax, an);
        const gb = ground(bx, bn);
        if (Math.abs(ga - gb) > 10 || ground((ax + bx) / 2, (an + bn) / 2) < Math.min(ga, gb) - 6) continue;
        const g = Math.min(ga, gb);
        base = Math.min(base, g);
        const segLen = Math.hypot(bx - ax, bn - an) + 0.5;
        const m = M((ax + bx) / 2, g - 1.5, -(an + bn) / 2, yawOf(bx - ax, bn - an));
        b.add(box(segLen, 10.5, 2.4), mat.tapial, m);
        for (const mg of merlons(segLen, 0.8)) b.add(mg.translate(0, 10.5, 0.8), mat.tapial, m);
      }
      const tg = ground(x0, n0);
      if (x0 !== 122 && Math.abs(tg - ground(x1, n1)) < 25) {
        const m = M(x0, tg - 2, -n0, yawOf(x1 - x0, n1 - n0));
        b.add(box(7, 16, 7), mat.tapial, m);
        for (const mg of merlons(7, 7.4, 1.1, 0.9)) b.add(mg.translate(0, 16, 0), mat.tapial, m);
      }
    }
    schematicWall = add(b, base - 2, 880, 950);
    schematicWall.name = "Schematic medieval enclosure";

    const { x, n, yaw } = almocabar;
    const gy = ground(x, n) - 1.5;
    const early = new Builder();
    early.add(box(16, 10.5, 2.4), mat.tapial, M(x, gy, -n, yaw));
    add(early, gy, 880, 950, 1250);
    const gate = new Builder();
    buildAlmocabar(gate, mat, gy);
    add(gate, gy, 1250, 1270).name = "Puerta de Almocábar";
  }

  // ------------------------------------------------------------- Shared facade details
  const maxGround = (pts: Pt[]) => Math.max(...pts.map(([x, n]) => ground(x, n)));
  /** Matrix at (su, sv) in a box's frame: local X along the long side, local +Z towards -v. */
  const onBox = (o: OBB, su: number, sv: number, y: number, turn = 0) =>
    M(o.cx + o.ux * su - o.un * sv, y, -(o.cn + o.un * su + o.ux * sv), yawOf(o.ux, o.un) + turn);
  interface Face {
    /** World matrix: local X along the face, local +Z out of the building, local Y = world height. */
    m: THREE.Matrix4;
    /** Half width of the face. */
    half: number;
    /** Map point at the middle of the face, and the map direction of local +X. */
    at: Pt;
    dir: Pt;
  }
  /** A face of a box (a long side, or an end), on the side s = ±1. */
  const faceOf = (o: OBB, end: boolean, s: number): Face => {
    const su = end ? s * o.a : 0;
    const sv = end ? 0 : s * o.b;
    const turn = end ? (s * Math.PI) / 2 : s > 0 ? Math.PI : 0;
    const yaw = yawOf(o.ux, o.un) + turn;
    return {
      m: onBox(o, su, sv, 0, turn),
      half: end ? o.b : o.a,
      at: [o.cx + o.ux * su - o.un * sv, o.cn + o.un * su + o.ux * sv],
      dir: [Math.cos(yaw), Math.sin(yaw)],
    };
  };
  const allFaces = (o: OBB) => [faceOf(o, false, 1), faceOf(o, false, -1), faceOf(o, true, 1), faceOf(o, true, -1)];
  /** The face of a box that looks most directly at a point. */
  const faceTowards = (o: OBB, p: Pt, sidesOnly = false) => {
    const dx = p[0] - o.cx;
    const dn = p[1] - o.cn;
    const du = (dx * o.ux + dn * o.un) / o.a;
    const dv = (-dx * o.un + dn * o.ux) / o.b;
    return !sidesOnly && Math.abs(du) > Math.abs(dv) ? faceOf(o, true, Math.sign(du)) : faceOf(o, false, Math.sign(dv));
  };
  const along = (f: Face, x: number): Pt => [f.at[0] + f.dir[0] * x, f.at[1] + f.dir[1] * x];
  /** Matrix at a point along a face, `inset` metres inside the wall. */
  const onFace = (f: Face, x: number, y: number, inset = 0) => f.m.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, -inset));
  /** True if a map point is within `tol` metres of the footprint outline. */
  const nearEdge = (fp: Pt[], x: number, n: number, tol = 1.2) => {
    for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) {
      const [ax, an] = fp[j];
      const [bx, bn] = fp[i];
      const L2 = (bx - ax) ** 2 + (bn - an) ** 2 || 1;
      const t = THREE.MathUtils.clamp(((x - ax) * (bx - ax) + (n - an) * (bn - an)) / L2, 0, 1);
      if (Math.hypot(x - ax - t * (bx - ax), n - an - t * (bn - an)) < tol) return true;
    }
    return false;
  };
  interface WindowOpts {
    shutters?: THREE.Material;
    balcony?: boolean;
    frame?: THREE.Material;
  }
  /** A window: dark opening, sill and lintel, wooden shutters and an iron balcony if asked. */
  const windowAt = (b: Builder, m: THREE.Matrix4, w: number, h: number, o: WindowOpts = {}) => {
    b.add(box(w, h, 0.3).translate(0, 0, 0.02), mat.dark, m);
    const fr = o.frame ?? mat.stone;
    b.add(box(w + 0.5, 0.18, 0.42).translate(0, -0.18, 0.05), fr, m);
    b.add(box(w + 0.5, 0.3, 0.3).translate(0, h, 0.05), fr, m);
    if (o.shutters) for (const s of [-1, 1]) b.add(box(w / 2, h, 0.08).translate(s * (w * 0.75 + 0.05), 0, 0.2), o.shutters, m);
    if (o.balcony) {
      b.add(box(w + 0.9, 0.15, 0.8).translate(0, -0.15, 0.4), mat.stone, m);
      b.add(box(w + 0.9, 0.9, 0.05).translate(0, 0, 0.78), mat.iron, m);
    }
  };
  /**
   * Windows on every wall of a footprint: one per 3.6 m, one row per floor from the ground at
   * that spot up to `yTop`. Only where the box face lies on the real outline.
   */
  const windowRows = (b: Builder, o: OBB, fp: Pt[], yTop: number, floorH: number, opts: WindowOpts & { skip?: (f: Face, x: number) => boolean; tol?: number } = {}) => {
    for (const f of allFaces(o)) {
      const n = Math.floor((2 * f.half - 2) / 3.6);
      for (let i = 0; i < n; i++) {
        const x = -f.half + 1 + 3.6 * (i + 0.5) + (2 * f.half - 2 - 3.6 * n) / 2;
        const p = along(f, x);
        if (!nearEdge(fp, p[0], p[1], opts.tol) || opts.skip?.(f, x)) continue;
        const g = ground(p[0], p[1]);
        for (let k = 0; g + floorH * k + 3.2 < yTop - 0.4; k++) windowAt(b, onFace(f, x, g + floorH * k + 1.2), 1.1, 1.7, { ...opts, balcony: opts.balcony && k > 0 });
      }
    }
  };
  /** A stone doorway with a cornice and, if asked, a small pediment, at local x on a face. */
  const portal = (b: Builder, f: Face, x: number, w: number, h: number, pediment = true) => {
    const p = along(f, x);
    const m = onFace(f, x, ground(p[0], p[1]) - 0.3);
    b.add(box(w + 2, h + 1.6, 0.6).translate(0, 0, 0.1), mat.stone, m);
    b.add(box(w, h, 0.3).translate(0, 0, 0.55), mat.wood, m);
    b.add(box(w + 2.8, 0.5, 0.95).translate(0, h + 1.6, 0.1), mat.darkStone, m);
    if (pediment) b.add(gable(0.6, w + 2.6, 1.4).rotateY(-Math.PI / 2).translate(0, h + 2.1, 0.35), mat.stone, m);
    return m;
  };
  /** A small pyramid roof of tiles. */
  const pyramid = (w: number, h: number) => new THREE.ConeGeometry(w * 0.72, h, 4).rotateY(Math.PI / 4).translate(0, h / 2, 0);
  /** Openings on the four sides of a belfry or lookout, centred at local (0, y). */
  const fourSides = (b: Builder, m: THREE.Matrix4, half: number, y: number, w: number, h: number, pairs = false) => {
    for (const r of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      for (const k of pairs ? [-1, 1] : [0]) b.add(box(w, h, 0.3).translate(k * w * 1.3, y, half).applyMatrix4(new THREE.Matrix4().makeRotationY(r)), mat.dark, m);
    }
  };

  // -------------------------------------------------- Palacio de Mondragón (14th c., rebuilt 16th)
  await yieldToBrowser();
  {
    const fp = takePart(-80, -366, 10);
    const o = orientedBox(fp);
    const y0 = minGround(fp) - 1.5;
    const yTop = maxGround(fp) + 10;
    const b = new Builder();
    b.add(prism(fp, y0, yTop), mat.white);
    b.addRaw(metricUV(hipRoof(o, yTop, 0.3, 0.7)), mat.tiles);
    // Main facade on the square: Renaissance stone doorway between two Mudéjar brick towers
    // with small arcades at the top.
    const f = faceTowards(o, [-40, -345], true);
    const pm = portal(b, f, 0, 2.6, 4.2);
    windowAt(b, pm.clone().multiply(new THREE.Matrix4().makeTranslation(0, 6.8, 0)), 1.6, 2, { balcony: true });
    for (const s of [-1, 1]) {
      const tx = s * Math.min(f.half - 3, 9);
      const tm = onFace(f, tx, y0, 2.4);
      const h = yTop - y0 + 6;
      b.add(box(5.6, h, 5.6), mat.brick, tm);
      b.add(box(6.2, 0.4, 6.2).translate(0, h, 0), mat.stone, tm);
      fourSides(b, tm, 2.75, h - 3.4, 0.9, 2, true);
      b.add(pyramid(6.2, 2.6).translate(0, h + 0.4, 0), mat.tiles, tm);
    }
    windowRows(b, o, fp, yTop, 4.2, { shutters: mat.wood, balcony: true, skip: (g, x) => Math.hypot(g.at[0] - f.at[0], g.at[1] - f.at[1]) < 0.1 && Math.abs(x) < 12 });
    add(b, y0, 1314, 1330);
  }

  // ------------------------------------------------------- Casa del Rey Moro (house of 1709)
  {
    // The house and its wings: ochre-pink walls, wooden balconies, a lookout over the gorge.
    const parts = takeParts(138, -127, 16);
    const b = new Builder();
    let base = 1e9;
    parts.forEach((fp, i) => {
      const o = orientedBox(fp);
      const y0 = minGround(fp) - 1.5;
      base = Math.min(base, y0);
      const yTop = maxGround(fp) + (i === 0 ? 13.4 : 10.2);
      b.add(prism(fp, y0, yTop), i === 0 ? mat.rose : mat.cream);
      b.addRaw(metricUV(hipRoof(o, yTop, 0.4, 0.6)), mat.tiles);
      windowRows(b, o, fp, yTop, 3.2, { shutters: mat.wood, balcony: true, frame: mat.white });
      if (i === 0) {
        const t = onBox(o, o.a - 2.6, 0, yTop - 0.5);
        b.add(box(5, 4.5, 5), mat.rose, t);
        b.add(pyramid(5.6, 2.4).translate(0, 4.5, 0), mat.tiles, t);
        fourSides(b, t, 2.4, 2, 1.6, 1.8);
        portal(b, faceTowards(o, [110, -140]), 0, 2, 3.2, false);
      }
    });
    add(b, base, 1700, 1709);
  }

  // ---------------------------------------- Convento de Santo Domingo (1485), Gothic-Mudéjar church
  {
    const fp = takePart(48, -81, 8);
    const o = orientedBox(fp);
    const y0 = minGround(fp) - 1.5;
    const yTop = maxGround(fp) + 14;
    const b = new Builder();
    b.add(prism(fp, y0, yTop), mat.white);
    b.addRaw(metricUV(hipRoof(o, yTop, 0.42, 0.7)), mat.tiles);
    const f = faceTowards(o, [6, -26]);
    const gy = ground(...f.at) - 0.3;
    const fm = onFace(f, 0, gy);
    // Pointed stone doorway, a rose window and a brick bell gable (espadaña) over the front.
    b.add(box(5.4, 7.4, 0.7).translate(0, 0, 0.1), mat.stone, fm);
    const arch = new THREE.Shape();
    arch.moveTo(-1.5, 0);
    arch.lineTo(-1.5, 3.4);
    arch.absarc(1.3, 3.4, 2.8, Math.PI, Math.PI - 1.088, true);
    arch.absarc(-1.3, 3.4, 2.8, 1.088, 0, true);
    arch.lineTo(1.5, 0);
    arch.closePath();
    b.add(new THREE.ExtrudeGeometry(arch, { depth: 0.3, bevelEnabled: false }).translate(0, 0, 0.55), mat.wood, fm);
    b.add(new THREE.TorusGeometry(1.5, 0.3, 6, 24).translate(0, 10.5, 0.15), mat.stone, fm);
    b.add(new THREE.CircleGeometry(1.4, 24).translate(0, 10.5, 0.08), mat.dark, fm);
    const top = yTop - gy;
    b.add(box(7, 7.5, 1.2).translate(0, top, -1), mat.brick, fm);
    b.add(gable(1.2, 7.4, 1.6).rotateY(-Math.PI / 2).translate(0, top + 7.5, -1), mat.brick, fm);
    for (const k of [-1, 1]) b.add(box(1.6, 2.8, 1.4).translate(k * 1.7, top + 2.8, -1), mat.dark, fm);
    b.add(box(1.3, 2.2, 1.4).translate(0, top + 5.2, -1), mat.dark, fm);
    // Buttresses and tall windows along the long sides.
    for (const s of [-1, 1]) {
      const side = faceOf(o, false, s);
      for (let x = -side.half + 3; x <= side.half - 3; x += 6) {
        const p = along(side, x);
        if (!nearEdge(fp, ...p, 1.5)) continue;
        b.add(box(1.4, yTop - 2 - y0, 1.6).translate(x, y0, 0.6), mat.stone, side.m);
        const q = along(side, x + 3);
        if (x + 3 < side.half - 2 && nearEdge(fp, ...q, 1.5)) windowAt(b, onFace(side, x + 3, yTop - 7), 1, 3.2);
      }
    }
    add(b, y0, 1485, 1505);
  }

  // ------------------------------------------------------------- Railway station (1891)
  await yieldToBrowser();
  {
    const fp = takePart(395, 912, 6);
    const o = orientedBox(fp);
    const y0 = minGround(fp) - 1;
    const gy = ground(o.cx, o.cn);
    const yTop = maxGround(fp) + 9;
    const b = new Builder();
    b.add(prism(fp, y0, yTop), mat.cream);
    b.addRaw(metricUV(hipRoof(o, yTop, 0.3, 0.9)), mat.tiles);
    // Brick corner pilasters, string course and cornice.
    for (const su of [-1, 1]) for (const sv of [-1, 1]) if (nearEdge(fp, o.cx + o.ux * su * o.a - o.un * sv * o.b, o.cn + o.un * su * o.a + o.ux * sv * o.b, 2)) b.add(box(1.1, yTop - y0, 1.1), mat.brick, onBox(o, su * (o.a - 0.45), sv * (o.b - 0.45), y0));
    for (const f of allFaces(o)) {
      b.add(box(2 * f.half + 0.4, 0.6, 0.5).translate(0, yTop - 0.9, 0), mat.brick, f.m);
      b.add(box(2 * f.half + 0.2, 0.3, 0.3).translate(0, gy + 4.1, 0), mat.brick, f.m);
    }
    windowRows(b, o, fp, yTop, 4.4, { shutters: mat.green, frame: mat.brick, tol: 3 });
    // Platform and a canopy on cast-iron columns on the side of the tracks.
    const f = faceTowards(o, [412, 850], true);
    const L = 2 * f.half + 8;
    const pm = onFace(f, 0, ground(...f.at));
    b.add(box(L, 0.9, 7).translate(0, -0.6, 3.5), mat.paving, pm);
    for (let x = -L / 2 + 1; x <= L / 2 - 1; x += 4) b.add(new THREE.CylinderGeometry(0.12, 0.16, 4.2, 8).translate(x, 2.1, 5.6), mat.iron, pm);
    b.add(box(L, 0.25, 6.6).applyMatrix4(new THREE.Matrix4().makeRotationX(0.06)).translate(0, 4.2, 3.2), mat.wood, pm);
    add(b, y0, 1890, 1891);
  }

  // ------------------------------------------------------------------------- Plaza del Socorro
  await yieldToBrowser();
  {
    const square = new Builder();
    const grid = dem.gorge ?? dem;
    const level = (x: number, n: number) => surfaceHeight(dem, x, n) - Y_OFFSET;
    updaters.push(paveSocorro(square, terrainSurface(socorroSquare, level, grid.cell, grid.size, 0.086)));
    const paving = add(square, minGround(socorroSquare), 1850, 1851);
    paving.name = "Plaza del Socorro";
    paving.traverse(part => { part.castShadow = false; });
    const fp = takePart(48, 247, 6);
    const base = ground(34.7, 237.4);
    const old = new Builder();
    buildOldSocorro(old, mat, base);
    add(old, base - 2, 1706, 1709, 1936).name = "Antigua iglesia del Socorro";
    const casino = new Builder();
    buildCasino(casino, mat, ground(0.3, 268.95));
    add(casino, ground(0.3, 268.95), 1918, 1918).name = "Círculo de Artistas";
    await yieldToBrowser();
    const rebuilt = new Builder();
    rebuilt.add(prism(fp, minGround(fp) - 1.5, base + 11.1), mat.white);
    buildSocorro(rebuilt, mat, base);
    add(rebuilt, base - 2, 1950, 1956).name = "Iglesia del Socorro";
  }

  // ------------------------------------------------------------------------- Alcazaba (to 1812)
  {
    // Approximate enclosure on the crest. The west flank falls almost
    // 30 m over the old rectangular footprint. Follow the ridge instead.
    const crest: Pt[] = [[54, -575], [110, -575], [113, -600], [100, -621], [76, -619], [61, -602]];
    const b = new Builder();
    const top = ground(70, -600) + 12;
    let foot = top;
    for (const [x, n] of crest) {
      for (const dx of [-5, 0, 5]) for (const dn of [-5, 0, 5]) {
        foot = Math.min(foot, ground(x + dx, n + dn) - 2);
      }
    }
    const tower = (x: number, n: number, width: number, extra: number, yaw: number) => {
      const height = top + extra - foot;
      const m = M(x, foot, -n, yaw);
      b.add(box(width, height, width), mat.tapial, m);
      for (const side of [-1, 1]) {
        const offset = side * (width - 0.82) / 2;
        for (const mg of merlons(width, 0.82)) b.add(mg.translate(0, height, offset), mat.tapial, m);
        for (const mg of merlons(width - 2, 0.82)) b.add(mg.rotateY(Math.PI / 2).translate(offset, height, 0), mat.tapial, m);
      }
    };
    for (let i = 0; i < crest.length; i++) {
      const [x, n] = crest[i], [nextX, nextN] = crest[(i + 1) % crest.length];
      const length = Math.hypot(nextX - x, nextN - n);
      const yaw = yawOf(nextX - x, nextN - n);
      const m = M((x + nextX) / 2, foot, -(n + nextN) / 2, yaw);
      b.add(box(length, top - foot, 2.7), mat.tapial, m);
      for (const mg of merlons(length - 6, 0.86)) b.add(mg.translate(0, top - foot, 0.91), mat.tapial, m);
      tower(x, n, 7.4, i % 2 === 0 ? 4 : 3, yaw);
    }
    tower(81, -591, 14, 11, 0);
    add(b, foot, 950, 1050, 1812).name = "Alcazaba";
  }

  return {
    group, puenteNuevo,
    exclude(x, n) {
      if (excluded.has(key(x, n))) return true;
      for (const [cx, cn, r] of exclusionCircles) if (Math.hypot(x - cx, n - cn) < r) return true;
      return false;
    },
    update(year, mappedWalls = false) {
      for (const u of updaters) u(year);
      // Replace only the present-day reconstruction, after the mapped layer is ready.
      if (year >= 2022 && mappedWalls) schematicWall.visible = false;
    },
  };
}
