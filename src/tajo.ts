import * as THREE from "three";
import { Dem, surfaceHeight, Y_OFFSET } from "./data";
import { SKY_SAMPLE_GLSL } from "./sky";
import { texturedMaterial } from "./textures";

/** Use the scene clock for ripples. The river never requests a frame on its own. */
function riverSurface(grain: THREE.DataTexture, sky: Record<string, THREE.IUniform>, time: THREE.IUniform) {
  const material = new THREE.MeshStandardMaterial({
    color: 0x45645b, roughness: 0.53, side: THREE.DoubleSide,
  });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, sky, { tFlow: { value: grain }, uRiverTime: time });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aSpray;\nvarying vec3 vFlow;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFlow = vec3(uv, aSpray);");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        ${SKY_SAMPLE_GLSL}
        uniform sampler2D tFlow;
        uniform float uRiverTime;
        varying vec3 vFlow;
        vec3 glint;`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec2 flow = vec2(vFlow.x, vFlow.y - uRiverTime * 1.4);
        float riffle = texture2D(tFlow, flow * vec2(24.0, 1.32) / 256.0).r;
        float wave = texture2D(tFlow, flow * vec2(6.0, 4.7) / 256.0).r;
        float channel = texture2D(tFlow, vFlow.xy * vec2(3.5, 0.16) / 256.0).r;
        float edge = smoothstep(0.52, 1.0, abs(vFlow.x) + (wave - 0.5) * 0.32);
        vec3 n = inverseTransformDirection(normalize(vNormal), viewMatrix);
        float cascade = 1.0 - smoothstep(0.45, 0.98, abs(n.y));
        float foam = smoothstep(0.41, 0.93, riffle * 0.42 + wave * 0.25 + channel * 0.33 + 0.14 * cascade);
        diffuseColor.rgb *= 0.57 + 0.67 * wave;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.68, 0.63), foam * (0.15 + 0.76 * cascade));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.078, 0.064, 0.041) * (0.56 + riffle), edge);
        // Flow accelerates over the lip. Narrow filaments open onto the
        // darker pool below. At the banks the stone remains visible.
        float fleck = texture2D(tFlow, vec2(vFlow.x * 73.0 + wave * 1.6,
          (vFlow.y - 6.5 * uRiverTime) * 4.7) / 256.0).r;
        float spray = vFlow.z * smoothstep(0.32, 0.71, 0.39 * riffle + 0.32 * fleck + 0.29 * wave);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.097, 0.102), vFlow.z * 0.74);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.49, 0.63, 0.64), spray);
        vec3 ray = -inverseTransformDirection(normalize(vViewPosition), viewMatrix);
        vec3 ripple = normalize(vec3(0.16 * (wave - 0.5), 1.0, 0.19 * (riffle - 0.5)));
        float fresnel = pow(1.0 - abs(dot(ray, ripple)), 4.0);
        glint = min(sampleSky(reflect(ray, ripple)), vec3(1.6)) * (1.0 - edge)
            * (0.015 + 0.13 * fresnel) * (1.0 - cascade)
            + vec3(0.13, 0.16, 0.17) * spray;`)
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += glint;");
  };
  return material;
}

/** Ground-following surfaces on mapped lines. Widths are visual estimates. */
export async function createTajo(dem: Dem, grain: THREE.DataTexture, sky: Record<string, THREE.IUniform>) {
  const data: { lines: { kind: string; points: [number, number][] }[] } = await (await fetch("data/tajo.json")).json();
  const group = new THREE.Group();
  group.name = "Tajo river and paths";
  const pathMaterial = texturedMaterial("cobble", { albedo: [0.47, 0.42, 0.33], normalScale: 0.45, scale: 0.7 });
  const paths = { positions: [] as number[], uv: [] as number[], indices: [] as number[] };
  const river = { positions: [] as number[], uv: [] as number[], indices: [] as number[] };
  // Mark 2 m cells under the actual channel. Dark water in the aerial photo
  // is easily mistaken for tree crowns, particularly below the bridge.
  const channel = new Set<number>();
  const cell = (x: number, n: number) => Math.round(x / 2) + 4096 * Math.round(n / 2);
  const spray: number[] = [];
  const ground = (x: number, n: number) => surfaceHeight(dem, x, n) - Y_OFFSET;
  const crest = ground(-10.2, -37.2) + 0.31;
  const fallDistance = (p: THREE.Vector3) =>
    dem.gorge && Math.abs(p.x + 14) < 12 && Math.abs(p.z + 41) < 12
      ? (-p.x - p.z - 47.4) * Math.SQRT1_2 : -Infinity;
  const rocks: THREE.Matrix4[] = [];
  let seed = 151;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const dir = new THREE.Vector3();
  for (const line of data.lines) {
    if (line.points.length < 2) continue;
    const water = line.kind === "river";
    const output = water ? river : paths;
    const points = line.points.map(([x, n]) => new THREE.Vector3(x, 0, n));
    const curve = new THREE.CatmullRomCurve3(points);
    const count = Math.ceil(curve.getLength() / (water ? 0.8 : 1.5));
    curve.arcLengthDivisions = Math.max(200, 2 * count);
    const samples = curve.getSpacedPoints(count);
    const profile = samples.map(point => ground(point.x, point.z));
    if (water) {
      // Pond behind each sill. A scan from the outlet prevents the water
      // surface running uphill over small variations in the riverbed.
      for (let i = count; i >= 0; i--) {
        const drop = (profile[i] - (profile[i + 1] ?? profile[i])) / 0.8;
        const top = profile[i] + 0.24 + THREE.MathUtils.clamp(drop * 0.42, 0, 0.9);
        // Estimated horizontal speed from the run to the plunge pool
        // below the lower arch in scripts/export_gorge.py.
        const s = fallDistance(samples[i]);
        const falling = s >= 0 && s < 8
          ? crest - 4.905 * (s / 4.65) ** 2 : -Infinity;
        profile[i] = Math.max(top, profile[i + 1] ?? top, falling);
      }
    }
    let distance = 0;
    samples.forEach((point, i) => {
      const before = samples[i - 1] ?? point;
      const after = samples[i + 1] ?? point;
      distance += Math.hypot(point.distanceTo(before), water && i ? profile[i] - profile[i - 1] : 0);
      dir.subVectors(after, before).normalize();
      const start = output.positions.length / 3;
      const height = profile[i];
      const grade = ((profile[i - 1] ?? height) - (profile[i + 1] ?? height)) / Math.max(0.1, before.distanceTo(after));
      const s = water ? fallDistance(point) : -Infinity;
      const jet = THREE.MathUtils.smoothstep(s, -3, 0) * (1 - THREE.MathUtils.smoothstep(s, 6.8, 8));
      const pool = THREE.MathUtils.smoothstep(s, 6, 8) * (1 - THREE.MathUtils.smoothstep(s, 10, 15));
      const depth = water ? Math.min(1.6, height - ground(point.x, point.z)) : 0;
      if (water) {
        const width = 3 + 1.8 * pool;
        for (let x = Math.ceil((point.x - width) / 2); x <= (point.x + width) / 2; x++) {
          for (let n = Math.ceil((point.z - width) / 2); n <= (point.z + width) / 2; n++) {
            if ((2 * x - point.x) ** 2 + (2 * n - point.z) ** 2 <= width ** 2) channel.add(cell(x * 2, n * 2));
          }
        }
      }
      // Shared cross-sections close the triangular gaps at bends. Let banks
      // intersect the water instead of laying a flat strip above the gorge.
      for (const side of [-1, 0, 1]) {
        const width = water ? 1.67 + 0.53 * Math.sin(distance * 0.35 + side) + 0.2 * Math.sin(distance * 1.25)
          + Math.min(1.18, grade * 0.8) + depth * 0.56 + pool * 2.2 : 0.75;
        const half = jet ? THREE.MathUtils.lerp(width, 0.5 + 0.061 * s + 0.14 * Math.sin(distance * 3 + side), jet) : width;
        const x = point.x - dir.z * half * side, n = point.z + dir.x * half * side;
        const bank = ground(x, n);
        const y = water ? (side === 0 ? height : Math.min(height - 0.06, bank + 0.05 + jet * 4)) : bank + 0.14;
        output.positions.push(x, y, -n);
        output.uv.push(water ? side : (side + 1) * half, distance);
        if (water) spray.push(Math.round(255 * Math.max(jet * (side ? 0.49 : 1), pool * (side ? 0 : 0.63))));
        if (water && !jet && side && Math.abs(x) < 295 && Math.abs(bank - height) < 1.45 && random() < 0.23) {
          const r = 0.24 + 0.72 * random();
          rocks.push(new THREE.Matrix4().makeRotationY(random() * Math.PI)
            .scale(new THREE.Vector3(r, r * (0.48 + random() * 0.6), r * 1.5)).setPosition(x, bank, -n));
        }
      }
      if (i > 0) for (const a of [start - 3, start - 2]) {
        output.indices.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
      }
    });
  }
  const add = (source: typeof paths, material: THREE.Material) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(source.positions, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(source.uv, 2));
    geo.setIndex(source.indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  pathMaterial.side = THREE.DoubleSide;
  const pathMesh = add(paths, pathMaterial);
  const time = { value: 0 };
  const stream = add(river, riverSurface(grain, sky, time));
  stream.geometry.setAttribute("aSpray", new THREE.Uint8BufferAttribute(spray, 1, true));
  stream.name = "Guadalevín";
  const stones = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1),
    new THREE.MeshStandardMaterial({ roughness: 0.97 }), rocks.length);
  const color = new THREE.Color();
  rocks.forEach((m, i) => {
    stones.setMatrixAt(i, m);
    stones.setColorAt(i, color.setHex(0x907b65).multiplyScalar(0.38 + random() * 0.76));
  });
  stones.receiveShadow = true;
  group.add(stones);
  return { group, inChannel: (x: number, n: number) => channel.has(cell(x, n)), update(year: number, camera: THREE.Camera, dt: number) {
    time.value += dt;
    pathMesh.visible = year >= 2022;
    stones.visible = camera.position.lengthSq() < 720 ** 2;
  } };
}
