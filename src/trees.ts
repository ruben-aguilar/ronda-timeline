import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Dem, elevation, surfaceHeight, Y_OFFSET } from "./data";

/** Leaf silhouettes are shared by all trees: no external asset or per-tree texture. */
function canopyTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  let seed = 73;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // Overlap small sprays of leaves. The denser, shaded interior stays visible in
  // the smallest mip levels while individual leaves break up the outer edge.
  for (let cluster = 0; cluster < 62; cluster++) {
    const angle = rnd() * Math.PI * 2, radius = Math.sqrt(rnd()) * 94;
    const x = 128 + Math.cos(angle) * radius, y = 128 + Math.sin(angle) * radius * 0.92;
    const width = 13 + rnd() * 15;
    const tone = 38 + rnd() * 13 - (y - 128) * 0.085;
    for (let leaf = 0; leaf < 72; leaf++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * width;
      const lx = x + Math.cos(a) * r, ly = y + Math.sin(a) * r * 0.77;
      const light = tone + rnd() * 20 + (y - ly) * 0.62;
      ctx.fillStyle = `hsl(${66 + rnd() * 29} 15% ${light}%)`;
      ctx.beginPath();
      ctx.ellipse(lx, ly, 1.28 + rnd() * 3.45, 0.91 + rnd() * 1.69, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

let canopyMultisampling = false;

/** Alpha-to-coverage only smooths edges when the scene target has MSAA samples. */
export function setCanopyMultisampling(enabled: boolean) {
  canopyMultisampling = enabled;
  if (sharedCanopy && sharedCanopy.material.alphaToCoverage !== enabled) {
    sharedCanopy.material.alphaToCoverage = enabled;
    sharedCanopy.material.needsUpdate = true;
  }
}

let sharedCanopy: {
  geometry: THREE.BufferGeometry;
  distant: THREE.BufferGeometry;
  sprays: THREE.BufferGeometry;
  full: THREE.BufferGeometry;
  material: THREE.MeshLambertMaterial;
} | undefined;

export function createCanopy() {
  if (sharedCanopy) return sharedCanopy;
  const planes: THREE.BufferGeometry[] = [];
  // Overlapping small leaf clusters make a volume without a solid polygon silhouette.
  // The golden-angle distribution avoids the visible cross of three full-crown cards.
  // Keep the clusters close enough to fill the centre without adding more cards.
  for (let i = 0; i < 8; i++) {
    const y = 1 - 2 * (i + 0.5) / 8;
    const radial = Math.sqrt(1 - y * y), angle = i * 2.399963;
    const plane = new THREE.PlaneGeometry(1.52, 1.38)
      .rotateX(-Math.asin(y) * 0.84).rotateY(Math.PI / 2 - angle + 0.24)
      .translate(Math.cos(angle) * radial * 0.41, y * 0.46, Math.sin(angle) * radial * 0.41);
    planes.push(plane);
  }
  const crownGeo = mergeGeometries(planes)!;
  for (const plane of planes) plane.dispose();
  // At a distance the crown projects to just a few pixels. Two upright sprays
  // and a cap retain volume from the valley as well as in the top-down view.
  const farPlanes = [
    new THREE.PlaneGeometry(2.17, 2.05).rotateX(-0.22),
    new THREE.PlaneGeometry(2.17, 2.05).rotateX(0.24).rotateY(Math.PI / 2),
    new THREE.PlaneGeometry(2.14, 2.14).rotateX(-Math.PI / 2).translate(0, 0.2, 0),
  ];
  const distant = mergeGeometries(farPlanes)!;
  for (const plane of farPlanes) plane.dispose();
  // Short, overlapping shoots break up the edge of a close crown. Orient
  // them around the tree so they keep their volume when viewed from below.
  const shoots: THREE.PlaneGeometry[] = [];
  const count = 41;
  for (let i = 0; i < count; i++) {
    const y = 1 - (i + 0.5) * (1.92 / count);
    const radial = Math.sqrt(1 - y * y);
    const angle = i * 2.399963 + 0.17 * Math.cos(i * 13);
    const size = 0.59 + 0.12 * Math.sin(3.85 * i);
    const radius = 0.707 + 0.084 * Math.sin(i * 1.78);
    const shoot = new THREE.PlaneGeometry(size, size * 0.9, 2, 2);
    const pos = shoot.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const u = pos.getX(k), v = pos.getY(k);
      pos.setZ(k, -1.3 * (u * u + v * v));
    }
    shoots.push(shoot
      .rotateZ(i * 2.83)
      .rotateX(-Math.asin(y) + 0.39 * Math.sin(1.19 * i))
      .rotateY(Math.PI / 2 - angle + 0.38 * Math.cos(2.34 * i))
      .translate(Math.cos(angle) * radial * radius, y * radius, Math.sin(angle) * radial * radius));
  }
  const sprays = mergeGeometries(shoots)!;
  for (const shoot of shoots) shoot.dispose();
  const normal = new THREE.Vector3();
  for (const geometry of [crownGeo, distant, sprays]) {
    const { position, normal: normals } = geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      normal.fromBufferAttribute(position, i);
      normal.y = normal.y * 0.78 + 0.48;
      normal.normalize();
      normals.setXYZ(i, normal.x, normal.y, normal.z);
    }
  }
  const full = mergeGeometries([crownGeo, sprays])!;
  const crownMat = new THREE.MeshLambertMaterial({
    map: canopyTexture(), side: THREE.DoubleSide,
    alphaTest: 0.38, alphaToCoverage: canopyMultisampling,
  });
  crownMat.onBeforeCompile = (shader) => {
    // Leaf cards represent a volume: keep the outward canopy normal on both sides.
    shader.vertexShader = shader.vertexShader.replace("#include <color_vertex>", `#include <color_vertex>
      vColor.rgb *= mix(vec3(0.52, 0.60, 0.66), vec3(1.17, 1.15, 1.02), smoothstep(-0.85, 0.72, position.y));`);
    shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_begin>",
      "#include <normal_fragment_begin>\nnormal *= faceDirection;");
  };
  sharedCanopy = { geometry: crownGeo, distant, sprays, full, material: crownMat };
  return sharedCanopy;
}

/** Illustrative cover on the plateau before the first modelled settlement.
 * The same bilinear noise drives the ground colours in the terrain shader.
 * A fixed, scattered order lets us thin the cover by changing one draw count.
 */
export function createPlateauScrub(dem: Dem, grain: THREE.DataTexture) {
  const bytes = grain.image.data as Uint8Array;
  const sample = (i: number, j: number) => bytes[(i & 255) + (j & 255) * 256] / 255;
  const noise = (x: number, z: number) => {
    const i = Math.floor(x - 0.5), j = Math.floor(z - 0.5);
    const u = x - i - 0.5, v = z - j - 0.5;
    return (sample(i, j) * (1 - u) + sample(i + 1, j) * u) * (1 - v) +
      (sample(i, j + 1) * (1 - u) + sample(i + 1, j + 1) * u) * v;
  };
  let seed = 25000;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const spots: number[] = [];
  for (let i = 0; i < 52_000; i++) {
    const x = random() * 2030 - 920, z = random() * 2180 - 1280;
    const patch = 0.68 * noise(x * 0.013, z * 0.013) + 0.32 * noise(x * 0.041, z * 0.041);
    if (patch < 0.51 || random() > (patch - 0.51) * 3.2) continue;
    const y = surfaceHeight(dem, x, -z) - Y_OFFSET;
    const edge = Math.hypot(x - 95, z + 190);
    if (random() > THREE.MathUtils.smoothstep(y, 70, 118) * (1 - THREE.MathUtils.smoothstep(edge, 630, 1010))) continue;
    const dx = surfaceHeight(dem, x + 3, -z) - surfaceHeight(dem, x - 3, -z);
    const dz = surfaceHeight(dem, x, -z + 3) - surfaceHeight(dem, x, -z - 3);
    if (dx * dx + dz * dz > 9) continue;
    spots.push(x, y, z, patch);
  }
  const { geometry, material } = createCanopy();
  const shrubs = new THREE.InstancedMesh(geometry, material, spots.length / 4);
  const m = new THREE.Matrix4(), scale = new THREE.Vector3(), colour = new THREE.Color();
  for (let i = 0; i < spots.length; i += 4) {
    const r = 0.72 + random() ** 2 * (1.12 + spots[i + 3] * 2.62);
    const h = r * (0.46 + random() * 0.58);
    m.makeRotationY(random() * Math.PI).scale(scale.set(r, h, r * 0.9));
    m.setPosition(spots[i], spots[i + 1] + h * 0.44, spots[i + 2]);
    shrubs.setMatrixAt(i / 4, m);
    shrubs.setColorAt(i / 4, colour.setHSL(0.145 + random() * 0.077, 0.26 + random() * 0.22, 0.21 + random() * 0.17));
  }
  shrubs.name = "Early plateau scrub";
  shrubs.castShadow = shrubs.receiveShadow = true;
  shrubs.computeBoundingSphere();
  return shrubs;
}

/** Small spatial batches let the renderer reject trees outside the view. */
export function createTrees(dem: Dem, raw: Int16Array, inPark: (x: number, n: number) => boolean,
  inChannel: (x: number, n: number) => boolean) {
  const { geometry: crownGeo, distant, sprays, material: crownMat } = createCanopy();
  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.18, 1, 5, 1, true).translate(0, 0.5, 0);
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x625342 });
  const batches = new Map<string, number[]>();
  for (let i = 0; i < raw.length / 3; i++) {
    const x = raw[i * 3] / 8, n = raw[i * 3 + 1] / 8;
    if (inChannel(x, n)) continue;
    if (Math.hypot(x, n) < 600) {
      const slopeX = (elevation(dem, x + 3, n) - elevation(dem, x - 3, n)) / 6;
      const slopeN = (elevation(dem, x, n + 3) - elevation(dem, x, n - 3)) / 6;
      // A canopy detected in the aerial image may actually be on the cliff top.
      // Do not plant full-size trees on the near-vertical gorge faces beneath it.
      if (Math.hypot(slopeX, slopeN) > 1.25) continue;
    }
    // Keep the survey intact. When the park opens, its planted rows replace
    // only this batch, including the trees detected over the footways.
    const key = inPark(x, n) ? "park" : `${Math.floor(x / 400)},${Math.floor(n / 400)}`;
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key)!.push(i);
  }
  const tiles: { crowns: THREE.InstancedMesh; trunks: THREE.InstancedMesh; park: boolean }[] = [];
  const group = new THREE.Group();
  group.name = "Woodland tiles";
  const matrix = new THREE.Matrix4(), q = new THREE.Quaternion(), scale = new THREE.Vector3(), pos = new THREE.Vector3();
  const axis = new THREE.Vector3(0, 1, 0), color = new THREE.Color();
  for (const [key, indices] of batches) {
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, indices.length);
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, indices.length);
    crowns.userData.treeIndices = trunks.userData.treeIndices = indices;
    for (let j = 0; j < indices.length; j++) {
      const i = indices[j], x = raw[i * 3] / 8, n = raw[i * 3 + 1] / 8, size = raw[i * 3 + 2] / 100;
      let seed = i + 1;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      const y = elevation(dem, x, n) - Y_OFFSET, r = 1.6 + size * 1.7, trunkH = 0.9 + size * 0.9;
      rnd(); // The first LCG sample is correlated with the source index.
      q.setFromAxisAngle(axis, rnd() * Math.PI * 2);
      scale.set(r * (0.9 + rnd() * 0.25), r * (0.8 + rnd() * 0.3), r * (0.9 + rnd() * 0.25));
      pos.set(x, y + trunkH + scale.y * 0.45, -n);
      matrix.compose(pos, q, scale);
      crowns.setMatrixAt(j, matrix);
      color.setHSL(0.205 + rnd() * 0.092, 0.16 + rnd() * 0.23, 0.33 + rnd() * 0.18);
      crowns.setColorAt(j, color);
      scale.set(1 + size * 0.5, trunkH + scale.y * 0.3, 1 + size * 0.5);
      pos.set(x, y - 0.3, -n);
      trunks.setMatrixAt(j, matrix.compose(pos, q, scale));
    }
    crowns.castShadow = crowns.receiveShadow = trunks.receiveShadow = true;
    crowns.computeBoundingSphere();
    // The three-card mesh extends a little further at the corners.
    crowns.boundingSphere!.radius += 3;
    trunks.computeBoundingSphere();
    if (key === "park") crowns.name = "Woodland before the Alameda";
    tiles.push({ crowns, trunks, park: key === "park" });
    group.add(crowns, trunks);
  }
  // A fixed-size instance buffer adds detail only to trees near eye level.
  // Reuse the source transforms and colours, including the 2022 tree edits.
  const close = new THREE.InstancedMesh(sprays, crownMat, 256);
  close.name = "Near woodland foliage";
  close.receiveShadow = true;
  close.visible = false;
  const lastEye = new THREE.Vector3(Infinity, 0, 0);
  let lastMap = false, lastPark = false;
  return {
    group, close,
    update(camera: THREE.Camera, detail: boolean, mapped: boolean, parkOpen: boolean) {
      const eye = camera.position;
      const refresh = detail && (eye.distanceToSquared(lastEye) > 4 || mapped !== lastMap || parkOpen !== lastPark);
      let used = 0;
      for (const { crowns, trunks, park } of tiles) {
        crowns.visible = !park || !parkOpen;
        if (!crowns.visible) { trunks.visible = false; continue; }
        const bounds = crowns.boundingSphere!;
        const distance = camera.position.distanceTo(bounds.center) - bounds.radius;
        trunks.visible = distance < (trunks.visible ? 360 : 310);
        crowns.geometry = distance < (crowns.geometry === crownGeo ? 560 : 490) ? crownGeo : distant;
        if (!refresh || distance > 86) continue;
        const data = crowns.instanceMatrix.array;
        for (let i = 0; i < crowns.count && used < close.instanceMatrix.count; i++) {
          const j = i * 16;
          if (data[j + 5] === 0) continue;
          const d2 = (data[j + 12] - eye.x) ** 2 + (data[j + 13] - eye.y) ** 2 + (data[j + 14] - eye.z) ** 2;
          if (d2 >= 86 * 86) continue;
          crowns.getMatrixAt(i, matrix);
          crowns.getColorAt(i, color);
          // Let the extra shoots retreat into the core before discarding them.
          const amount = 1 - 0.45 * THREE.MathUtils.smoothstep(d2, 58 * 58, 86 * 86);
          close.setMatrixAt(used, matrix.scale(scale.setScalar(amount)));
          close.setColorAt(used++, color);
        }
      }
      if (!detail) {
        close.visible = false;
        lastEye.x = Infinity;
      } else if (refresh) {
        lastEye.copy(eye);
        lastMap = mapped;
        lastPark = parkOpen;
        close.visible = used > 0;
        close.count = used;
        if (used) {
          close.instanceMatrix.needsUpdate = true;
          close.instanceColor!.needsUpdate = true;
          close.computeBoundingSphere();
        }
      }
    },
  };
}
