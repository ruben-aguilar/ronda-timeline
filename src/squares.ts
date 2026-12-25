import * as THREE from "three";
import { buildFountain } from "./socorro";
import { Builder } from "./monuments";
import { MapPoint, masonryWall, terrainSurface } from "./modern-geometry";
import { metricUV, texturedMaterial, treeBark } from "./textures";
import { createCanopy } from "./trees";
import type { Dem } from "./data";
import { yieldToBrowser } from "./scheduling";

type Ground = (x: number, n: number) => number;

// A schematic bronze bull at OSM node 4742740376. Local +X faces east
// along the long axis of the stone base visible in the aerial image.
function bull(b: Builder, ground: Ground, stone: THREE.Material, x: number, n: number) {
  const y = ground(x, n);
  b.add(new THREE.BoxGeometry(3.89, 0.62, 1.91).translate(x, y + 0.04, -n), stone);
  b.add(new THREE.BoxGeometry(3.58, 0.59, 1.64).translate(x, y + 0.62, -n), stone);
  b.add(new THREE.BoxGeometry(3.74, 0.12, 1.77).translate(x, y + 0.96, -n), stone);
  const bronze = new THREE.MeshStandardMaterial({ color: 0x514a39, metalness: 0.37, roughness: 0.54 });
  const origin = new THREE.Matrix4().makeTranslation(x - 0.14, y + 1.02, -n);
  const form = (u: number, v: number, w: number, a: number, h: number, r: number, tilt = 0) =>
    b.addRaw(new THREE.SphereGeometry(1, 10, 7).scale(a, h, r).rotateZ(tilt).translate(u, v, w).applyMatrix4(origin), bronze);
  const taper = (start: number[], end: number[], base: number, tip: number) => {
    const p = new THREE.Vector3(...start), q = new THREE.Vector3(...end);
    const axis = q.clone().sub(p);
    const geo = new THREE.CylinderGeometry(tip, base, axis.length(), 7);
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(THREE.Object3D.DEFAULT_UP, axis.normalize()));
    b.addRaw(geo.translate(...p.lerp(q, 0.5).toArray()).applyMatrix4(origin), bronze);
  };
  form(-0.1, 1.14, 0, 1.09, 0.52, 0.43);
  form(0.66, 1.23, 0, 0.69, 0.54, 0.45, -0.18);
  form(1.29, 1.14, 0, 0.42, 0.32, 0.29, -0.87);
  form(1.54, 0.89, 0, 0.2, 0.17, 0.22);
  for (const s of [-1, 1]) {
    const z = s * 0.265;
    form(-0.8, 0.97, z, 0.34, 0.51, 0.23, -0.15);
    form(0.59, 1.02, z, 0.3, 0.54, 0.235, 0.24);
    for (const front of [false, true]) {
      const hip = front ? 0.62 : -0.82, knee = front ? 0.7 - s * 0.1 : -1.03 - s * 0.12;
      const hoof = knee - s * (front ? 0.17 : 0.06);
      taper([hip, 0.89, z], [knee, 0.43, z], 0.17, 0.085);
      taper([knee, 0.48, z], [hoof, 0.09, z], 0.09, 0.06);
      form(hoof + 0.038, 0.06, z, 0.13, 0.09, 0.097);
    }
    form(1.14, 1.26, s * 0.32, 0.095, 0.06, 0.18);
    taper([1.32, 1.33, s * 0.16], [1.42, 1.41, s * 0.54], 0.096, 0.051);
    taper([1.42, 1.41, s * 0.54], [1.66, 1.64, s * 0.61], 0.053, 0.006);
  }
  taper([-1.03, 1.39, 0], [-1.35, 0.89, 0.05], 0.068, 0.039);
  taper([-1.35, 0.9, 0.05], [-1.45, 0.43, 0.22], 0.044, 0.035);
  form(-1.45, 0.41, 0.22, 0.081, 0.19, 0.068, -0.25);
}

// A date palm in the Plaza Duquesa de Parcent. Curved stems carry tapered
// leaflets, with younger fronds standing above the spreading older leaves.
function palm(x: number, y: number, n: number, b: Builder, bark: THREE.Material) {
  const heights = Array.from({ length: 44 }, (_, i) =>
    new THREE.Vector2(0.29 + (i % 2) * 0.044 + 0.09 * Math.exp(-i / 3), i * 0.175 - 0.2));
  b.add(new THREE.LatheGeometry(heights, 10).translate(x, y, -n), bark);
  const pos: number[] = [], colors: number[] = [];
  const root = new THREE.Vector3(x, y + 7.06, -n);
  const drawLeaf = (p: THREE.Vector3, q: THREE.Vector3, tip: THREE.Vector3, light: number) => {
    pos.push(p.x, p.y, p.z, q.x, q.y, q.z, tip.x, tip.y, tip.z);
    for (const intensity of [light, light, light * 1.46]) colors.push(0.12 * intensity, 0.205 * intensity, 0.047 * intensity);
  };
  for (let i = 0; i < 28; i++) {
    const angle = i * 2.399963, age = (i + 0.5) / 28;
    const d = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    const sideways = new THREE.Vector3(-d.z, 0, d.x);
    const length = 1.18 + 2.58 * Math.sin(age * 2.47);
    const spine = (t: number) => {
      const p = root.clone().addScaledVector(d, length * t);
      p.y += (4.65 - 2.24 * age) * t - (1.5 + 2.72 * age) * t * t;
      return p;
    };
    for (let j = 0; j < 24; j++) {
      const t = j / 24, p = spine(t), q = spine(t + 1 / 24);
      const spread = 0.52 * Math.sin(Math.PI * t) ** 0.7;
      for (const side of [-1, 1]) {
        const tip = q.clone().addScaledVector(sideways, spread * side).addScaledVector(d, 0.3);
        tip.y += 0.04 - spread * age;
        drawLeaf(p, q, tip, 0.95 - 0.52 * age + 0.09 * Math.sin(j * i));
        const edge = p.clone().addScaledVector(sideways, side * 0.045);
        drawLeaf(edge, q, tip, 1.06 - 0.46 * age);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const leaves = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: true, side: THREE.DoubleSide, roughness: 0.78,
  }));
  leaves.castShadow = leaves.receiveShadow = true;
  return leaves;
}

/** Outlines traced on the PNOA imagery. Finish, trees and street fittings
 * are approximations. Use only with the present-day layer, near the viewer. */
export function createSquares(dem: Dem, ground: Ground, parent: THREE.Group, invalidate: () => void) {
  const paving = texturedMaterial("paving", { albedo: [0.52, 0.48, 0.42], normalScale: 0.52, scale: 0.46 });
  paving.onBeforeCompile = shader => {
    // Retain the joints at street level. Fade the alternating slab colours
    // at a distance to avoid a conspicuous chequerboard across the square.
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
      vec3 slabs = texture2D(map, vMapUv).rgb;
      vec3 tone = vec3(0.184, 0.188, 0.175);
      float distant = smoothstep(12.0, 81.0, vViewPosition.z);
      diffuseColor.rgb *= mix(slabs, tone, 0.23 + 0.55 * distant);`);
  };
  const road = texturedMaterial("gravel", { albedo: [0.25, 0.265, 0.272], normalScale: 0.13, scale: 0.84 });
  road.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
      vec3 aggregate = texture2D(map, vMapUv).rgb;
      vec3 wear = texture2D(map, vMapUv * 0.04).rgb;
      diffuseColor.rgb *= mix(aggregate, wear, 0.09);`);
  };
  const planted = texturedMaterial("gravel", { albedo: [0.159, 0.197, 0.074], normalScale: 0.45, scale: 1.9 });
  const kerb = texturedMaterial("ashlar", { albedo: [0.49, 0.45, 0.39], normalScale: 0.43, scale: 0.5 });
  const cobble = texturedMaterial("cobble", { albedo: [0.41, 0.36, 0.31], normalScale: 0.56, scale: 0.51 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x343532, roughness: 0.65, metalness: 0.37 });
  const bark = treeBark();
  function site(name: string, build: (options: {
    b: Builder;
    surface: (points: MapPoint[], material: THREE.Material, height?: number, angle?: number) => void;
    border: (points: MapPoint[]) => void;
    bollard: (x: number, n: number) => void;
    tree: (x: number, n: number, r: number, h: number) => void;
  }) => THREE.Mesh | void) {
    const b = new Builder();
    const crowns: THREE.Matrix4[] = [];
    const surface = (points: MapPoint[], material: THREE.Material, height = 0.065, angle = 0) => {
      const grid = dem.gorge && points.every(([x, n]) => Math.max(Math.abs(x), Math.abs(n)) < 495)
        ? dem.gorge : dem;
      const g = metricUV(terrainSurface(points, ground, grid.cell, grid.size, height));
      const tex = g.getAttribute("uv");
      const c = Math.cos(angle), s = Math.sin(angle);
      for (let i = 0; i < tex.count; i++) {
        const u = tex.getX(i), v = tex.getY(i);
        tex.setXY(i, u * c + v * s, -u * s + v * c);
      }
      // Adjacent clipped triangles share a smooth normal. Otherwise a
      // slightly rolling road shows a large diagonal across every DEM cell.
      const { position, normal } = g.attributes;
      const v = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i), n = -position.getZ(i);
        v.set(ground(x - 2.5, n) - ground(x + 2.5, n), 5, ground(x, n + 2.5) - ground(x, n - 2.5)).normalize();
        normal.setXYZ(i, v.x, v.y, v.z);
      }
      b.addRaw(g, material);
    };
    const border = (points: MapPoint[]) => {
      for (let i = 1; i < points.length; i++) {
        const [x, n] = points[i - 1], dx = points[i][0] - x, dn = points[i][1] - n;
        const steps = Math.ceil(Math.hypot(dx, dn) / 1.66);
        for (let j = 0; j < steps; j++) {
          const u = x + dx * j / steps, v = n + dn * j / steps;
          const a = new THREE.Vector3(u, ground(u, v), -v);
          const end = new THREE.Vector3(u + dx / steps, ground(u + dx / steps, v + dn / steps), -v - dn / steps);
          const edge = end.clone().sub(a);
          const block = new THREE.BoxGeometry(0.22, 0.3, edge.length() - 0.012).translate(0, 0.046, 0);
          b.add(block, kerb, new THREE.Matrix4().lookAt(end, a, THREE.Object3D.DEFAULT_UP).setPosition(a.lerp(end, 0.5)));
        }
      }
    };
    const bollard = (x: number, n: number) => {
      const y = ground(x, n);
      b.add(new THREE.CylinderGeometry(0.082, 0.115, 0.81, 8).translate(x, y + 0.37, -n), metal);
      b.add(new THREE.SphereGeometry(0.1, 8, 4).translate(x, y + 0.78, -n), metal);
    };
    const tree = (x: number, n: number, r: number, h: number) => {
      const y = ground(x, n);
      b.add(new THREE.CylinderGeometry(0.105, 0.2, h * 0.48, 7).translate(x, y + h * 0.24 - 0.2, -n), bark);
      for (let j = 0; j < 3; j++) {
        const radius = r * (1.0 - 0.2 * j);
        crowns.push(new THREE.Matrix4().makeRotationY(j * 1.8 + x)
          .scale(new THREE.Vector3(radius, h * 0.24, radius)).setPosition(x, y + h * (0.48 + j * 0.16), -n));
      }
    };
    const extra = build({ b, surface, border, bollard, tree });
    const group = b.build();
    group.name = name;
    for (const mesh of group.children) mesh.castShadow = ![paving, road, cobble, planted].includes((mesh as THREE.Mesh).material as THREE.MeshStandardMaterial);
    if (extra) group.add(extra);
    if (crowns.length) {
      const canopy = createCanopy();
      const mesh = new THREE.InstancedMesh(canopy.full, canopy.material, crowns.length);
      crowns.forEach((m, index) => {
        mesh.setMatrixAt(index, m);
        mesh.setColorAt(index, new THREE.Color().setHSL(0.224, 0.38, 0.21 + 0.04 * (index % 3)));
      });
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  }

  function gate() {
    return site("Almocábar approach", ({ surface, border, bollard, tree }) => {
      const walk: MapPoint[] = [[83, -717], [92, -720], [101, -719.7], [114, -717.6], [122, -717], [132, -718], [145, -722]];
      surface([...walk, [146, -720], [135, -716.8], [121, -715], [120, -707], [143, -705], [133, -701],
        [107, -695], [101, -708], [83, -711]], paving, 0.126, -0.078);
      surface([...walk, [150, -726.6], [132, -725], [128, -728], [126, -742], [100, -746], [88, -753],
        [84, -747], [89, -735], [88, -727], [82, -722]], road);
      border(walk);
      for (let i = 0; i < 14; i++) {
        const x = 91 + i * 2.4;
        if (Math.abs(x - 114.8) > 1.65) bollard(x, Math.min(-716.35, -719.2 + 0.14 * (x - 94)));
      }
      const garden: MapPoint[] = [[121.2, -715.34], [135, -716.8], [146, -720], [147, -703.4], [119, -705.75]];
      surface(garden, planted, 0.13);
      border(garden.slice(0, 3));
      for (const [x, n] of [[126.6, -711.3], [129.2, -711.76], [132.5, -710.45]]) tree(x, n, 1.32, 2.68);
      const island: MapPoint[] = [[109, -722], [117, -721.1], [119, -722.4], [112, -727.1], [109, -722]];
      surface(island.slice(0, -1), paving, 0.139);
      border(island);
      const bed: MapPoint[] = Array.from({ length: 24 }, (_, i) =>
        [101.8 + 4.71 * Math.cos(i * Math.PI / 12), -732.3 + 4.71 * Math.sin(i * Math.PI / 12)]);
      surface(bed, cobble, 0.128);
      surface(bed.map(([x, n]) => [101.8 + (x - 101.8) * 0.79, -732.3 + (n + 732.3) * 0.79]), planted, 0.149);
      border([...bed, bed[0]]);
      tree(102.2, -732.25, 3.52, 7.36);
    });
  }
  function church() {
    return site("Plaza Duquesa de Parcent", ({ b, surface, border, bollard, tree }) => {
      const park: MapPoint[] = [[22, -433.7], [38, -429], [52, -425], [60, -425], [66, -426], [67, -447]];
      surface([...park, [76, -447], [73.6, -410], [84, -408], [84, -397], [56, -405.2],
        [36, -412], [19, -420]], paving, 0.078, -0.293);
      border(park);
      for (let i = 0; i < 11; i++) bollard(25 + 2.8 * i, -431.45 + 0.78 * i);
      for (const [x, n] of [[29, -422], [32, -420.8], [35, -419.52], [69.9, -412.7], [70.8, -420.1], [72, -426.4]]) {
        tree(x, n, 1.5, 4.32);
      }
      tree(46.6, -426.6, 1.37, 10.4);
      tree(41.98, -428.08, 1.62, 12.27);
      return palm(55.9, ground(55.9, -423.7), -423.7, b, bark);
    });
  }
  function maestranza() {
    return site("Maestranza entrance", ({ b, surface, border, bollard, tree }) => {
      // Calle Virgen de la Paz and Plaza Teniente Arce. Approximate the
      // kerbs from OSM ways 1419111770 and 25746132 and the 2025 orthophoto.
      const west: MapPoint[] = [[-69.5, 213], [-59.4, 179.7], [-48.2, 140.9], [-46.7, 136.1], [-47.6, 131.67]];
      const east: MapPoint[] = [[-63.5, 213], [-53.4, 179.7], [-42.2, 140.9], [-38.3, 128.4]];
      const plaza: MapPoint[] = [[-71.4, 116.9], [-86, 109]];
      surface([...west, ...plaza, [-82.6, 103.1], [-69.7, 110.2], [-44.3, 126.2],
        [-41.7, 125.6], ...east.slice().reverse()], road, 0.062, 0.285);
      border([...west, ...plaza]);
      border(east);
      surface([...west, ...plaza, [-82.6, 103.1], [-94, 96.9], [-109, 91], [-128, 90.7], [-146.4, 106.2],
        [-131, 127], [-115, 134], [-97, 130], [-73, 142], [-72, 186], [-86.6, 215]], paving, 0.132, 0.55);
      surface([...east, [-34, 129], [-39.6, 149], [-48.7, 182.4], [-58, 213]], paving, 0.132, 0.285);
      for (let i = 0; i < 22; i++) {
        const n = 135.7 + i * 3.55;
        if (Math.abs(n - 175.5) > 5.8) bollard(-60 + (179.7 - n) * (n > 179.7 ? 0.303 : 0.289), n);
      }
      for (let i = 0; i < 10; i++) bollard(-51 - i * 3.47, 130.4 - i * 2.1);
      for (const n of [205.8, 194.4, 188.3, 176.2, 170.2, 164.9, 158.5, 152.5]) {
        const x = -52.23 + (179.7 - n) * (n > 179.7 ? 0.303 : 0.289);
        const bed: MapPoint[] = [[x - 0.55, n - 1.03], [x + 1.03, n - 0.55], [x + 0.55, n + 1.03], [x - 1.03, n + 0.55]];
        surface(bed, planted, 0.147);
        tree(x, n, 1.48 + 0.14 * Math.sin(n), 4.35 + 0.32 * Math.cos(x));
      }
      const x = -123.46, n = 111.1;
      const disc = (r: number): MapPoint[] => Array.from({ length: 36 }, (_, i) =>
        [x + r * Math.cos(i * Math.PI / 18), n + r * Math.sin(i * Math.PI / 18)]);
      surface(disc(4.35), cobble, 0.149);
      surface(disc(3.76), paving, 0.164, 0.55);
      bull(b, ground, kerb, x, n);
    });
  }
  function socorro() {
    return site("Fuente de Hércules", ({ b, tree, surface, bollard }) => {
      const tables = buildFountain(b, ground, kerb, metal);
      const plaza: MapPoint[] = [[22.4, 218.49], [28.3, 216.14], [31.06, 217.99], [26.44, 225.7]];
      for (const [x, n] of plaza) {
        const bed: MapPoint[] = Array.from({ length: 10 }, (_, i) =>
          [x + 0.82 * Math.cos(i * Math.PI / 5), n + 0.82 * Math.sin(i * Math.PI / 5)]);
        surface(bed, planted, 0.118);
        tree(x, n, 1.65 + 0.08 * Math.sin(x), 4.65 + 0.51 * Math.sin(n));
      }
      for (const [x, n] of [[8.73, 257.8], [14.1, 247.3], [18.2, 238.9], [22.4, 230.65],
        [31.6, 210.9], [35.7, 202.8], [-1.1, 252.36], [13.49, 224.1], [32.5, 234.2], [36.6, 226.24]]) {
        const y = ground(x, n);
        b.add(new THREE.CylinderGeometry(0.054, 0.094, 3.91, 8).translate(x, y + 1.94, -n), metal);
        b.add(new THREE.CylinderGeometry(0.11, 0.18, 0.73, 8).translate(x, y + 0.37, -n), metal);
        b.add(new THREE.CylinderGeometry(0.21, 0.11, 0.48, 6).translate(x, y + 4.1, -n), kerb);
        b.add(new THREE.ConeGeometry(0.29, 0.31, 6).translate(x, y + 4.49, -n), metal);
      }
      for (let i = 0; i < 9; i++) bollard(-11.97 + i * 3.24, 260.31 + i * 1.85);
      for (let i = 0; i < 5; i++) bollard(41.34 + i * 2.46, 190.23 + i * 1.68);
      return tables;
    });
  }
  function crossings() {
    return site("Puente Viejo approaches", ({ b, surface, bollard, tree }) => {
      // Calle Real, the turn onto Cuesta de Felipe V and the lower crossing.
      // Follow the fine gorge grid even where the 5 m survey spans a wall.
      const west: MapPoint[] = [[227.22, -141.87], [225.83, -150], [225.75, -153.3], [222.3, -161.3],
        [218.17, -176.1], [217.44, -181.16], [215.7, -182.13]];
      const east: MapPoint[] = [[230.99, -145.48], [231.53, -153.97], [227.46, -163.24],
        [223.4, -176.5], [222.19, -183.24], [217.2, -186.3]];
      surface([...west, ...east.slice().reverse()], cobble, 0.12, 0.26);
      b.addRaw(masonryWall(east, ground, 1.18, 0.51), kerb);
      b.addRaw(masonryWall(west, ground, 1.66, 0.57), kerb);
      surface([[244.58, -123.79], [244.83, -117.1], [252.8, -110.2], [263.5, -102.6], [268, -96.7],
        [270.2, -91.3], [273.3, -77.7], [282.5, -72.3], [290.3, -80.6], [275.8, -101.3],
        [259.61, -114.57], [248.35, -127.4]], cobble, 0.12, 0.81);
      b.addRaw(masonryWall([[248.35, -127.4], [259.61, -114.57], [265.5, -109.7]], ground, 1.12, 0.48), kerb);
      for (let i = 0; i < 6; i++) bollard(254 + i * 2.75, -111.46 + i * 2.83);
      tree(247.68, -116.24, 1.41, 6.16);
      surface([[252.33, -179.63], [254.39, -182.68], [251.6, -185.56], [250.7, -189.6],
        [247.17, -189.48], [247.7, -185], [248.77, -183.4]], cobble, 0.12, 0.66);
      surface([[276.38, -163.39], [278.44, -166.44], [291.3, -157.66], [298.11, -155.23],
        [296.74, -151.58], [289.95, -154.1]], cobble, 0.12, 0.6);
      // Outside wall of the bath precinct (OSM 1016968898), garden and paths.
      const wall: MapPoint[] = [[313.78, -223.68], [315.58, -223.28], [311.95, -212.87], [300.96, -200.87],
        [289.87, -196.93], [276.42, -189.98], [262.01, -187.96], [250.9, -191]];
      b.addRaw(masonryWall(wall, ground, 1.1, 0.83), kerb);
      surface([...wall, [260.7, -215.7], [265.21, -252.81], [287.67, -244.92], [297, -232.5]], planted);
      surface([[258.3, -194.8], [266.1, -190.6], [281.55, -194.05], [299.32, -201.5], [303, -207.91],
        [302.46, -222.7], [299.62, -222.4], [299.1, -206.63], [294.1, -202.23], [279.2, -196.1],
        [266.46, -193.18], [260, -196.1]], paving, 0.14);
      surface([[263.5, -216.24], [274.84, -215.7], [287.7, -226.4], [282.1, -230.96],
        [272.24, -236.6], [267.8, -244.7]], paving, 0.14, -0.49);
    });
  }
  function parador() {
    return site("Jardines del Parador", ({ b, surface, border, tree }) => {
      // Keep the mapped swimming pool and the western railing from modern.ts.
      // Use the 2025 aerial image for the path, lawn and shaded seating.
      const rim: MapPoint[] = [[-83.88, -41.43], [-79.1, -41.36], [-73, -40.12], [-69.4, -38.9],
        [-59, -31.1], [-50, -24.5], [-41.2, -16.4], [-28, -7.1]];
      const path: MapPoint[] = [[-93.7, -29.4], [-88.1, -36], [-84.5, -38.3], [-77, -37.7],
        [-70.9, -36], [-60, -28.43], [-51.7, -21.6], [-42.7, -14], [-30.5, -5.6]];
      surface([...path, [-54, -14.5], [-64, -3.5], [-83, -15], [-88, -25]], planted, 0.043);
      surface([[-95.7, -30.79], [-91.3, -36.3], [-88.81, -39.66], ...rim, ...path.slice().reverse()], paving, 0.089);
      surface([[-85.85, -27.77], [-85.7, -34.5], [-78.8, -36.81], [-71.5, -34.46],
        [-71.31, -27.28], [-78.96, -25.92]], paving, 0.079);
      border(path);
      b.addRaw(masonryWall(rim, ground, 0.92, 0.43), kerb);
      for (const [x, n, radius, height] of [[-63.1, -29.55, 1.18, 9.7], [-59.1, -25.8, 1.29, 11.1],
        [-74.9, -15.31, 2.22, 5.9], [-77.6, -19.4, 1.58, 4.1], [-56.1, -20.9, 2.58, 5.28]]) {
        tree(x, n, radius, height);
      }
      const shade = new THREE.MeshStandardMaterial({ color: 0xe8dfcd, roughness: 0.88 });
      for (const u of [-1.96, 1.96]) {
        const x = -67.62 + 0.841 * u, n = -21.45 + 0.542 * u;
        const y = ground(x + 1.65, n + 1.07) + 0.16;
        const axis = new THREE.Matrix4().makeRotationY(Math.atan2(0.542, 0.841)).setPosition(x, y, -n);
        b.add(new THREE.BoxGeometry(3.92, 2.9, 7.9).translate(0, -1.45, 0), kerb, axis);
        for (const z of [-1.98, 1.98]) {
          b.add(new THREE.CylinderGeometry(0.041, 0.061, 2.7, 7).translate(0, 1.35, z), metal, axis);
          b.add(new THREE.CylinderGeometry(0.074, 1.69, 0.56, 8).translate(0, 2.48, z), shade, axis);
          b.add(new THREE.CylinderGeometry(1.69, 1.68, 0.16, 8).translate(0, 2.2, z), shade, axis);
        }
      }
    });
  }
  const sites = [
    { x: 114, n: -716, build: gate },
    { x: 52, n: -422, build: church },
    { x: -58, n: 156, build: maestranza },
    { x: 19, n: 233, build: socorro },
    { x: 251, n: -166, build: crossings },
    ...(dem.gorge ? [{ x: -73, n: -20, build: parador }] : []),
  ].map(def => ({ ...def, y: ground(def.x, def.n), group: null as THREE.Group | null }));
  let preparing = false;
  return (camera: THREE.Camera) => {
    let changed = false;
    let nearest: typeof sites[number] | undefined;
    let closest = 380;
    for (const item of sites) {
      const distance = Math.hypot(camera.position.x - item.x, camera.position.z + item.n,
        camera.position.y - item.y);
      const show = distance < (item.group?.visible ? 430 : 380);
      if (!item.group && distance < closest) {
        nearest = item;
        closest = distance;
      }
      if (item.group && item.group.visible !== show) {
        item.group.visible = show;
        changed = true;
      }
    }
    // Several squares can enter range together. Build one between frames and
    // recheck the camera and date before making it visible or casting shadows.
    if (nearest && !preparing) {
      const site = nearest;
      preparing = true;
      void yieldToBrowser().then(() => {
        preparing = false;
        if (!parent.visible) return;
        site.group = site.build();
        site.group.visible = false;
        parent.add(site.group);
        invalidate();
      });
    }
    return changed;
  };
}
