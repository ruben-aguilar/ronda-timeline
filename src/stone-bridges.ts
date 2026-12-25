import * as THREE from "three";
import type { Builder } from "./monuments";
import type { StoneBridge } from "./bridge-site";
import { surfaceHeight, Y_OFFSET, type Dem } from "./data";

type Stonework = Record<"stone" | "darkStone" | "masonry" | "iron" | "road", THREE.Material>;

/** The gallery photographs by Benjamin Smith and Diego Delso show the
 * paired overlooks, ironwork and radial masonry on Puente Viejo. The
 * smaller medieval crossing and the lost bridge use plain parapets. */
export function buildStoneBridge(b: Builder, mat: Stonework, site: StoneBridge, dem: Dem) {
  const { x, z, start, finish, halfWidth: w, deck, radius, yaw, lookouts } = site;
  const frame = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, deck, z);
  const spring = -site.crownDepth - radius;
  const width = finish - start, middle = (start + finish) * 0.5;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // Sample both faces of each abutment. A centreline profile can leave the
  // outer wall in mid-air where the rock falls away on one side.
  let bottom = spring;
  const ground = (u: number) => {
    let y = -1;
    for (const v of [-w, 0, w]) {
      y = Math.min(y, surfaceHeight(dem, x + c * u + s * v, -z + s * u - c * v) - Y_OFFSET - deck - 2.5);
    }
    bottom = Math.min(bottom, y);
    return y;
  };
  const wall = new THREE.Shape();
  wall.moveTo(start, -0.16);
  wall.lineTo(start, ground(start));
  for (let u = start + 1; u < -radius; u++) wall.lineTo(u, ground(u));
  wall.lineTo(-radius, Math.min(spring - 1, ground(-radius)));
  wall.lineTo(-radius, spring);
  wall.absarc(0, spring, radius, Math.PI, 0, true);
  wall.lineTo(radius, Math.min(spring - 1, ground(radius)));
  for (let u = radius + 1; u < finish; u++) wall.lineTo(u, ground(u));
  wall.lineTo(finish, ground(finish));
  wall.lineTo(finish, -0.16);
  wall.closePath();
  const body = new THREE.ExtrudeGeometry(wall, { depth: w * 2, bevelEnabled: false, curveSegments: 24 });
  b.add(body.translate(0, 0, -w), mat.masonry, frame);

  const box = (u: number, y: number, v: number, length: number, h: number, depth: number, material: THREE.Material) =>
    b.add(new THREE.BoxGeometry(length, h, depth).translate(u, y, v), material, frame);
  box(middle, -0.08, 0, width, 0.16, 2 * w, mat.road);
  const count = radius > 10 ? 47 : 31;
  const band = Math.min(1.18, 0.16 * radius);
  for (const side of [-1, 1]) {
    // Wedge-shaped voussoirs, with a slightly larger keystone at the crown.
    for (let k = 0; k < count; k++) {
      const a = Math.PI * (k + 0.012) / count, end = Math.PI * (k + 0.988) / count;
      const outer = radius + band * (k === (count - 1) / 2 ? 1.19 : 1);
      const corner = (r: number, angle: number) => new THREE.Vector2(r * Math.cos(angle), spring + r * Math.sin(angle));
      const face = new THREE.Shape([corner(radius, a), corner(outer, a), corner(outer, end), corner(radius, end)]);
      const block = new THREE.ExtrudeGeometry(face, { bevelEnabled: false, depth: 0.18 });
      b.add(block.translate(0, 0, side * w - 0.09), k % 7 === 2 ? mat.darkStone : mat.stone, frame);
    }
    const edge = side * (w - 0.21);
    const parapet = (a: number, end: number) => {
      const centre = (a + end) * 0.5;
      box(centre, 0.48, edge, end - a, 0.96, 0.42, mat.masonry);
      box(centre, 1.028, edge, end - a, 0.14, 0.48, mat.darkStone);
    };
    if (!lookouts) {
      parapet(start, finish);
      continue;
    }
    // Transverse strips in the cobbled road, coping and the two open
    // railings on each side of the span.
    box(middle, 0.022, side * (w - 0.5), width, 0.046, 0.21, mat.stone);
    parapet(start, -6.4);
    parapet(-4, 4);
    parapet(6.4, finish);
    for (const at of [-5.2, 5.2]) {
      for (const offset of [-1.2, 1.2]) {
        const px = at + offset;
        box(px, 0.61, edge, 0.54, 1.22, 0.54, mat.darkStone);
        box(px, 1.24, edge, 0.58, 0.1, 0.58, mat.stone);
        b.add(new THREE.SphereGeometry(0.254, 16, 10).translate(px, 1.5, edge), mat.darkStone, frame);
      }
      box(at, -0.044, edge, 2.37, 0.11, 0.62, mat.stone);
      for (const y of [0.12, 1.01]) box(at, y, edge, 2.04, 0.047, 0.052, mat.iron);
      for (let i = -6; i <= 6; i++) box(at + i * 0.14, 0.52, edge, 0.023, 1, 0.023, mat.iron);
    }
  }
  if (lookouts) for (let u = -20; u <= 20; u += 2.5) {
    box(u, 0.002, 0, 0.18, 0.012, 2 * w - 1.2, mat.stone);
  }
  return deck + bottom;
}
