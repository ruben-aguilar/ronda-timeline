import type { BlockData, Part } from "./building-geometry";
import { Y_OFFSET } from "./data";

// The present-day survey supplies the skyline around each house. Rasterise
// the eaves once on a temporary 2 m grid in the geometry worker. No image
// upload, additional vertex buffer or per-frame search is needed.
const SIZE = 2048;
const HALF = SIZE / 2;
const STEP = 20; // decimetres

function paintEaves(grid: Int16Array, { p: [, floors, base, rings], footing }: Part) {
  const height = base + footing + floors * 31;
  let low = Infinity, high = -Infinity;
  for (let i = 1; i < rings[0].length; i += 2) {
    low = Math.min(low, rings[0][i]);
    high = Math.max(high, rings[0][i]);
  }
  // Pair sorted scanline intersections across all rings to keep courtyards open.
  const cuts: number[] = [];
  const last = Math.min(SIZE, Math.ceil(HALF + high / STEP - 0.5));
  for (let row = Math.max(0, Math.ceil(HALF + low / STEP - 0.5)); row < last; row++) {
    const n = (row - HALF + 0.5) * STEP;
    cuts.length = 0;
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const a = ring[j + 1], b = ring[i + 1];
        if ((a > n) === (b > n)) continue;
        const x = ring[j] + (ring[i] - ring[j]) * (n - a) / (b - a);
        cuts.push(Math.ceil(HALF + x / STEP - 0.5));
      }
    }
    if (cuts.length > 2) cuts.sort((a, b) => a - b);
    const start = row * SIZE;
    for (let i = 1; i < cuts.length; i += 2) {
      const left = Math.max(0, Math.min(cuts[i - 1], cuts[i]));
      const right = Math.min(SIZE, Math.max(cuts[i - 1], cuts[i]));
      for (let x = left; x < right; x++) grid[start + x] = Math.max(grid[start + x], height);
    }
  }
}

export function createCityLight(cells: Part[][]) {
  const grid = new Int16Array(SIZE * SIZE);
  for (const parts of cells) for (const part of parts) paintEaves(grid, part);

  // Eight compass directions in x/north. Estimate the solid angle blocked
  // by the highest neighbour on each ray using sin² of its elevation angle.
  const directions = [1, 1 + SIZE, SIZE, SIZE - 1, -1, -SIZE - 1, -SIZE, 1 - SIZE];
  function horizon(i: number, height: number, direction: number) {
    const stride = directions[direction & 7];
    const slope = Math.max(0, (grid[i + 2 * stride] - height) / 2,
      (grid[i + 4 * stride] - height) / 4, (grid[i + 7 * stride] - height) / 7);
    const distanceSq = STEP * STEP * (1 + (direction & 1));
    return slope * slope / (distanceSq + slope * slope);
  }

  return ({ positions, normals, info, attributes }: BlockData) => {
    for (let i = 0, j = 0; i < info.length; i += 4, j += 3) {
      const kind = info[i + 2];
      if (kind === 3) continue; // Historical roofs never use today's skyline.
      const x = Math.floor(HALF + positions[j] / 2);
      const n = Math.floor(HALF - positions[j + 2] / 2);
      if (x < 7 || n < 7 || x >= SIZE - 7 || n >= SIZE - 7) continue;
      const index = n * SIZE + x;
      const floor = Y_OFFSET * 10 + info[i + 1] + 30 + (info[i + 3] >> 2);
      const height = floor + (kind === 0 ? 0 : attributes[i + 1] * 31 + positions[j + 1] * 10);
      let shade = 0;
      if (kind <= 1) {
        const heading = Math.round(Math.atan2(-normals[j + 2], normals[j]) * 4 / Math.PI);
        shade = 0.5 * horizon(index, height, heading)
          + 0.25 * (horizon(index, height, heading - 1) + horizon(index, height, heading + 1));
      } else {
        for (let d = 0; d < 8; d++) shade += horizon(index, height, d) / 8;
      }
      // Preserve the two low roof-mode bits. The existing attribute is u16.
      attributes[i + 3] |= Math.round(255 * shade) << 2;
    }
  };
}
