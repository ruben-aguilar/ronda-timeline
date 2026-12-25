import * as THREE from "three";
import { cliffScrub, refineCliffs } from "./cliffs";
import { Dem, Y_OFFSET } from "./data";
import { yieldToBrowser } from "./scheduling";

const levels = [[1, 0], [2, 750], [4, 1500], [8, 2600]];

/** The 64 tiles share a handful of rectangular index buffers. Only the four
 * refined meshes around El Tajo need their own topology. */
function topology(width: number, height: number) {
  const edge = [
    ...Array.from({ length: width }, (_, c) => c),
    ...Array.from({ length: height - 1 }, (_, r) => (r + 2) * width - 1),
    ...Array.from({ length: width - 1 }, (_, c) => height * width - 2 - c),
    ...Array.from({ length: height - 2 }, (_, r) => (height - 2 - r) * width),
  ];
  const grid = (width - 1) * (height - 1) * 6;
  const index = new Uint16Array(grid + edge.length * 6);
  let k = 0;
  for (let r = 0; r < height - 1; r++) for (let c = 0; c < width - 1; c++) {
    const a = r * width + c;
    index[k++] = a;
    index[k++] = a + width;
    index[k++] = a + 1;
    index[k++] = a + 1;
    index[k++] = a + width;
    index[k++] = a + width + 1;
  }
  const skirt = (start: number, write: (...face: number[]) => void) => {
    for (let i = 0; i < edge.length; i++) {
      const j = (i + 1) % edge.length;
      write(edge[i], edge[j], start + i, edge[j], start + j, start + i);
    }
  };
  skirt(width * height, (...face) => { index.set(face, k); k += 6; });
  return { edge, skirt, grid: index.subarray(0, grid), index: new THREE.BufferAttribute(index, 1) };
}

/** Write the grid directly into its packed vertex attributes. Yield between
 * batches so the browser can handle input and decode images during startup. */
export async function buildTerrainGrid(dem: Dem, mat: THREE.Material, mesh: THREE.Group, tiles: THREE.LOD[]) {
  const { rows, cols, cell } = dem;
  const half = dem.size / 2;
  const height = (r: number, c: number) => dem.h[Math.max(0, Math.min(rows - 1, r)) * cols + Math.max(0, Math.min(cols - 1, c))];
  const grids = new Map<number, ReturnType<typeof topology>>();
  let batchStart = performance.now();
  for (let r0 = 0; r0 < rows - 1; r0 += 100) {
    for (let c0 = 0; c0 < cols - 1; c0 += 100) {
      const r1 = Math.min(r0 + 100, rows - 1), c1 = Math.min(c0 + 100, cols - 1);
      const cx = -half + ((c0 + c1) / 2 + 0.5) * cell;
      const cz = -half + ((r0 + r1) / 2 + 0.5) * cell;
      const base = height(Math.round((r0 + r1) / 2), Math.round((c0 + c1) / 2));
      const lod = new THREE.LOD();
      lod.position.set(cx, base - Y_OFFSET, cz);
      lod.autoUpdate = false;
      for (const [step, distance] of levels) {
        const w = Math.ceil((c1 - c0) / step) + 1, h = Math.ceil((r1 - r0) / step) + 1;
        const key = w * 128 + h;
        let grid = grids.get(key);
        if (!grid) grids.set(key, grid = topology(w, h));
        const size = (w * h + grid.edge.length) * 3;
        // City heights are integral decimetres. Local tile coordinates fit
        // in signed shorts without rounding away any of the survey data.
        const pos = new Int16Array(size), normals = new Int8Array(size);
        let low = Infinity, high = -Infinity, k = 0;
        for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
          const r = Math.min(r1, r0 + row * step), c = Math.min(c1, c0 + col * step);
          const y = dem.h[r * cols + c] - base;
          low = Math.min(low, y);
          high = Math.max(high, y);
          pos[k] = Math.round((-half + (c + 0.5) * cell - cx) * 10);
          pos[k + 1] = Math.round(y * 10);
          pos[k + 2] = Math.round((-half + (r + 0.5) * cell - cz) * 10);
          const x = height(r, c - 1) - height(r, c + 1);
          const z = height(r - 1, c) - height(r + 1, c);
          const scale = 127 / Math.sqrt(x * x + 4 * cell * cell + z * z);
          normals[k] = Math.round(x * scale);
          normals[k + 1] = Math.round(2 * cell * scale);
          normals[k + 2] = Math.round(z * scale);
          k += 3;
        }
        const geo = new THREE.BufferGeometry();
        const tile = new THREE.Mesh(geo, mat);
        if (step === 1 && Math.abs(cx) < 500 && Math.abs(cz) < 500) {
          // Only the four detailed cliff tiles need sub-decimetre positions.
          const vertices = Array.from(pos.subarray(0, k), p => p / 10);
          const directions = Array.from(normals.subarray(0, k), n => n / 127);
          const faces = refineCliffs(dem, vertices, directions, grid.grid, lod.position);
          const shrubs = cliffScrub(vertices, faces, lod.position);
          if (shrubs.count) tile.add(shrubs);
          grid.skirt(vertices.length / 3, (...face) => faces.push(...face));
          for (const i of grid.edge) {
            vertices.push(vertices[i * 3], vertices[i * 3 + 1] - 12, vertices[i * 3 + 2]);
            directions.push(directions[i * 3], directions[i * 3 + 1], directions[i * 3 + 2]);
          }
          geo.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
          geo.setAttribute("normal", new THREE.Int8BufferAttribute(directions.map(n => Math.round(n * 127)), 3, true));
          geo.setIndex(faces);
          geo.computeBoundingSphere();
        } else {
          for (const i of grid.edge) {
            const a = i * 3;
            pos[k] = pos[a];
            pos[k + 1] = pos[a + 1] - 120;
            pos[k + 2] = pos[a + 2];
            normals[k] = normals[a];
            normals[k + 1] = normals[a + 1];
            normals[k + 2] = normals[a + 2];
            k += 3;
          }
          geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
          geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3, true));
          geo.setIndex(grid.index);
          tile.scale.setScalar(0.1);
          low -= 12; // Include the skirts that hide cracks between levels.
          geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, (low + high) * 5, 0),
            5 * Math.hypot(cell * (r1 - r0), cell * (c1 - c0), high - low));
        }
        tile.receiveShadow = tile.castShadow = true;
        lod.addLevel(tile, distance, 0.12);
      }
      tiles.push(lod);
      mesh.add(lod);
      if (performance.now() - batchStart > 8) {
        await yieldToBrowser();
        batchStart = performance.now();
      }
    }
  }
  mesh.updateMatrixWorld(true);
  mesh.traverse(object => { object.matrixAutoUpdate = false; });
}
