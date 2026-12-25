import * as THREE from "three";
import { PartRecord, Y_OFFSET } from "./data";

function hash(i: number): number {
  let h = (i * 2654435761) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507) >>> 0;
  h ^= h >>> 13;
  return (h >>> 0) / 4294967295;
}

function signedArea(pts: number[][]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return a / 2;
}

function convexHull(pts: number[][]): number[][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: number[][] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: number[][] = [];
  for (const q of p.reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

export interface OBB {
  cx: number;
  cn: number;
  /** Unit vector of the long axis, in (x, n). */
  ux: number;
  un: number;
  /** Half lengths: a along the long axis, b across. */
  a: number;
  b: number;
}

/** Minimum-area oriented bounding box (rotating the hull edges). */
export function orientedBox(pts: number[][]): OBB {
  const hull = convexHull(pts);
  let best: OBB | null = null;
  let bestArea = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const [x0, n0] = hull[i];
    const [x1, n1] = hull[(i + 1) % hull.length];
    const len = Math.hypot(x1 - x0, n1 - n0);
    if (len < 1e-6) continue;
    const ux = (x1 - x0) / len;
    const un = (n1 - n0) / len;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, n] of hull) {
      const u = x * ux + n * un;
      const v = -x * un + n * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < bestArea) {
      bestArea = area;
      const cu = (minU + maxU) / 2;
      const cv = (minV + maxV) / 2;
      let box: OBB = { cx: cu * ux - cv * un, cn: cu * un + cv * ux, ux, un, a: (maxU - minU) / 2, b: (maxV - minV) / 2 };
      if (box.b > box.a) box = { ...box, ux: -un, un: ux, a: box.b, b: box.a };
      best = box;
    }
  }
  return best ?? { cx: pts[0][0], cn: pts[0][1], ux: 1, un: 0, a: 1, b: 1 };
}

// On a hip roof the lowest of four planes is the exterior. A wall usually
// follows just one plane. Only add a vertex where two of them meet on it.
function roofPlanes(box: OBB, x: number, n: number) {
  const dx = x - box.cx, dn = n - box.cn;
  const u = dx * box.ux + dn * box.un, v = dn * box.ux - dx * box.un;
  const a = box.a + 0.35, b = box.b + 0.35, gradient = box.b * 0.45 / b;
  return [(a - u) * gradient, (a + u) * gradient, (b - v) * gradient, (b + v) * gradient];
}

function hipCrossings(from: number[], to: number[]) {
  const cuts: number[] = [];
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
    const a = from[i] - from[j], b = to[i] - to[j];
    if (a * b >= 0) continue;
    const t = a / (a - b);
    if (t <= 1e-6 || t >= 1 - 1e-6 || cuts.some(cut => Math.abs(cut - t) < 1e-6)) continue;
    const y = from[i] + (to[i] - from[i]) * t;
    if (from.every((height, k) => height + (to[k] - height) * t >= y - 1e-7)) cuts.push(t);
  }
  return cuts.sort((a, b) => b - a);
}

export interface Part { p: PartRecord; i: number; footing: number; extension?: number }
export type BlockData = ReturnType<typeof buildBlock>;

/** Keep temporary triangulation arrays local to a block, even for the full city. */
export function buildBlock(parts: Part[]) {
  let minY = Infinity, maxY = -Infinity;
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const info: number[] = [];
  const bInfo: number[] = [];
  const rInfo: number[] = [];
  const index: number[] = [];
  const historicalIndex: number[] = [], presentIndex: number[] = [];
  const presentRanges: number[] = [];
  const years: number[] = [];
  const balconies: number[] = [];

  const ranges: number[] = [];
  parts.sort((a, b) => a.p[0] - b.p[0]).forEach(({ p, i, footing, extension = 0 }) => {
    const [year, floors, baseDm, ringsDm, use, zone, rebuild] = p;
    const rings = ringsDm.map((flat) => {
      const pts: number[][] = [];
      // Decimetre rounding can collapse two corners onto a single point.
      // Remove zero-length edges before checking the turns for convexity.
      for (let k = 0; k < flat.length; k += 2) {
        const prev = (k + flat.length - 2) % flat.length;
        if (flat[k] !== flat[prev] || flat[k + 1] !== flat[prev + 1]) pts.push([flat[k] / 10, flat[k + 1] / 10]);
      }
      return pts;
    });
    years.push(year);
    index.length = 0;
    const roofSpans: { start: number; end: number; present: boolean }[] = [];

    const h = hash(i);
    const bottomDm = baseDm - (Y_OFFSET + 3) * 10 - extension;
    footing += extension;
    // The shader grows walls from the foot to the eaves and adds up to 6.3 m of roof.
    // Raw position.y contains only the slope, so Three's default bounds would miss the town.
    minY = Math.min(minY, bottomDm / 10 - 1);
    maxY = Math.max(maxY, (bottomDm + footing) / 10 + 3.3 + floors * 3.1 + 6.3);
    const area = Math.abs(signedArea(rings[0]));
    const box = orientedBox(rings[0]);
    const fill = area / (4 * box.a * box.b);
    const pitched = fill > 0.62 && box.b < 14 && box.a < 32 && area > 10;
    const historicZone = zone !== "-";
    let roofMode = 0;
    if (pitched) {
      if (historicZone) roofMode = 2;
      else if (use === "2" || (use === "1" && floors <= 2 && h < 0.6)) roofMode = 2;
      else roofMode = 1;
    }

    // Modern colours (used after the rebuild year).
    const wall = new THREE.Color().setHSL(0.11 + h * 0.03, 0.25, 0.86 + h * 0.07);
    let roof: THREE.Color;
    if (use === "3") roof = new THREE.Color().setHSL(0.58, 0.08, 0.55 + h * 0.15);
    else if (!historicZone && year >= 1965 && h < 0.45) roof = new THREE.Color().setHSL(0.1, 0.06, 0.62 + h * 0.2);
    else roof = new THREE.Color().setHSL(0.04 + h * 0.03, 0.5, 0.36 + h * 0.12);

    const push = (x: number, y: number, n: number, nx: number, ny: number, nz: number, c: THREE.Color, kind: number, r: [number, number, number] = [0, 0, 0]) => {
      pos.push(x, y, -n);
      // The longest edge in the current survey is 145 m. A centimetre grid
      // preserves the material alignment while halving the attribute size.
      rInfo.push(Math.round(r[0] * 100), Math.round(r[1] * 100), Math.round(r[2] * 100));
      nor.push(Math.round(nx * 127), Math.round(ny * 127), Math.round(nz * 127));
      col.push(Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255));
      info.push(year, bottomDm, kind, 4 * footing + Number(historicZone) + 2 * Number(use === "3"));
      bInfo.push(Math.max(rebuild, year), floors, Math.round(h * 65535), roofMode);
      return pos.length / 3 - 1;
    };

    // Outer ring counter-clockwise, holes clockwise (in x/north), so wall faces point outwards.
    rings.forEach((pts, ri) => {
      const a = signedArea(pts);
      if ((ri === 0 && a < 0) || (ri > 0 && a > 0)) pts.reverse();
    });
    for (const pts of rings) {
      const eaves = roofMode === 2 ? pts.map(([x, n]) => roofPlanes(box, x, n)) : null;
      for (let k = 0; k < pts.length; k++) {
        const [x0, n0] = pts[k];
        const [x1, n1] = pts[(k + 1) % pts.length];
        const dx = x1 - x0;
        const dn = n1 - n0;
        const len = Math.hypot(dx, dn);
        if (len < 0.05) continue;
        const nx = dn / len;
        const nz = dx / len;
        // Retain a traditional first-floor balcony on some restored houses.
        // The wall's spare mapping coordinate carries the exact bay count to
        // the shader. A physical railing and its opening must share a centre.
        const bays = historicZone && pts === rings[0] && use !== "3" && floors >= 2 && floors <= 4
          && Math.max(year, rebuild) < 2022 && len > 4.5 && len < 29 && h < 0.62
          ? Math.max(1, Math.floor((len - 1.2) / 3.65)) : 0;
        for (let b = 0; b < bays; b++) {
          const d = 0.6 + (len - 1.2) * (b + 0.5) / bays;
          const sill = (bottomDm + footing) / 10 + 3 + 3.1 * 1.04;
          balconies.push(x0 + nz * d, sill, -n0 - nx * d, nx, nz);
        }
        const v0 = push(x0, 0, n0, nx, 0, nz, wall, 0, [0, len, bays]);
        const v1 = push(x1, 0, n1, nx, 0, nz, wall, 0, [len, len, bays]);
        const from = eaves?.[k], to = eaves?.[(k + 1) % pts.length];
        const v2 = push(x1, to ? Math.min(...to) : 0, n1, nx, 0, nz, wall, 1, [len, len, bays]);
        const v3 = push(x0, from ? Math.min(...from) : 0, n0, nx, 0, nz, wall, 1, [0, len, bays]);
        index.push(v0, v1, v2, v0, v2, v3);
        if (from && to) {
          const start = index.length;
          let previous = v2;
          for (const t of hipCrossings(from, to)) {
            const y = Math.min(...from.map((h, i) => h + (to[i] - h) * t));
            const ridge = push(x0 + dx * t, y, n0 + dn * t, nx, 0, nz, wall, 1, [t * len, len, bays]);
            index.push(v3, previous, ridge);
            previous = ridge;
          }
          if (previous !== v2) roofSpans.push({ start, end: index.length, present: true });
        }
      }
    }

    // Flat roof on the exact footprint.
    const contour = rings[0].map(([x, n]) => new THREE.Vector2(x, n));
    const holes = rings.slice(1).map((r) => r.map(([x, n]) => new THREE.Vector2(x, n)));
    const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
    const all = [...contour, ...holes.flat()];
    // A permanently pitched roof covers its entire footprint in both index
    // sets. Keep the lid only where a later rebuild can leave a flat terrace.
    if (roofMode !== 2) {
      const start = pos.length / 3;
      for (const v of all) push(v.x, 0, v.y, 0, 1, 0, roof, 2);
      for (const [a, b, c] of tris) {
        const A = all[a], B = all[b], C = all[c];
        const cross = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
        if (cross > 0) index.push(start + a, start + b, start + c);
        else index.push(start + a, start + c, start + b);
      }
    }

    // Hip roof on the oriented box (about 24 degrees), shown according to roofMode.
    if (roofMode > 0) {
      const { cx, cn, ux, un, a, b } = box;
      const vx = -un;
      const vn = ux;
      const A = a + 0.35;
      const B = b + 0.35;
      const rise = b * 0.45;
      const P = (su: number, sv: number): [number, number] => [cx + ux * su + vx * sv, cn + un * su + vn * sv];
      const e1 = P(-A, -B), e2 = P(A, -B), e3 = P(A, B), e4 = P(-A, B);
      const r1 = P(-(a - b), 0), r2 = P(a - b, 0);
      // Slope length from ridge to eave, for tile UVs that run down the slope.
      const slope = Math.hypot(B, rise);
      // Clip a convex footprint in one piece. A concave footprint or courtyard
      // can produce disjoint pieces, so use its existing triangulation there.
      const outer = rings[0];
      const convex = rings.length === 1 && outer.every(([x, n], i) => {
        const [ax, an] = outer[(i + outer.length - 1) % outer.length], [bx, bn] = outer[(i + 1) % outer.length];
        return (x - ax) * (bn - n) - (n - an) * (bx - x) >= -1e-7;
      });
      const footprint = roofMode !== 2 ? [] : convex ? [outer] : tris.map(t => t.map(i => [all[i].x, all[i].y]));
      // Each vertex: plan point, height, coordinate along the eave, plan distance from the ridge.
      const face = (pts: Array<[[number, number], number, number, number]>) => {
        // Normal from the first three points (world: X = x, Y = y, Z = -n).
        const uvPts = pts.slice(0, 3);
        const w = pts.map(([[x, n], y]) => new THREE.Vector3(x, y, -n));
        const nrm = new THREE.Vector3().subVectors(w[1], w[0]).cross(new THREE.Vector3().subVectors(w[2], w[0])).normalize();
        if (nrm.y < 0) {
          pts.reverse();
          nrm.negate();
        }
        const ids = pts.map(([[x, n], y, u, d]) => push(x, y, n, nrm.x, nrm.y, nrm.z, roof, 3, [u, (d / B) * slope, slope]));
        const oldStart = index.length;
        for (let k = 1; k < ids.length - 1; k++) index.push(ids[0], ids[k], ids[k + 1]);
        roofSpans.push({ start: oldStart, end: index.length, present: false });
        // Old-form-only roofs are never rendered in the modern period.
        if (roofMode !== 2) return;
        const presentStart = index.length;
        // Clip the cadastral footprint, including courtyard holes, to this slope.
        // This preserves an L-shaped eave instead of bridging it with a bounding box.
        const boundary = pts.map(p => p[0]);
        const orientation = signedArea(boundary) >= 0 ? 1 : -1;
        const [origin, height] = pts[0];
        const roofHeight = (x: number, n: number) =>
          height - (nrm.x * (x - origin[0]) - nrm.z * (n - origin[1])) / nrm.y;
        // Interpolate tile coordinates on the original roof plane.
        const [p0, p1, p2] = uvPts;
        const uvOrigin = p0[0];
        const dx1 = p1[0][0] - uvOrigin[0], dn1 = p1[0][1] - uvOrigin[1];
        const dx2 = p2[0][0] - uvOrigin[0], dn2 = p2[0][1] - uvOrigin[1];
        const det = dx1 * dn2 - dn1 * dx2;
        const roofUV = (x: number, n: number): [number, number, number] => {
          const t = ((x - uvOrigin[0]) * dn2 - (n - uvOrigin[1]) * dx2) / det;
          const v = (dx1 * (n - uvOrigin[1]) - dn1 * (x - uvOrigin[0])) / det;
          const u = p0[2] + t * (p1[2] - p0[2]) + v * (p2[2] - p0[2]);
          const distance = p0[3] + t * (p1[3] - p0[3]) + v * (p2[3] - p0[3]);
          return [u, distance / B * slope, slope];
        };
        // Adjacent clipped triangles share vertices only on the same slope.
        // The local coordinate range is under ±36 m, so two 0.01 mm keys
        // fit exactly in a JS number. Keep the original coordinates.
        const shared = convex ? null : new Map<number, number>();
        const corner = ([x, n]: number[]) => {
          const key = Math.round((x - cx) * 1e5) * 1e7 + Math.round((n - cn) * 1e5);
          const id = shared?.get(key);
          if (id !== undefined) return id;
          const next = push(x, roofHeight(x, n), n, nrm.x, nrm.y, nrm.z, roof, 4, roofUV(x, n));
          shared?.set(key, next);
          return next;
        };
        for (let polygon of footprint) {
          for (let edge = 0; edge < boundary.length && polygon.length; edge++) {
            const A = boundary[edge], B = boundary[(edge + 1) % boundary.length];
            const distance = (p: number[]) =>
              orientation * ((B[0] - A[0]) * (p[1] - A[1]) - (B[1] - A[1]) * (p[0] - A[0]));
            const clipped: number[][] = [];
            for (let k = 0; k < polygon.length; k++) {
              const P = polygon[k], Q = polygon[(k + 1) % polygon.length];
              const dp = distance(P), dq = distance(Q);
              if (dp >= -1e-7) clipped.push(P);
              // An endpoint on the plane is already part of the polygon.
              if ((dp > 1e-7 && dq < -1e-7) || (dq > 1e-7 && dp < -1e-7)) {
                const t = dp / (dp - dq);
                clipped.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]);
              }
            }
            polygon = clipped;
          }
          if (polygon.length < 3) continue;
          const area = signedArea(polygon);
          if (Math.abs(area) < 0.0001) continue;
          if (area < 0) polygon.reverse();
          const clippedIds = polygon.map(corner);
          for (let k = 1; k < clippedIds.length - 1; k++) {
            const a = clippedIds[0], b = clippedIds[k], c = clippedIds[k + 1];
            if (a !== b && b !== c && a !== c) index.push(a, b, c);
          }
        }
        roofSpans.push({ start: presentStart, end: index.length, present: true });
      };
      const ra = a - b;
      face([[e1, 0, -A, B], [e2, 0, A, B], [r2, rise, ra, 0], [r1, rise, -ra, 0]]);
      face([[e3, 0, A, B], [e4, 0, -A, B], [r1, rise, -ra, 0], [r2, rise, ra, 0]]);
      face([[e2, 0, -B, B], [e3, 0, B, B], [r2, rise, 0, 0]]);
      face([[e4, 0, B, B], [e1, 0, -B, B], [r1, rise, 0, 0]]);
    }
    let cursor = 0;
    for (const span of roofSpans) {
      for (; cursor < span.start; cursor++) { historicalIndex.push(index[cursor]); presentIndex.push(index[cursor]); }
      const destination = span.present ? presentIndex : historicalIndex;
      for (; cursor < span.end; cursor++) destination.push(index[cursor]);
    }
    for (; cursor < index.length; cursor++) { historicalIndex.push(index[cursor]); presentIndex.push(index[cursor]); }
    ranges.push(historicalIndex.length);
    presentRanges.push(presentIndex.length);
  });

  const Index = pos.length / 3 < 65535 ? Uint16Array : Uint32Array;
  return {
    minY, maxY, balconies: Float32Array.from(balconies),
    positions: Float32Array.from(pos), normals: Int8Array.from(nor), colors: Uint8Array.from(col),
    info: Int16Array.from(info), attributes: Uint16Array.from(bInfo), mapping: Int16Array.from(rInfo),
    historical: new Index(historicalIndex), present: new Index(presentIndex),
    ranges: Uint32Array.from(ranges), presentRanges: Uint32Array.from(presentRanges), years: Float32Array.from(years),
  };
}
