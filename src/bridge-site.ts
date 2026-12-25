import crossings from "./crossings.json";
import { Y_OFFSET } from "./data";

// Local +X follows the OSM road south-east over the gorge.
export const bridge = { x: 5.8, z: 25.9, yaw: Math.atan2(-51.4, 29.6), deck: 719 - Y_OFFSET, halfWidth: 7.5 };

// OSM roads at the two lower crossings. Use the same levels and axes
// as the modelled approaches in scripts/export_gorge.py.
function crossing({ x, n, bearingFromEast, deck, halfWidth, start, finish, radius, crownDepth }: typeof crossings.viejo) {
  return { x, z: -n, yaw: bearingFromEast * Math.PI / 180, deck: deck - Y_OFFSET,
    halfWidth, start, finish, radius, crownDepth };
}

export const stoneBridges = [
  { ...crossing(crossings.viejo), name: "Puente Viejo", from: 1614, open: 1616, end: Infinity, lookouts: true },
  { ...crossing(crossings.arabe), name: "Puente Árabe", from: 1290, open: 1300, end: Infinity, lookouts: false },
  // The lost 18th century span is illustrative.
  { ...bridge, name: "Primer puente", from: 1735, open: 1740, end: 1741,
    deck: 714 - Y_OFFSET, halfWidth: 4.5, start: -36, finish: 36, radius: 17, crownDepth: 4.7, lookouts: false },
];
export type StoneBridge = typeof stoneBridges[number];

const cos = Math.cos(bridge.yaw), sin = Math.sin(bridge.yaw);

export function bridgeHeight(x: number, z: number, margin = 0, year = 2026) {
  if (year >= 1793) {
    const along = Math.abs((x - bridge.x) * cos - (z - bridge.z) * sin);
    const across = Math.abs((x - bridge.x) * sin + (z - bridge.z) * cos);
    if (along <= 37 + margin && across <= bridge.halfWidth + margin) {
      return bridge.deck + (across < 5.25 ? 0.14 : 0.28);
    }
  }
  for (const site of stoneBridges) {
    if (year < site.open || year >= site.end) continue;
    const dx = x - site.x, dz = z - site.z;
    const c = Math.cos(site.yaw), s = Math.sin(site.yaw);
    const along = dx * c - dz * s;
    if (along >= site.start - margin && along <= site.finish + margin &&
      Math.abs(dx * s + dz * c) <= site.halfWidth + margin) return site.deck;
  }
  return -Infinity;
}
