import { datedTexture } from "./images";
import * as THREE from "three";
import { constrainedDevice } from "./device";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { metricUV, texturedMaterial } from "./textures";
import { bridge } from "./bridge-site";

/** Photo-guided reconstruction, aligned to OSM way 26698947; dimensions are approximate. */
export function createPuenteNuevo(): THREE.Group {
  const { deck, halfWidth } = bridge;
  const base = deck - 98;
  const photograph = datedTexture(constrainedDevice
    ? "textures/mobile/puente-nuevo.webp" : "textures/photo/puente-nuevo-original.jpg", 1700, [190, 156, 122]);
  photograph.anisotropy = 8;
  // Preserve the photographed facade while giving the exposed returns
  // a metric stone texture and tangent-space normals, even under the arches.
  const stone = texturedMaterial("ashlar", { roughness: 0.96, normalScale: 0.47, scale: 0.72 });
  const trim = stone;
  const paving = texturedMaterial("cobble", { albedo: [0.35, 0.33, 0.29], scale: 0.65, normalScale: 0.5 });
  stone.onBeforeCompile = (shader) => {
    shader.uniforms.tBridgePhoto = { value: photograph };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vBridgePos;\nvarying vec3 vBridgeNormal;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBridgePos = position;\nvBridgeNormal = normal;");
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
varying vec3 vBridgePos;
varying vec3 vBridgeNormal;
uniform sampler2D tBridgePhoto;
float photoX(float x) {
  if (x < -33.8) return mix(0.036, 0.070, clamp((x + 37.0) / 3.2, 0.0, 1.0));
  if (x < -20.2) return mix(0.070, 0.288, (x + 33.8) / 13.6);
  if (x < -9.0) return mix(0.288, 0.436, (x + 20.2) / 11.2);
  if (x < 9.0) return mix(0.436, 0.656, (x + 9.0) / 18.0);
  if (x < 20.2) return mix(0.656, 0.786, (x - 9.0) / 11.2);
  if (x < 33.8) return mix(0.786, 0.949, (x - 20.2) / 13.6);
  return mix(0.949, 0.976, clamp((x - 33.8) / 3.2, 0.0, 1.0));
}
float photoY(float y) {
  if (y < 35.0) return mix(0.985, 0.844, clamp((y - 21.0) / 14.0, 0.0, 1.0));
  if (y < 90.0) return mix(0.844, 0.356, (y - 35.0) / 55.0);
  if (y < 99.0) return mix(0.356, 0.242, (y - 90.0) / 9.0);
  if (y < 106.0) return mix(0.242, 0.213, (y - 99.0) / 7.0);
  if (y < 112.8) return mix(0.213, 0.133, (y - 106.0) / 6.8);
  return mix(0.133, 0.090, clamp((y - 112.8) / 6.2, 0.0, 1.0));
}`)
      .replace("#include <map_fragment>", `
vec3 bp = vBridgePos;
float px = photoX(bp.x);
float py = photoY(bp.y);
// The photograph's deck and spring lines slope slightly in perspective.
py += clamp(bp.x / 27.0, -1.0, 1.0) * 0.014 * smoothstep(90.0, 106.0, bp.y);
// Below the main spring line, compensate for the photographed piers' perspective.
px += (1.0 - smoothstep(35.0, 90.0, bp.y)) * 0.012;
// The outer lower faces are hidden by rock in the source photograph. Keep those
// surfaces within photographed masonry, instead of painting cliffs onto the bridge.
if (bp.y < 90.0 && abs(bp.x) > 9.0) {
  float pier = clamp((abs(bp.x) - 9.0) / 12.0, 0.0, 1.0);
  px = bp.x < 0.0 ? mix(0.436, 0.310, pier) : mix(0.662, 0.755, pier);
  // Continue through a stone patch on the outer abutments. A clamped single
  // image column would smear into horizontal stripes across these wide faces.
  if (abs(bp.x) > 21.0) {
    float abutment = clamp((abs(bp.x) - 21.0) / 16.0, 0.0, 1.0);
    px = bp.x < 0.0 ? mix(0.310, 0.390, abutment) : mix(0.755, 0.690, abutment);
  }
}
// The physical stone courses continue over the deck, arch interiors and
// returns, where the facade photo contains no useful depth information.
vec3 blocks = texture2D(map, vMapUv).rgb;
float pores = clamp(dot(blocks, vec3(0.299, 0.587, 0.114)) / 0.25, 0.38, 1.55);
vec3 faceColour = sRGBTransferEOTF(texture2D(tBridgePhoto, vec2(px, 1.0 - clamp(py, 0.07, 0.985)))).rgb;
float facade = smoothstep(0.65, 0.90, abs(normalize(vBridgeNormal).z))
  * (1.0 - smoothstep(117.1, 118.7, bp.y)) * smoothstep(20.0, 24.0, bp.y);
vec3 faceStone = mix(faceColour, vec3(dot(faceColour, vec3(0.3, 0.59, 0.11))), 0.22)
  * vec3(0.73, 0.82, 0.89) * mix(1.0, pores, 0.35);
vec3 cutStone = mix(vec3(0.32, 0.205, 0.118), vec3(0.49, 0.35, 0.235),
  smoothstep(30.0, 118.0, bp.y)) * pores;
float recess = 1.0 - smoothstep(1.0, 8.0, abs(bp.z));
float damp = 1.0 - smoothstep(21.0, 34.0, bp.y);
diffuseColor.rgb *= mix(cutStone, faceStone, facade)
  * (1.0 - recess * 0.52) * (1.0 - damp * 0.32);
`);
  };
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    if (!parts.has(material)) parts.set(material, []);
    parts.get(material)!.push(metricUV(geometry));
  };
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, material = trim) =>
    add(new THREE.BoxGeometry(w, h, d).translate(x, y, z), material);
  const opening = (x: number, floor: number, spring: number, radius: number) => {
    const path = new THREE.Path();
    path.moveTo(x - radius, floor);
    path.lineTo(x - radius, spring);
    path.absarc(x, spring, radius, Math.PI, 0, true);
    path.lineTo(x + radius, floor);
    path.closePath();
    return path;
  };
  const arches = [
    { x: 0, floor: base - 2, spring: base + 4, radius: 6 },
    { x: 0, floor: base + 14, spring: deck - 29, radius: 9 },
    { x: -27, floor: deck - 27, spring: deck - 13, radius: 6.8 },
    { x: 27, floor: deck - 27, spring: deck - 13, radius: 6.8 },
  ];
  const outline = new THREE.Shape([
    new THREE.Vector2(-37, base - 5), new THREE.Vector2(37, base - 5),
    new THREE.Vector2(37, deck), new THREE.Vector2(-37, deck),
  ]);
  for (const arch of arches) outline.holes.push(opening(arch.x, arch.floor, arch.spring, arch.radius));
  add(new THREE.ExtrudeGeometry(outline, { depth: halfWidth * 2, bevelEnabled: false, curveSegments: 32 })
    .translate(0, 0, -halfWidth), stone);

  for (const face of [-1, 1]) {
    const z = face * (halfWidth + 0.24);
    // Separate wedge-shaped stones give the arch rings real depth and radial joints.
    for (const arch of arches) {
      const count = arch.radius > 8 ? 25 : 19;
      for (let i = 0; i < count; i++) {
        const a = i * Math.PI / count + 0.006, b = (i + 1) * Math.PI / count - 0.006;
        const wedge = new THREE.Shape();
        const outer = arch.radius + 1.1;
        wedge.moveTo(arch.x + Math.cos(a) * arch.radius, arch.spring + Math.sin(a) * arch.radius);
        wedge.absarc(arch.x, arch.spring, arch.radius, a, b, false);
        wedge.lineTo(arch.x + Math.cos(b) * outer, arch.spring + Math.sin(b) * outer);
        wedge.absarc(arch.x, arch.spring, outer, b, a, true);
        wedge.closePath();
        add(new THREE.ExtrudeGeometry(wedge, { depth: 0.55, bevelEnabled: false, curveSegments: 2 })
          .translate(0, 0, z - 0.275), trim);
      }
    }
    for (const side of [-1, 1]) {
      const pier = new THREE.Shape([
        new THREE.Vector2(side * 9, base + 10), new THREE.Vector2(side * 21, base + 10),
        new THREE.Vector2(side * 19.2, deck - 30), new THREE.Vector2(side * 9, deck - 30),
      ]);
      add(new THREE.ExtrudeGeometry(pier, { depth: 1.3, bevelEnabled: false })
        .translate(0, 0, face > 0 ? halfWidth - 0.1 : -halfWidth - 1.2), stone);
      for (const y of [base + 11, base + 13, deck - 33, deck - 30])
        box(12.1, 0.55, 1.8, side * 15, y, face * (halfWidth + 0.55));
      // Pilasters extend up to the cornice at the sides of the central chamber.
      box(1.0, 25, 0.6, side * 18.5, deck - 13.5, z);
      box(1.65, 0.6, 1, side * 18.5, deck - 26.2, z);
    }
    box(74.8, 0.8, 1.0, 0, deck - 1.8, z);
    box(36, 0.45, 0.75, 0, deck - 16.8, z);
    box(18.5, 0.45, 0.9, 0, base + 13.8, z);
    box(18.3, 0.32, 0.7, 0, base + 12.95, z);
    // Align the small relief pieces to the window in the photograph; do not cover
    // its real wood and ironwork with an opaque black rectangle.
    for (const side of [-1, 1]) box(0.28, 3.4, 0.4, side * 1.12, deck - 10.6, z);
    box(2.8, 0.3, 0.7, 0, deck - 12.5, z);
    const pediment = new THREE.Shape([new THREE.Vector2(-1.7, deck - 8.1), new THREE.Vector2(1.7, deck - 8.1), new THREE.Vector2(0, deck - 6.8)]);
    add(new THREE.ExtrudeGeometry(pediment, { depth: 0.55, bevelEnabled: false }).translate(0, 0, z - 0.275), trim);
    // Stone parapets with coping. Small blocks create a readable silhouette at street level.
    box(74, 1.1, 0.65, 0, deck + 0.65, face * (halfWidth - 0.33));
    // The parapet has slender projecting piers at the principal spans.
    for (const x of [-28, -10, 10, 28]) {
      box(0.76, 1.32, 0.9, x, deck + 0.66, face * (halfWidth - 0.33));
      box(0.86, 0.24, 1.05, x, deck + 1.44, face * (halfWidth - 0.33));
    }
    box(74.3, 0.22, 0.85, 0, deck + 1.3, face * (halfWidth - 0.33));
    for (const x of [-36, -18.5, 18.5, 36]) box(1.3, 1.6, 1.0, x, deck + 0.8, face * (halfWidth - 0.33));
    box(74, 0.18, 1.65, 0, deck + 0.19, face * 6.05, paving);
  }
  box(74, 0.12, 10.5, 0, deck + 0.08, 0, paving);
  const group = new THREE.Group();
  group.name = "Puente Nuevo detailed masonry";
  // OSM road axis: local +X points south-east along the bridge.
  group.position.set(bridge.x, 0, bridge.z);
  group.rotation.y = bridge.yaw;
  for (const [material, geometries] of parts) {
    const merged = mergeGeometries(geometries.map(g => g.index ? g.toNonIndexed() : g), false)!;
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    for (const geometry of geometries) geometry.dispose();
  }
  return group;
}
