// Loaders and the terrain sampler. Local coordinates: x = metres east, n = metres north of the
// scene centre (Puente Nuevo). World coordinates: X = x, Y = elevation - Y_OFFSET, Z = -n.

import { unpackSurvey, type Survey } from "./survey-codec";

// Vite supplies the lengths from the same files as the production assets.
declare const __SURVEY__: { lengths: Record<Survey, number>; cols: number };

export const Y_OFFSET = 600;

export interface Dem {
  rows: number;
  cols: number;
  size: number;
  cell: number;
  /** Elevations in metres, row 0 = north. */
  h: Float32Array;
  /** Central kilometre, aligned to the half-cells of the city grid. */
  gorge?: Dem;
}

async function loadSurvey(name: Survey) {
  if (import.meta.env?.PROD && typeof DecompressionStream !== "undefined") {
    try {
      const response = await fetch(`data/${name}-gzip.bin`);
      if (response.ok && response.body) {
        const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
        const bytes = await new Response(stream).arrayBuffer();
        if (bytes.byteLength === __SURVEY__.lengths[name]) {
          return unpackSurvey(name, new Int16Array(bytes), __SURVEY__.cols).buffer;
        }
      }
    } catch { /* A stale deployment may still have only the original file. */ }
  }
  const response = await fetch(`data/${name}.bin`);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return response.arrayBuffer();
}

export async function loadTrees() {
  const bytes = await loadSurvey("trees");
  if (!bytes.byteLength || bytes.byteLength % 6) throw new Error("Incomplete tree survey");
  return new Int16Array(bytes);
}

export async function loadDem(): Promise<Dem> {
  const [meta, buf, gorge] = await Promise.all([
    fetch("data/dem.json").then(response => response.json()),
    loadSurvey("dem"),
    loadSurvey("gorge").catch(() => null),
  ]);
  if (buf.byteLength !== meta.cols * meta.rows * 2) throw new Error("Incomplete city terrain");
  const raw = new Uint16Array(buf);
  const h = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) h[i] = raw[i] / 10;
  const dem: Dem = { rows: meta.rows, cols: meta.cols, size: meta.size, cell: meta.size / meta.cols, h };
  if (gorge && gorge.byteLength % 6 === 0 && meta.rows === 800 && meta.cols === 800) {
    detailGorge(dem, new Uint16Array(gorge));
  }
  return dem;
}

// The survey is cell-centred. Sample (300, 300) starts the central four
// terrain tiles at (-497.5, -497.5) in world X/Z, offset by half a cell.
function detailGorge(dem: Dem, changes: Uint16Array) {
  // Validate the complete sparse patch before changing any parent vertex.
  // A bad optional download must leave both the mesh and the sampler intact.
  let previous = -1;
  if (!changes.length || changes.length > 401 * 401 * 3) return;
  for (let i = 0; i < changes.length; i += 3) {
    const row = changes[i], col = changes[i + 1], dm = changes[i + 2];
    if (row > 400 || col > 400 || dm < 4800 || dm > 7800 || row * 401 + col <= previous) return;
    previous = row * 401 + col;
  }
  const h = new Float32Array(401 * 401);
  for (let row = 0; row <= 400; row++) for (let col = 0; col <= 400; col++) {
    const i = (300 + (row >> 1)) * dem.cols + 300 + (col >> 1);
    // Diagonal midpoints are on the NE–SW edge of the original terrain.
    h[row * 401 + col] = (dem.h[i + (col & 1)] + dem.h[i + (row & 1) * dem.cols]) / 2;
  }
  for (let i = 0; i < changes.length; i += 3) {
    const row = changes[i], col = changes[i + 1], y = changes[i + 2] / 10;
    h[row * 401 + col] = y;
    // Other levels of detail retain the corrected parent vertices.
    if (!(row & 1 || col & 1)) dem.h[(300 + row / 2) * dem.cols + 300 + col / 2] = y;
  }
  dem.gorge = { rows: 401, cols: 401, size: 1002.5, cell: 2.5, h };
}

/** Bilinear elevation (metres above sea level) at local x (east), n (north). */
export function elevation(dem: Dem, x: number, n: number): number {
  if (dem.gorge && Math.max(Math.abs(x - 2.5), Math.abs(n + 2.5)) < 500) {
    return elevation(dem.gorge, x - 2.5, n + 2.5);
  }
  const half = dem.size / 2;
  const c = Math.min(Math.max((x + half) / dem.cell - 0.5, 0), dem.cols - 1.001);
  const r = Math.min(Math.max((half - n) / dem.cell - 0.5, 0), dem.rows - 1.001);
  const c0 = Math.floor(c);
  const r0 = Math.floor(r);
  const fc = c - c0;
  const fr = r - r0;
  const i = r0 * dem.cols + c0;
  const a = dem.h[i] * (1 - fc) + dem.h[i + 1] * fc;
  const b = dem.h[i + dem.cols] * (1 - fc) + dem.h[i + dem.cols + 1] * fc;
  return a * (1 - fr) + b * fr;
}

/** Height on the two triangles drawn per MDT05 cell, for narrow surface details. */
export function surfaceHeight(dem: Dem, x: number, n: number): number {
  if (dem.gorge && Math.max(Math.abs(x - 2.5), Math.abs(n + 2.5)) < 500) {
    return surfaceHeight(dem.gorge, x - 2.5, n + 2.5);
  }
  const c = Math.min(Math.max((x + dem.size / 2) / dem.cell - 0.5, 0), dem.cols - 1.001);
  const r = Math.min(Math.max((dem.size / 2 - n) / dem.cell - 0.5, 0), dem.rows - 1.001);
  const i = Math.floor(r) * dem.cols + Math.floor(c);
  const u = c % 1, v = r % 1;
  const nw = dem.h[i], ne = dem.h[i + 1], sw = dem.h[i + dem.cols], se = dem.h[i + dem.cols + 1];
  return u + v <= 1 ? nw + (ne - nw) * u + (sw - nw) * v
    : se + (sw - se) * (1 - u) + (ne - se) * (1 - v);
}

/** [year, floors, base elevation in dm, rings as flat dm coordinate lists, use, zone, Catastro year] */
export type PartRecord = [number, number, number, number[][], string, string, number];

export interface BuildingData {
  origin: { x: number; y: number; size: number };
  parts: PartRecord[];
}

export async function loadBuildings(): Promise<BuildingData> {
  return (await fetch("data/buildings.json")).json();
}
