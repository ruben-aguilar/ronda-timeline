import { optionalImages } from "./images";
import * as THREE from "three";
import { constrainedDevice } from "./device";
import { Dem, elevation, Y_OFFSET } from "./data";
import type { Terrain } from "./terrain";

/** IGN MDT25 beyond the detailed 4 km city. Only the foreground casts shadows. */
export async function createSierra(dem: Dem, sun: THREE.Vector3, haze: THREE.Color, maxTextureSize: number,
  terrain: Pick<Terrain, "grain" | "wild">) {
  const path = constrainedDevice || maxTextureSize < 4096 ? "textures/mobile/sierra.webp" : "textures/sierra.webp";
  const [response, photo] = await Promise.all([
    fetch("data/sierra.bin"),
    optionalImages.loadAsync("textures/sierra-preview.webp").catch(() => optionalImages.loadAsync(path)),
  ]);
  if (!response.ok) throw new Error(`MDT25: HTTP ${response.status}`);
  const heights = new Uint16Array(await response.arrayBuffer());
  const sides = 4, segments = 128, stride = sides * segments, rings = 64;
  if (heights.length !== stride * rings) throw new Error("Incomplete MDT25 data");
  photo.anisotropy = 4;
  // Each side has its own UVs, with duplicated corners and padded borders.
  const rowSize = stride + sides;
  const positions = new Float32Array((rings + 2) * rowSize * 3);
  const uvs = new Float32Array((rings + 2) * rowSize * 2);
  const indices = new Uint16Array((rings + 1) * stride * 6);
  let offset = 0;
  for (let row = 0; row <= rings + 1; row++) {
    // The first strip overlaps the city from below, closing the edge at every LOD.
    const edge = (dem.size - dem.cell) / 2;
    const radius = row > 1 ? 2000 * Math.pow(8, (row - 1) / rings) : edge - (row === 0 ? 16 : 0);
    const v = Math.max(0, 1 - Math.sqrt(2000 / radius)) / (1 - Math.SQRT1_2 / 2);
    for (let side = 0; side < sides; side++) for (let i = 0; i <= segments; i++) {
      const t = 2 * i / segments - 1;
      const x = radius * (side === 0 ? t : side === 1 ? 1 : side === 2 ? -t : -1);
      const z = radius * (side === 0 ? -1 : side === 1 ? t : side === 2 ? 1 : -t);
      const k = (side * segments + i) % stride;
      const y = row > 1 ? heights[(row - 2) * stride + k] : elevation(dem, x, -z) - (row === 0 ? 24 : 0);
      const a = row * rowSize + side * (segments + 1) + i;
      positions.set([x, y - Y_OFFSET, z], a * 3);
      // Undo the radial mapping in export_scenery.py, including the 16 px gutters.
      uvs.set([(side % 2 + (16 + i / segments * 2016) / 2048) * 0.5,
        1 - (Math.floor(side / 2) + (16 + v * 992) / 1024) * 0.5], a * 2);
      if (row <= rings && i < segments) {
        indices.set([a, a + 1, a + rowSize, a + 1, a + 1 + rowSize, a + rowSize], offset);
        offset += 6;
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  // Light must be continuous where two sides of the atlas meet.
  const normal = geometry.attributes.normal;
  const combined = new THREE.Vector3(), other = new THREE.Vector3();
  for (let row = 0; row <= rings + 1; row++) for (let side = 0; side < sides; side++) {
    const a = row * rowSize + side * (segments + 1);
    const b = row * rowSize + ((side + sides - 1) % sides) * (segments + 1) + segments;
    combined.fromBufferAttribute(normal, a).add(other.fromBufferAttribute(normal, b)).normalize();
    for (const i of [a, b]) normal.setXYZ(i, combined.x, combined.y, combined.z);
  }
  const material = new THREE.ShaderMaterial({
    uniforms: { uPhoto: { value: photo }, uSun: { value: sun }, uHaze: { value: haze },
      tGrain: { value: terrain.grain }, uWild: terrain.wild },
    vertexShader: /* glsl */ `
      uniform vec3 uSun;
      varying vec2 vUV, vWorld;
      varying float vLight, vMist;
      void main() {
        vUV = uv;
        vWorld = position.xz;
        float range = distance(position, cameraPosition);
        float radius = max(abs(position.x), abs(position.z));
        float air = 1.0 - exp(-max(0.0, range - 800.0) * 0.000078);
        vMist = mix(air, 1.0, smoothstep(11800.0, 16000.0, radius));
        vLight = 0.30 + 0.83 * max(0.0, dot(normal, uSun));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uPhoto, tGrain;
      uniform float uWild;
      uniform vec3 uHaze, uSun;
      varying vec2 vUV, vWorld;
      varying float vLight, vMist;
      void main() {
        vec3 tint = mix(vec3(1.23, 0.93, 0.67), vec3(1.04, 0.99, 0.94), smoothstep(0.36, 0.57, uSun.y));
        vec3 land = sRGBTransferEOTF(texture2D(uPhoto, vUV)).rgb;
        if (uWild > 0.0) {
          // Use the preview for broad colour without copying present-day
          // field boundaries onto the distant prehistoric hills.
          float coarse = texture2D(tGrain, vWorld * (0.005 / 256.0)).r;
          float fine = texture2D(tGrain, vWorld * (0.026 / 256.0)).r;
          float grain = texture2D(tGrain, vWorld * (0.13 / 256.0)).r;
          float brush = smoothstep(0.27, 0.78, 0.58 * coarse + 0.42 * fine);
          vec3 soil = mix(vec3(0.46, 0.348, 0.206), vec3(0.121, 0.158, 0.071), brush);
          land = mix(land, soil * (0.73 + 0.54 * fine), uWild * 0.68);
          land *= 1.0 + (grain - 0.5) * 0.84 * uWild;
        }
        land *= tint * vLight;
        land *= mix(vec3(1.0), vec3(0.52, 0.71, 0.92), smoothstep(0.08, 0.6, vMist));
        gl_FragColor = vec4(mix(land, uHaze, vMist), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "Sierra de Ronda (MDT25)";
  mesh.renderOrder = 900;
  return {
    mesh,
    refine(invalidate: () => void) {
      if (photo.name === path) return;
      optionalImages.load(path, image => {
        image.anisotropy = 4;
        material.uniforms.uPhoto.value = image;
        photo.dispose();
        if (typeof ImageBitmap !== "undefined" && photo.image instanceof ImageBitmap) photo.image.close();
        invalidate();
      }, undefined, () => console.warn("Using the preview of the distant terrain."));
    },
  };
}
