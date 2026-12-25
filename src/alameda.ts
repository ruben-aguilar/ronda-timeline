import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Dem, surfaceHeight, Y_OFFSET } from "./data";
import { masonryWall, terrainSurface } from "./modern-geometry";
import type { LabelDef } from "./landmarks";
import { metricUV, texturedMaterial, treeBark } from "./textures";
import { createCanopy } from "./trees";

// Alameda del Tajo (park, 1806) and the cliff-edge walks next to it: paved avenues, lamp posts,
// benches, a stone balustrade along the Paseo de los Ingleses and the Paseo de Blas Infante, the
// balcony that hangs over the cliff and the iron gazebo of the lookout.
// Outlines from OpenStreetMap (scripts/fetch_alameda.py).

type Pt = [number, number];

interface AlamedaData {
  park: Pt[];
  avenues: Pt[][];
  ingleses: Pt[];
  blasInfante: Pt[];
  aldehuela: Pt;
}

export interface Alameda {
  group: THREE.Group;
  labels: LabelDef[];
  readonly open: boolean;
  balconyHeight(x: number, n: number): number;
  covers(x: number, n: number): boolean;
  update(year: number, camera: THREE.Camera, detail: boolean): boolean;
}

function inside(x: number, n: number, poly: Pt[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, ni] = poly[i];
    const [xj, nj] = poly[j];
    if (ni > n !== nj > n && x < ((xj - xi) * (n - ni)) / (nj - ni) + xi) c = !c;
  }
  return c;
}

/** The shaded walk is visible under the tall crowns. Fork the trunk into
 * tapering limbs before it enters the foliage. One mesh serves the whole row. */
function planeTreeTrunk() {
  const up = new THREE.Vector3(0, 1, 0);
  const parts: THREE.BufferGeometry[] = [];
  function branch(a: THREE.Vector3, b: THREE.Vector3, base: number, tip: number) {
    const direction = b.clone().sub(a);
    const middle = a.clone().lerp(b, 0.5);
    const len = direction.length() + tip;
    const stem = new THREE.CylinderGeometry(tip, base, len, base > 0.25 ? 10 : 6, 2, true);
    const { position, uv } = stem.attributes;
    for (let i = 0; i < position.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      // Shallow grooves continue up the trunk. Keep a continuous texture
      // around the circumference, including the join at u = 0/1.
      const scale = 1 + 0.094 * Math.sin(u * 8 * Math.PI + 1.8 * v);
      position.setX(i, position.getX(i) * scale + Math.sin(v * Math.PI) * len * 0.052);
      position.setZ(i, position.getZ(i) * scale);
      uv.setXY(i, u * 1.5, v * len);
    }
    stem.computeVertexNormals();
    parts.push(stem.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, direction.normalize()))
      .translate(middle.x, middle.y, middle.z));
  }
  branch(new THREE.Vector3(0, -0.26, 0), new THREE.Vector3(-0.04, 0.58, 0.03), 0.51, 0.33);
  branch(new THREE.Vector3(-0.04, 0.42, 0.03), new THREE.Vector3(0.08, 4.95, -0.02), 0.34, 0.14);
  for (let i = 0; i < 5; i++) {
    const angle = i * 2.4;
    const along = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    const start = new THREE.Vector3(0.21, 2.18 + i * 0.37, 0);
    const fork = start.clone().addScaledVector(along, 0.91 + 0.3 * Math.sin(i)).addScaledVector(up, 1.07 + 0.25 * Math.cos(i));
    branch(start, fork, 0.203, 0.125);
    for (const side of [-1, 1]) {
      const direction = along.clone().applyAxisAngle(up, side * (0.49 + 0.2 * Math.sin(i)));
      branch(fork, fork.clone().addScaledVector(direction, 1.4 + 0.42 * Math.sin(i * 5)).addScaledVector(up, 1.95 + side * 0.54), 0.123, 0.041);
    }
  }
  const result = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return result;
}

/** Points every `step` metres along a polyline, with the direction at each point. */
function along(line: Pt[], step: number): Array<{ x: number; n: number; dx: number; dn: number }> {
  const out: Array<{ x: number; n: number; dx: number; dn: number }> = [];
  let carry = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const [x0, n0] = line[i];
    const [x1, n1] = line[i + 1];
    const len = Math.hypot(x1 - x0, n1 - n0);
    if (len < 1e-3) continue;
    const dx = (x1 - x0) / len;
    const dn = (n1 - n0) / len;
    for (let s = carry; s < len; s += step) out.push({ x: x0 + dx * s, n: n0 + dn * s, dx, dn });
    carry = (carry - len) % step;
    if (carry < 0) carry += step;
  }
  return out;
}

export async function createAlameda(dem: Dem): Promise<Alameda> {
  const data: AlamedaData = await (await fetch("data/alameda.json")).json();
  const ground = (x: number, n: number) => surfaceHeight(dem, x, n) - Y_OFFSET;
  const cx = data.park.reduce((s, q) => s + q[0], 0) / data.park.length;
  const cn = data.park.reduce((s, q) => s + q[1], 0) / data.park.length;
  const xs = data.park.map((p) => p[0]);
  const ns = data.park.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), n0 = Math.min(...ns), n1 = Math.max(...ns);
  const covers = (x: number, n: number) => x >= x0 && x <= x1 && n >= n0 && n <= n1
    && inside(x, n, data.park) && ground(x, n) >= 715 - Y_OFFSET;
  // The OSM park boundary includes the escarpment. Keep furniture on the
  // walking surface, including the full footprint of the bench or trunk.
  function onLevelGround(x: number, n: number) {
    return covers(x, n)
      && Math.abs(ground(x + 1, n) - ground(x - 1, n)) < 0.68
      && Math.abs(ground(x, n + 1) - ground(x, n - 1)) < 0.68;
  }
  const labels: LabelDef[] = [];
  const mat = {
    paving: texturedMaterial("paving", { albedo: [0.54, 0.49, 0.42], normalScale: 0.48, scale: 0.63 }),
    planted: texturedMaterial("gravel", { albedo: [0.119, 0.14, 0.056], normalScale: 0.73, scale: 1.7 }),
    stone: texturedMaterial("sandstone", { albedo: [0.62, 0.55, 0.45], scale: 0.5 }),
    white: texturedMaterial("plaster", { albedo: [0.8, 0.78, 0.72] }),
    iron: new THREE.MeshStandardMaterial({ color: 0x1e2421, roughness: 0.5, metalness: 0.5 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x5a3b22, roughness: 0.8 }),
    lamp: new THREE.MeshStandardMaterial({ color: 0xfff2c8, emissive: 0x6b5a30, roughness: 0.4 }),
  };
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const put = (g: THREE.BufferGeometry, m: THREE.Material) => {
    const geo = metricUV(g);
    for (const k of Object.keys(geo.attributes)) if (!["position", "normal", "uv"].includes(k)) geo.deleteAttribute(k);
    if (!parts.has(m)) parts.set(m, []);
    parts.get(m)!.push(geo);
  };
  const place = (g: THREE.BufferGeometry, x: number, y: number, n: number, yaw = 0) =>
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, -n), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1)));

  function inset(path: Pt[], offset: number, trim: number): Pt[] {
    const [x, n] = path[0], end = path.at(-1)!;
    const length = Math.hypot(end[0] - x, end[1] - n);
    const dx = (end[0] - x) / length, dn = (end[1] - n) / length;
    return [[x + dx * trim - dn * offset, n + dn * trim + dx * offset],
      [end[0] - dx * trim - dn * offset, end[1] - dn * trim + dx * offset]];
  }

  // Stop the paving on the line of the balustrade. The park outline also
  // includes the rock face. On the coarser fallback DEM the ledge is narrower.
  const grid = dem.gorge ?? dem;
  const terrace = inset([data.park[2], data.park[13]], dem.gorge ? 4.6 : 19, 0);
  const pavement: Pt[] = [[-277, 278], ...terrace, ...data.park.slice(14, -1)];
  put(terrainSurface(pavement, ground, grid.cell, grid.size, 0.065), mat.paving);

  const spots: Pt[] = [];
  const shrubs: Pt[] = [];
  const plant = (x: number, n: number) => {
    if (onLevelGround(x, n) && !spots.some(([a, b]) => (x - a) ** 2 + (n - b) ** 2 < 36)) spots.push([x, n]);
  };
  // The five OSM walks fan out towards the cliff. Inset the four beds
  // between them, leaving a break for the northern cross-path. Widths,
  // planting and seats are estimates from the 2025 aerial photograph.
  for (let i = 1; i < data.avenues.length; i++) {
    const a = data.avenues[i - 1], b = data.avenues[i];
    const spans = i === 1 ? [[a.slice(0, 4), b.slice(0, 2)], [a.slice(3), b.slice(1)]] : [[a, b]];
    for (const [top, bottom] of spans) {
      const [nw, ne] = inset(top, i === 3 ? -4.8 : -3.1, 4.6);
      const [sw, se] = inset(bottom, i === 2 ? 4.8 : 3.1, 4.6);
      const outline = [nw, sw, se, ne];
      put(terrainSurface(outline, ground, grid.cell, grid.size, 0.15), mat.planted);
      put(masonryWall([...outline, nw], ground, 0.27, 0.19), mat.stone);
      const mid = (p: Pt, q: Pt, t: number): Pt => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      for (const t of i === 1 ? [0.5] : [0.17, 0.83]) {
        const row = [mid(nw, sw, t), mid(ne, se, t)];
        for (const { x, n } of along(inset(row, 0, 2.7), 8.85)) plant(x, n);
      }
      for (const t of [0.21, 0.79]) {
        const hedge = [mid(nw, sw, t), mid(ne, se, t)];
        for (const { x, n } of along(inset(hedge, 0, 1.2), 1.48)) shrubs.push([x, n]);
      }
    }
  }
  // Northern garden and the two rows beside the cliff-top promenade.
  for (const row of [
    [[-237, 280], [-133, 340]], [[-249, 292], [-146, 353]],
    [[-257, 269], [-174, 160]], [[-269, 262], [-192, 158]],
  ] as Pt[][]) {
    for (const { x, n } of along(row, 9.3)) {
      if (Math.hypot(x + 220, n - 298) > 9) plant(x, n);
    }
  }

  // Put furniture at the sides of the central avenue. Opposing benches
  // face the path and leave the centre open for the walking camera.
  for (const side of [-1, 1]) {
    for (const p of along(inset(data.avenues[2], side * 4.05, 8), 18)) {
      const { x, n, dx, dn } = p;
      const y = ground(x, n);
      put(place(new THREE.CylinderGeometry(0.055, 0.1, 3.6, 8).translate(0, 1.8, 0), x, y, n), mat.iron);
      put(place(new THREE.CylinderGeometry(0.12, 0.18, 0.54, 8).translate(0, 0.28, 0), x, y, n), mat.iron);
      put(place(new THREE.CylinderGeometry(0.22, 0.12, 0.5, 6).translate(0, 3.85, 0), x, y, n), mat.lamp);
      put(place(new THREE.ConeGeometry(0.3, 0.3, 6).translate(0, 4.25, 0), x, y, n), mat.iron);
      const yaw = Math.atan2(dn, dx) + (side < 0 ? Math.PI : 0);
      const bx = x + dx * 4.3, bn = n + dn * 4.3, by = ground(bx, bn) + 0.065;
      for (let j = 0; j < 4; j++) {
        put(place(new THREE.BoxGeometry(1.86, 0.053, 0.108).translate(0, 0.45, 0.18 - j * 0.12), bx, by, bn, yaw), mat.wood);
        put(place(new THREE.BoxGeometry(1.86, 0.098, 0.044).translate(0, 0.56 + 0.11 * j, -0.2 - j * 0.025), bx, by, bn, yaw), mat.wood);
      }
      for (const s of [-0.75, 0.75]) {
        put(place(new THREE.BoxGeometry(0.066, 0.52, 0.36).translate(s, 0.165, 0), bx, by, bn, yaw), mat.iron);
        put(place(new THREE.BoxGeometry(0.066, 0.65, 0.056).rotateX(-0.2).translate(s, 0.63, -0.257), bx, by, bn, yaw), mat.iron);
      }
    }
  }

  // The mapped Paseo de los Ingleses follows the lip of a cliff. Where MDT05
  // loses the ledge, follow the nearest plateau cell on the park side instead
  // of sending the railing fifty metres down the face of the rock.
  const walk = along([...data.ingleses, ...terrace], 2).map(({ x, n, dx, dn }): Pt => {
    // Project inland (left of the southbound path). The cliff turns east
    // below the balcony, so searching only due east can miss the plateau.
    for (let d = 0; d <= 30; d += 0.5) {
      const u = x - dn * d, v = n + dx * d;
      if (ground(u, v) >= 719.5 - Y_OFFSET) return [u, v];
    }
    return [x, n];
  });
  const rim = walk.map(([x, n], i): Pt => {
    const near = walk.slice(Math.max(0, i - 2), i + 3);
    const u = near.reduce((sum, p) => sum + p[0], 0) / near.length;
    const v = near.reduce((sum, p) => sum + p[1], 0) / near.length;
    return ground(u, v) >= 719 - Y_OFFSET ? [u, v] : [x, n];
  });
  const cands = data.ingleses.filter(([, n]) => n > cn - 60 && n < cn + 60);
  const [bx, bn] = cands.reduce((a, b) => (b[0] < a[0] ? b : a));
  const yaw = Math.atan2(bn - cn, bx - cx);
  const east = Math.cos(yaw), north = Math.sin(yaw);
  const slabHeight = ground(bx - east * 3.25, bn - north * 3.25) + 0.08;
  const across = (x: number, n: number) => (x - bx) * north - (n - bn) * east;

  // Follow the grade between adjacent posts. Reuse two small meshes for all
  // pillars and spindles, and omit sub-pixel spindles in the aerial view.
  const posts: THREE.Matrix4[] = [], spindles: THREE.Matrix4[] = [];
  const balustrade = (line: Pt[]) => {
    const sections = along(line, 2.56).map(({ x, n }) => {
      // Turn the ends of the stone railing into the two iron corner posts.
      if (line === rim && Math.hypot(x - bx, n - bn) < 4.8) {
        const side = Math.sign(across(x, n)) * 1.72;
        return { x: bx - 2 * east + side * north, n: bn - 2 * north - side * east, y: slabHeight, side };
      }
      return { x, n, y: ground(x, n), side: 0 };
    });
    for (let i = 0; i + 1 < sections.length; i++) {
      const a = sections[i], b = sections[i + 1];
      if (a.side && b.side) continue;
      const ya = a.y, yb = b.y;
      const dx = b.x - a.x, dn = b.n - a.n;
      const length = Math.hypot(dx, dn);
      const yaw = Math.atan2(dn, dx);
      if (length < 0.1 || Math.abs(ya - yb) > length * 0.48) continue;
      posts.push(new THREE.Matrix4().makeRotationY(yaw).setPosition(a.x, ya, -a.n));
      if (b.side) posts.push(new THREE.Matrix4().makeRotationY(yaw).setPosition(b.x, yb, -b.n));
      const gaps = Math.round(length / 0.32);
      for (let j = 1; j < gaps; j++) {
        const f = j / gaps;
        spindles.push(new THREE.Matrix4().makeTranslation(a.x + dx * f, ya + (yb - ya) * f, -a.n - dn * f));
      }
      const foot = a.side || b.side ? 2.6 : 0.52;
      for (const [lift, height, width] of [[1.02, 0.16, 0.34], [0.18 - foot / 2, foot, 0.4]]) {
        const rail = new THREE.BoxGeometry(Math.hypot(length, yb - ya) + 0.08, height, width);
        rail.rotateZ(Math.atan2(yb - ya, length));
        put(place(rail, (a.x + b.x) / 2, (ya + yb) / 2 + lift, (a.n + b.n) / 2, yaw), mat.stone);
      }
    }
  };
  balustrade(rim);
  balustrade(data.blasInfante);
  const repeated = (geometry: THREE.BufferGeometry, material: THREE.Material, poses: THREE.Matrix4[]) => {
    const mesh = new THREE.InstancedMesh(metricUV(geometry), material, poses.length);
    poses.forEach((pose, i) => mesh.setMatrixAt(i, pose));
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;
    return mesh;
  };
  const pillars = repeated(new THREE.BoxGeometry(0.4, 1.4, 0.4).translate(0, 0.45, 0), mat.stone, posts);
  const balusters = repeated(new THREE.CylinderGeometry(0.06, 0.09, 0.85, 6, 1, true).translate(0, 0.52, 0), mat.white, spindles);
  balusters.name = "Alameda balusters";

  // The balcony that hangs over the cliff: the westernmost point of the Paseo de los Ingleses
  // next to the park, facing away from the park.
  const balcony = new THREE.Group();
  {
    const y = slabHeight;
    const b: THREE.BufferGeometry[] = [];
    const railing: THREE.BufferGeometry[] = [];
    b.push(new THREE.BoxGeometry(7.8, 0.36, 3.2).translate(0.65, -0.18, 0)); // slab, local +X points outwards
    for (const s of [-1.2, 1.2]) b.push(new THREE.BoxGeometry(6.2, 0.55, 0.34).rotateZ(0.17).translate(0.4, -1.1, s));
    for (const [x0, z0, x1, z1] of [[-2, -1.55, 4.5, -1.55], [4.5, -1.55, 4.5, 1.55], [4.5, 1.55, -2, 1.55]]) {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const angle = -Math.atan2(z1 - z0, x1 - x0);
      // Cast-iron uprights, a double handrail and a low foot rail.
      for (const [lift, width] of [[0.12, 0.04], [0.92, 0.04], [1.06, 0.075]]) {
        const rail = new THREE.BoxGeometry(len, width, width).rotateY(angle);
        railing.push(rail.translate((x0 + x1) / 2, lift, (z0 + z1) / 2));
      }
      const count = Math.round(len / 1.6) * 9;
      for (let i = 0; i <= count; i++) {
        if (i === count && x1 === 4.5) continue;
        const x = THREE.MathUtils.lerp(x0, x1, i / count), z = THREE.MathUtils.lerp(z0, z1, i / count);
        const post = i % 9 === 0, radius = post ? 0.045 : 0.016;
        railing.push(new THREE.CylinderGeometry(radius, radius, 1.06, 6).translate(x, 0.53, z));
        if (post) {
          railing.push(new THREE.BoxGeometry(0.15, 0.12, 0.15).translate(x, 0.06, z));
          railing.push(new THREE.SphereGeometry(0.07, 8, 5).translate(x, 1.14, z));
        }
      }
    }
    const m = new THREE.Matrix4().compose(new THREE.Vector3(bx, y, -bn), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1));
    const slab = new THREE.Mesh(metricUV(mergeGeometries(b)!.applyMatrix4(m)), mat.stone);
    const rails = new THREE.Mesh(mergeGeometries(railing)!.applyMatrix4(m), mat.iron);
    for (const o of [slab, rails]) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
    balcony.add(slab, rails);
    labels.push({ at: [bx, bn], from: 1900, to: 9999, names: [[1900, "Balcón del Tajo"]],
      note: "mirador de la Alameda", lift: y + 14 - ground(bx, bn) });
  }

  // Iron gazebo of the lookout on the Paseo de Blas Infante: stepped stone base, slender posts
  // and a pyramid roof.
  const gazebo = new THREE.Group();
  {
    const loop = data.blasInfante.slice(5, 14);
    const gx = loop.reduce((s, q) => s + q[0], 0) / loop.length;
    const gn = loop.reduce((s, q) => s + q[1], 0) / loop.length;
    const y = ground(gx, gn);
    const iron: THREE.BufferGeometry[] = [];
    const stone: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 3; i++) stone.push(new THREE.BoxGeometry(6.4 - i * 0.6, 0.25, 6.4 - i * 0.6).translate(0, 0.125 + i * 0.25, 0));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      iron.push(new THREE.CylinderGeometry(0.06, 0.06, 3.3, 6).translate(Math.cos(a) * 2.5, 0.75 + 1.65, Math.sin(a) * 2.5));
    }
    iron.push(new THREE.CylinderGeometry(2.7, 2.7, 0.25, 8, 1, true).translate(0, 4.0, 0));
    iron.push(new THREE.ConeGeometry(3.1, 1.6, 8).translate(0, 4.9, 0));
    iron.push(new THREE.SphereGeometry(0.2, 8, 6).translate(0, 5.8, 0));
    const at = new THREE.Matrix4().makeTranslation(gx, y, -gn);
    const s = new THREE.Mesh(metricUV(mergeGeometries(stone)!.applyMatrix4(at)), mat.stone);
    const ir = new THREE.Mesh(mergeGeometries(iron.map((g) => g.toNonIndexed()))!.applyMatrix4(at), mat.iron);
    for (const o of [s, ir]) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
    gazebo.add(s, ir);
    labels.push({ at: [gx, gn], from: 1950, to: 9999, names: [[1950, "Mirador de Blas Infante"]], note: "templete", lift: 16 });
  }

  // Rows of plane trees along the walks (photos of the Alameda show a closed canopy).
  const planes = new THREE.Group();
  const canopy = createCanopy();
  const trunk = metricUV(new THREE.CylinderGeometry(0.22, 0.3, 5.5, 7).translate(0, 2.75, 0));
  const branches = planeTreeTrunk();
  const beds = new THREE.InstancedMesh(canopy.geometry, canopy.material, shrubs.length);
  const pose = new THREE.Matrix4(), scale = new THREE.Vector3(), tint = new THREE.Color();
  shrubs.forEach(([x, n], i) => {
    const r = 0.78 + 0.29 * Math.sin(i * 3.9);
    pose.makeRotationY(i * 2.4).scale(scale.set(1.09, r * 0.68, 0.94)).setPosition(x, ground(x, n) + 0.44, -n);
    beds.setMatrixAt(i, pose);
    beds.setColorAt(i, tint.setHSL(0.206 + 0.012 * Math.sin(i), 0.48, 0.22 + r * 0.13));
  });
  beds.castShadow = beds.receiveShadow = true;
  planes.add(beds);
  let crowns: THREE.InstancedMesh, trunks: THREE.InstancedMesh;
  {
    crowns = new THREE.InstancedMesh(canopy.geometry, canopy.material, spots.length);
    trunks = new THREE.InstancedMesh(trunk, treeBark(), spots.length);
    trunks.name = "Alameda plane tree trunks";
    const m4 = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    spots.forEach(([x, n], i) => {
      const y = ground(x, n);
      const k = 0.85 + ((i * 7919) % 100) / 300;
      rotation.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, i * 2.399963);
      m4.compose(new THREE.Vector3(x, y + 7.5 * k, -n), rotation, new THREE.Vector3(5.2 * k, 4.2 * k, 5.2 * k));
      crowns.setMatrixAt(i, m4);
      crowns.setColorAt(i, new THREE.Color().setHSL(0.24, 0.3, 0.44 + (i % 7) * 0.02));
      m4.compose(new THREE.Vector3(x, y, -n), rotation, new THREE.Vector3(k, k, k));
      trunks.setMatrixAt(i, m4);
    });
    crowns.castShadow = trunks.castShadow = true;
    crowns.receiveShadow = trunks.receiveShadow = true;
    crowns.computeBoundingSphere();
    planes.add(crowns, trunks);
  }

  const park = new THREE.Group();
  park.add(pillars, balusters);
  const smallCasters: THREE.Mesh[] = [trunks];
  for (const [m, geos] of parts) {
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, m);
    mesh.castShadow = m !== mat.paving && m !== mat.planted;
    if (mesh.castShadow) smallCasters.push(mesh);
    mesh.receiveShadow = true;
    park.add(mesh);
    for (const geometry of geos) geometry.dispose();
  }
  const group = new THREE.Group();
  group.add(park, planes, balcony, gazebo);
  return {
    group, labels, covers,
    get open() { return planes.visible; },
    balconyHeight(x, n) {
      const u = (x - bx) * east + (n - bn) * north;
      return u >= -3.25 && u <= 4.55 && Math.abs(across(x, n)) < 1.6 ? slabHeight : -Infinity;
    },
    update(year, camera, detail) {
      const sphere = balusters.boundingSphere!;
      balusters.visible = camera.position.distanceTo(sphere.center) < sphere.radius + 360;
      park.visible = year >= 1806;
      planes.visible = year >= 1806;
      const grove = crowns.boundingSphere!;
      const distance = camera.position.distanceTo(grove.center) - grove.radius;
      const near = detail && distance < (trunks.geometry === branches ? 115 : 90);
      // At city scale the crowns cast the visible shadows. Trunks, lamps
      // and benches are narrower than a texel in the distant shadow map.
      const cast = distance < (trunks.castShadow ? 560 : 480);
      const shadowChanged = cast !== trunks.castShadow || near !== beds.visible;
      if (cast !== trunks.castShadow) for (const mesh of smallCasters) mesh.castShadow = cast;
      beds.visible = near;
      trunks.geometry = near ? branches : trunk;
      crowns.geometry = near ? canopy.full : canopy.geometry;
      balcony.visible = year >= 1900;
      gazebo.visible = year >= 1950;
      return planes.visible && shadowChanged;
    },
  };
}
