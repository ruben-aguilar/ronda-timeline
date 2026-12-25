import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { constrainedDevice } from "./device";
import { Dem, surfaceHeight, Y_OFFSET } from "./data";

/** Stone sill and ironwork. Local X follows the wall and +Z points outwards.
 * The windows, shadows under the lintel and distant rails stay in the wall shader. */
function railing() {
  const parts: THREE.BoxGeometry[] = [];
  function bar(x: number, y: number, z: number, w: number, h: number, d: number, colour = 0x30302c) {
    const part = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const c = new THREE.Color(colour);
    const rgb = new THREE.BufferAttribute(new Float32Array(part.attributes.position.count * 3), 3);
    for (let i = 0; i < rgb.count; i++) rgb.setXYZ(i, c.r, c.g, c.b);
    part.setAttribute("color", rgb);
    parts.push(part);
  }
  bar(0, -0.082, 0.225, 1.85, 0.16, 0.57, 0xb09a79);
  bar(0, -0.03, 0.225, 1.91, 0.067, 0.61, 0xd0c2a5);
  for (const y of [0.10, 0.81, 0.95]) {
    bar(0, y, 0.46, 1.76, 0.04, 0.044);
    for (const s of [-0.86, 0.86]) bar(s, y, 0.215, 0.04, 0.04, 0.49);
  }
  for (let i = -7; i <= 7; i++) {
    const w = i % 7 ? 0.023 : 0.042;
    bar(i * 0.123, 0.47, 0.46, w, 0.96, w);
  }
  for (const s of [-0.86, 0.86]) {
    for (const z of [0.1, 0.22, 0.34]) bar(s, 0.47, z, 0.024, 0.96, 0.024);
  }
  const mesh = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return mesh;
}

/** Reuse one small instance buffer. Do not build a separate mesh or issue
 * a draw for each house. Retain only the five placement values per opening. */
export function createBalconies(dem?: Dem) {
  // Only nearby candidates need a sortable record. Reuse them when moving.
  type Candidate = { sites: Float32Array; offset: number; distance: number };
  const candidates: Candidate[] = [], pool: Candidate[] = [];
  const cells: { bounds: THREE.Sphere; sites: Float32Array }[] = [];
  const mesh = new THREE.InstancedMesh(railing(), new THREE.MeshLambertMaterial({ vertexColors: true }),
    constrainedDevice ? 128 : 256);
  mesh.name = "Iron balconies";
  mesh.castShadow = !constrainedDevice;
  mesh.receiveShadow = true;
  mesh.visible = false;
  mesh.count = 0;
  const last = new THREE.Vector3(Infinity, 0, 0), m = new THREE.Matrix4();
  const range = constrainedDevice ? 70 : 105;
  return {
    mesh,
    register(bounds: THREE.Sphere, sites: Float32Array) {
      // Keep clear of the uphill pavement, including both ends of each slab.
      // Compact the transferred buffer once, outside the camera update.
      let end = 0;
      for (let i = 0; i < sites.length; i += 5) {
        if (dem) {
          const nx = sites[i + 3], nz = sites[i + 4];
          const x = sites[i] + nx * 0.49, n = -sites[i + 2] - nz * 0.49;
          const ground = Math.max(surfaceHeight(dem, x, n),
            surfaceHeight(dem, x + nz * 0.93, n + nx * 0.93),
            surfaceHeight(dem, x - nz * 0.93, n - nx * 0.93));
          if (sites[i + 1] + Y_OFFSET - ground < 2.25) continue;
        }
        if (end !== i) sites.copyWithin(end, i, i + 5);
        end += 5;
      }
      if (end) cells.push({ bounds, sites: sites.subarray(0, end) });
    },
    update(eye: THREE.Vector3, enabled: boolean) {
      const before = mesh.visible;
      if (!enabled) {
        mesh.visible = false;
        mesh.count = 0;
        last.x = Infinity;
        return before && mesh.castShadow;
      }
      if (last.distanceToSquared(eye) < 16) return false;
      last.copy(eye);
      candidates.length = 0;
      for (const { bounds, sites } of cells) {
        if (bounds.distanceToPoint(eye) > range) continue;
        for (let i = 0; i < sites.length; i += 5) {
          const x = sites[i], y = sites[i + 1], z = sites[i + 2], nx = sites[i + 3], nz = sites[i + 4];
          const dx = eye.x - x, dz = eye.z - z;
          if (dx * nx + dz * nz < -0.5) continue;
          const d2 = dx * dx + (eye.y - y) ** 2 + dz * dz;
          if (d2 >= range * range) continue;
          const candidate = pool[candidates.length] ??= { sites, offset: 0, distance: 0 };
          candidate.sites = sites;
          candidate.offset = i;
          candidate.distance = d2;
          candidates.push(candidate);
        }
      }
      const used = Math.min(candidates.length, mesh.instanceMatrix.count);
      if (candidates.length > used) candidates.sort((a, b) => a.distance - b.distance);
      for (let j = 0; j < used; j++) {
        const { sites, offset: i, distance } = candidates[j];
        const x = sites[i], y = sites[i + 1], z = sites[i + 2], nx = sites[i + 3], nz = sites[i + 4];
        // Collapse into the painted rail before switching to the flat façade.
        const d = 1 - 0.94 * THREE.MathUtils.smoothstep(distance, range * range * 0.49, range * range);
        m.set(nz, 0, nx * d, x, 0, 1, 0, y, -nx, 0, nz * d, z, 0, 0, 0, 1);
        mesh.setMatrixAt(j, m);
      }
      mesh.visible = used > 0;
      mesh.count = used;
      if (used) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
      }
      return mesh.castShadow && (before || mesh.visible);
    },
  };
}
