import * as THREE from "three";
import { yieldToBrowser } from "./scheduling";
import { BuildingData, Dem, surfaceHeight, PartRecord } from "./data";
import { buildBlock, BlockData, Part } from "./building-geometry";
export { orientedBox, type OBB } from "./building-geometry";
import { createCityLight } from "./city-light";
import { createBalconies } from "./balconies";
import { constrainedDevice } from "./device";
import { LIMESTONE_GLSL } from "./cliffs";
import { pbr } from "./textures";
import { MODERN_PHOTO_GLSL } from "./modern-photo";

// One mesh per spatial block of Catastro buildings. Each building has two forms:
// - an old form, used before its Catastro year (the last rebuild): the number of floors and the
//   style (walls, windows, roof) follow the year on screen, from Iberian huts to 19th-century houses;
// - the modern form, used after it: Catastro floors and today's look.
// The shader picks the form, so moving the timeline changes every building at once.

export interface Buildings {
  balconies: ReturnType<typeof createBalconies>;
  mesh: THREE.Group;
  /** Sorted appearance years, for the building counter. */
  years: Float32Array;
  ready: Promise<void>;
  setYear(year: number, growYears: number): void;
}

// Only the colour pass uses facade coordinates and lighting. Share the
// growth and roof positions with the depth pass so both silhouettes agree.
const FACADE_VARYINGS = /* glsl */ `
varying float vFresh;
varying vec4 vFacade; // height above ground, wall height, wall (1) or roof (0), style year
varying vec3 vBPos;
varying vec3 vKH;     // kind, hash, local sky occlusion
varying vec3 vR;
varying float vHist;
varying float vIndustrial;
`;
const FACADE_ATTRIBUTE = /* glsl */ `
attribute vec3 aR;    // walls: (distance, length, balcony bays); pitched roofs: (along eave, down slope, slope length). Fixed point / 100.
`;
const VERTEX_HEAD = /* glsl */ `
attribute vec4 aInfo; // appear year, bottom Y (dm), kind (0 wall foot, 1 wall top, 2 flat roof, 3 historic roof, 4 clipped modern roof), foundation height (dm) and two flags
attribute vec4 aB;    // rebuild year, modern floors, 16-bit hash, 2 roof mode bits + 8 bits of local sky occlusion
uniform float uYear;
uniform float uGrow;

// Floors of the old form, by the year on screen.
float histFloors(float y, float h) {
  if (y < 711.0) return 1.0;
  if (y < 1485.0) return h > 0.62 ? 2.0 : 1.0;
  if (y < 1800.0) return h < 0.2 ? 1.0 : (h > 0.86 ? 3.0 : 2.0);
  if (y < 1900.0) return h < 0.12 ? 1.0 : (h > 0.7 ? 3.0 : 2.0);
  return h < 0.3 ? 2.0 : (h > 0.85 ? 4.0 : 3.0);
}
`;
const VERTEX_BODY = /* glsl */ `
float g = clamp((uYear - aInfo.x) / uGrow, 0.0, 1.0);
bool modern = uYear >= aB.x;
float variation = aB.z / 65535.0;
float floors = modern ? aB.y : min(aB.y, histFloors(uYear, variation));
float bottom = aInfo.y * 0.1;
float footing = floor(aInfo.w / 4.0) * 0.1;
float top = bottom + 3.0 + footing + floors * 3.1 + (variation - 0.5) * 0.6;
float kind = aInfo.z;
if (kind < 0.5) transformed.y = bottom;
else {
  // Modern walls extend to the clipped hip roof. Historical walls have
  // flat tops beneath the overhanging reconstruction.
  float yy = top + (kind < 1.5 && uYear >= 2022.0 ? transformed.y : 0.0);
  if (kind > 2.5) {
    float mode = mod(aB.w, 4.0);
    bool show = mode > 1.5 || (mode > 0.5 && !modern);
    // Earlier reconstructions retain their box roof; present-day roofs are clipped to cadastral rings.
    if (kind > 3.5) show = show && uYear >= 2022.0;
    else if (uYear >= 2022.0) show = false;
    yy = show ? top + transformed.y : bottom - ((kind > 3.5 || uYear >= 2022.0) ? 1000.0 : 1.0);
  }
  transformed.y = mix(bottom, yy, g);
}
`;
const FACADE_VERTEX = /* glsl */ `
vFresh = g > 0.0 ? 1.0 - clamp((uYear - aInfo.x) / (uGrow * 5.0), 0.0, 1.0) : 0.0;
vFacade = vec4(transformed.y - bottom - 3.0 - footing, top - bottom - 3.0 - footing, 1.0 - abs(normal.y), modern ? 3000.0 : uYear);
vBPos = transformed;
vKH = vec3(kind, variation, floor(aB.w / 4.0) / 255.0);
vR = aR * 0.01;
vHist = mod(aInfo.w, 2.0);
vIndustrial = uYear >= 2022.0 ? step(2.0, mod(aInfo.w, 4.0)) : 0.0;
`;

// Colour and facade by style year: walls, windows, doors, painted base, roof material.
const FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D tPlaster, tRoof, tMasonry;
uniform float uRoofPhoto;
${MODERN_PHOTO_GLSL}
${LIMESTONE_GLSL}
${FACADE_VARYINGS}
float gBump;
vec3 gReflection;
// Fade a narrow repeating strip to its mean coverage at sub-pixel sizes.
float bStripe(float x, float width, float footprint) {
  float edge = abs(fract(x + 0.5) - 0.5);
  float pixel = max(footprint, 0.0001);
  float coverage = clamp(0.5 + (0.5 * width - edge) / pixel, 0.0, min(1.0, width / pixel));
  return mix(coverage, width, smoothstep(0.28, 0.75, pixel));
}
// Integrate a rectangular opening over the pixel. Lighting a hard step in a
// height map would turn each sill into a dotted line of 2x2 fragment quads.
float bOpening(vec2 p, vec2 size, vec2 pixel) {
  vec2 a = clamp(0.5 + (size - abs(p)) / pixel, vec2(0.0), min(vec2(1.0), 2.0 * size / pixel));
  return a.x * a.y;
}
float bHash(vec2 p) {
  vec3 q = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float bNoise(vec2 p) { return tNoise(p); }
float lumOf(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 bPerturb(vec3 surfPos, vec3 n, float h, float face) {
  vec3 sx = dFdx(surfPos), sy = dFdy(surfPos);
  vec3 r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1) * face;
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * n - grad);
}
`;

// Colour and facade by style year. Walls: windows centred on each wall with frames, sills,
// lintel shadow, shutters, iron balconies and grilles, wooden doors, painted plinth, cornice
// and weathering. Roofs: curved tiles laid down the slope, ridge caps and eaves.
const FRAGMENT_COLOR = /* glsl */ `
float sy = vFacade.w;
float vWallH = vFacade.y;
float hsh = vKH.y;
bool isModern = sy > 2999.0;
float kindF = vKH.x;
float range = length(vViewPosition);
float close = 1.0 - smoothstep(90.0, 420.0, range);
bool isWall = vFacade.z > 0.5;
gBump = 0.0;
gReflection = vec3(0.0);

if (isWall && vFacade.x < -0.35) {
  // A visible downhill foundation is stone, without windows below street level.
  vec3 stone = texture2D(tMasonry, vec2(vR.x, vFacade.x) / 4.0).rgb;
  diffuseColor.rgb = stone * vec3(1.1, 1.15, 1.22);
  if (vFacade.x < -2.4) {
    vec3 n = normalize(cross(dFdx(vBPos), dFdy(vBPos)));
    vec2 px, pz;
    vec3 rock = limestone(vBPos, n.xz * n.xz, 0.0, 0.0, px, pz);
    float rockLine = -vFacade.x + (tNoise(vBPos.xz * 0.36) - 0.5) * 2.0;
    diffuseColor.rgb = mix(diffuseColor.rgb, rock * 0.74, smoothstep(3.4, 6.8, rockLine));
  }
  gBump = lumOf(stone) * 0.11;
} else if (isWall && vFacade.x > vWallH) {
  // Close cut roof edges with plaster, without another row of windows in the attic.
  vec3 plaster = texture2D(tPlaster, vec2(vR.x, vFacade.x) / 4.0).rgb;
  diffuseColor.rgb *= mix(0.9, 1.08, clamp(lumOf(plaster) / 0.4, 0.0, 1.0)) * (0.74 + 0.15 * hsh);
  gBump = lumOf(plaster) * 0.025;
} else if (isWall) {
  // ---------------------------------------------------------------- walls
  vec3 wc;
  if (isModern) wc = diffuseColor.rgb * (0.74 + 0.15 * hsh);
  else if (sy < -206.0) wc = mix(vec3(0.50, 0.42, 0.32), vec3(0.62, 0.53, 0.40), hsh);
  else if (sy < 711.0) wc = vec3(0.80, 0.70, 0.54) * (0.92 + 0.1 * hsh);
  else if (sy < 1485.0) wc = vec3(0.88, 0.83, 0.71) * (0.94 + 0.08 * hsh);
  else if (sy < 1900.0) wc = vec3(0.95, 0.93, 0.88) * (0.96 + 0.05 * hsh);
  else wc = hsh > 0.82 ? vec3(0.90, 0.78, 0.58) : vec3(0.96, 0.94, 0.90);
  if (vIndustrial > 0.5) wc = mix(vec3(0.58, 0.59, 0.58), vec3(0.78, 0.76, 0.68), hsh);
  float h = vFacade.x;
  vec2 pUV = vec2(vR.x, h) / 4.0 + vec2(hsh * 9.0, 0.0);
  float pl = lumOf(texture2D(tPlaster, pUV).rgb) / 0.4;
  wc *= mix(1.0, clamp(pl, 0.7, 1.25), 0.6);
  if (!isModern && sy < 711.0) wc *= 0.82 + 0.32 * bNoise(vec2(vR.x * 1.6, h * 3.0));
  gBump = pl * 0.006;

  // Weathering: dirt at the foot, darker under the eaves, faint vertical streaks.
  float streak = bNoise(vec2(vR.x * 2.3, 0.0)) * (1.0 - smoothstep(vWallH - 3.0, vWallH, h));
  wc *= 1.0 - 0.10 * streak * (isModern ? 0.5 : 1.0);
  wc *= mix(0.62, 1.0, smoothstep(-0.3, 1.6, h));

  // Window layout by period: bay width, window half width, window chance, window top (fraction of floor).
  // A recent cadastral date can be a renovation. Keep tall casements,
  // painted joinery and ironwork on low houses in the historic districts.
  bool restored = isModern && vHist > 0.5 && vIndustrial < 0.5 && vWallH < 13.0;
  vec4 st = restored ? vec4(3.65, 0.168 + hsh * 0.027, 0.91, 0.84)
          : isModern ? vec4(3.4, 0.27, 0.9, 0.82)
          : sy < -206.0 ? vec4(5.0, 0.0, 0.0, 0.0)
          : sy < 711.0 ? vec4(5.5, 0.09, 0.25, 0.62)
          : sy < 1485.0 ? vec4(5.0, 0.1, 0.3, 0.66)
          : sy < 1800.0 ? vec4(4.4, 0.17, 0.62, 0.76)
          : sy < 1950.0 ? vec4(3.8, 0.2, 0.8, 0.8)
          : vec4(3.4, 0.24, 0.85, 0.8);
  // Cadastral industrial buildings: sparse high windows and loading doors, not apartment balconies.
  if (vIndustrial > 0.5) st = vec4(7.0, 0.3, 0.4, 0.86);
  float len = vR.y;
  bool arcade = restored && vR.z > 0.5;
  float nb = arcade ? floor(vR.z + 0.5) : max(1.0, floor((len - 1.2) / st.x));
  float bw = max(0.1, (len - 1.2) / nb);
  float uu = vR.x - 0.6;
  float col = floor(uu / bw);
  float fx = fract(uu / bw);
  float floorIx = floor(max(h, 0.0) / 3.1);
  float fy = fract(max(h, 0.0) / 3.1);
  bool inWall = uu > 0.0 && uu < len - 1.2 && len > 2.6 && h > 0.0 && h < vWallH - 0.5;
  // A bay keeps one style across all its pixels, including angled walls.
  vec2 cell = vec2(col, floorIx) + floor(vec2(hsh * 953.0, len * 1.3));
  float r = bHash(cell);
  float hw = st.y * clamp(st.x / bw, 0.51, 1.16);
  vec2 aa = max(fwidth(vec2(uu / bw, h / 3.1)), vec2(0.0001));
  bool upper = floorIx > 0.5;
  bool balcony = (arcade && floorIx == 1.0) || (!isModern && sy >= 1780.0 && upper && r < 0.35);
  bool modernBalc = isModern && !restored && vIndustrial < 0.5 && upper && r > 0.6 && r < 0.78;
  float wTop = st.w;
  float wBot = balcony || modernBalc ? 0.04 : (restored ? 0.286 : 0.34);
  vec3 col3 = wc;
  vec3 joinery = hsh < 0.24 ? vec3(0.058, 0.114, 0.093)
    : (hsh < 0.66 ? vec3(0.129, 0.063, 0.029) : vec3(0.089, 0.084, 0.068));
  vec3 stoneTrim = hsh < 0.5 ? vec3(0.61, 0.50, 0.34) : vec3(0.70, 0.65, 0.54);

  // Doors on the ground floor.
  bool doorCell = !upper && sy >= 711.0 && (restored
    ? col == min(nb - 1.0, floor(nb * hsh)) : bHash(cell + 17.0) > (isModern ? 0.7 : 0.72));
  float dHalf = (isModern && !restored ? 0.21 : 0.17) * clamp(st.x / bw, 0.56, 1.14);
  float dTop = isModern && !restored ? 0.72 : 0.78;
  if (range > 420.0) {
    // At this scale a whole opening is only a few pixels across. Keep the
    // same floor and bay layout and integrate its area over the pixel.
    if (inWall && (doorCell || balcony || r < st.z)) {
      float lo = doorCell ? 0.0 : wBot;
      float hi = doorCell ? dTop : wTop;
      vec2 size = vec2(doorCell ? dHalf : hw, (hi - lo) * 0.5);
      vec2 offset = vec2(fx - 0.5, fy - (hi + lo) * 0.5);
      col3 = mix(wc, vec3(0.105, 0.113, 0.128) + 0.11 * r, bOpening(offset, size, aa));
    }
  } else if (inWall && doorCell) {
    vec2 offset = vec2(fx - 0.5, fy - 0.5 * dTop);
    vec2 size = vec2(dHalf, 0.5 * dTop);
    float jamb = bOpening(offset, size + vec2(0.035, 0.04), aa);
    vec3 trim = restored || sy < 1700.0 ? stoneTrim : wc * 0.81;
    float opening = bOpening(offset, size, aa);
    col3 = mix(wc, trim, jamb);
    if (opening > 0.0) {
      // Vertical timber planks, a recessed panel and a small metal handle.
      float plank = bStripe((fx - 0.5) * bw * 6.0, 0.052, aa.x * bw * 6.0);
      float wood = (0.76 + 0.48 * tNoise(vec2(uu * 31.0, h * 1.6)))
        * (1.0 - 0.36 * close * plank);
      vec3 paint = r < 0.3 ? vec3(0.17, 0.27, 0.19) : (r < 0.55 ? vec3(0.36, 0.22, 0.12) : vec3(0.28, 0.19, 0.13));
      col3 = restored ? joinery * wood : isModern && r > 0.5 ? vec3(0.19, 0.19, 0.19) * wood : paint * wood;
      if (range < 65.0 && vIndustrial < 0.5) {
        vec2 local = vec2((fx - 0.5) / dHalf, fy / dTop);
        vec2 inset = abs(vec2(local.x, fract(local.y * 2.0) - 0.5)) / vec2(0.78, 0.37);
        float edge = max(inset.x, inset.y);
        col3 *= 0.87 + 0.13 * smoothstep(0.92, 1.0, edge);
        col3 *= 1.0 - 0.29 * (1.0 - smoothstep(0.0, 0.046, abs(edge - 1.0)));
        float handle = length(vec2((local.x - 0.78) * bw * dHalf, h - 1.09));
        col3 = mix(col3, vec3(0.71, 0.57, 0.32), 1.0 - smoothstep(0.034, 0.054, handle));
      }
      col3 *= mix(0.55, 1.0, (1.0 - smoothstep(dTop - 0.12, dTop, fy))); // shadow under the lintel
      col3 = mix(mix(wc, trim, jamb), col3, opening);
    }
  } else if (inWall && (balcony || r < st.z)) {
    vec2 offset = vec2(fx - 0.5, fy - 0.5 * (wBot + wTop));
    vec2 size = vec2(hw, 0.5 * (wTop - wBot));
    float opening = bOpening(offset, size, aa);
    float frame = bOpening(offset, size + vec2(0.029, 0.035), aa);
    vec3 trim = restored ? mix(wc * 0.87, stoneTrim, 0.56)
      : isModern ? wc * 0.78 : (sy < 1485.0 ? wc * 0.9 : mix(wc, vec3(0.98, 0.97, 0.94), 0.6));
    // A stone sill, with a narrow band of occlusion below the overhang.
    float sillWidth = hw + (balcony ? 0.11 : 0.044);
    float shade = bOpening(vec2(offset.x, fy - wBot + 0.041), vec2(sillWidth, 0.011), aa);
    float sill = bOpening(vec2(offset.x, fy - wBot + 0.015), vec2(sillWidth, 0.015), aa);
    col3 = mix(wc, trim, frame);
    col3 = mix(col3, vec3(0.72, 0.68, 0.62), sill) * (1.0 - 0.42 * shade * close);
    if (opening > 0.0) {
      float gx = (fx - 0.5) / hw;               // -1..1 across the window
      float gy = (fy - wBot) / (wTop - wBot);   // 0..1 up the window
      float room = bHash(cell + 3.0);
      vec3 glass = mix(vec3(0.036, 0.031, 0.025), vec3(0.12, 0.17, 0.21), smoothstep(0.0, 0.9, gy))
        * (0.66 + 0.72 * room);
      // A pane facing the sky is brighter than one looking down at a
      // street. Reflect the sky colour independently of direct wall light.
      float facing = clamp(dot(vNormal, vViewPosition / range), 0.0, 1.0);
      float above = smoothstep(-0.14, 0.26, (vBPos.y - cameraPosition.y) / range + (gy - 0.5) * 0.14);
      float reflection = (0.051 + 0.29 * pow(1.0 - facing, 4.0)) * close;
      gReflection = mix(vec3(0.22, 0.20, 0.17), vec3(0.62, 0.82, 1.1), above) * reflection;
      // Mullions.
      vec2 width = aa / vec2(hw, wTop - wBot);
      vec2 bars = (1.0 - smoothstep(vec2(0.0), width + vec2(0.049, 0.025), abs(vec2(gx, gy - 0.62))))
        * min(vec2(1.0), vec2(0.085, 0.043) / width);
      glass = mix(glass, restored ? joinery : isModern ? vec3(0.52, 0.48, 0.42) : vec3(0.7, 0.62, 0.49), max(bars.x, bars.y));
      gReflection *= 1.0 - max(bars.x, bars.y);
      bool shutters = (!isModern || restored) && sy >= 1485.0 && bHash(cell + 7.0) < 0.42;
      if (shutters) {
        float slats = 0.85 + 0.15 * (2.0 * bStripe(gy * 14.0, 0.5, width.y * 14.0) - 1.0) * close;
        vec3 sc = bHash(cell + 9.0) < 0.5 ? vec3(0.15, 0.28, 0.19) : vec3(0.36, 0.23, 0.14);
        glass = (restored ? joinery * 1.4 : sc) * slats;
        gReflection = vec3(0.0);
      }
      if (isModern && !restored && bHash(cell + 11.0) < 0.35) {
        // Roller blind down to some height.
        float down = 0.3 + 0.5 * bHash(cell + 13.0);
        if (gy > 1.0 - down) {
          glass = vec3(0.72, 0.70, 0.64) * (0.925 + 0.075 * (2.0 * bStripe(gy * 30.0, 0.5, width.y * 30.0) - 1.0) * close);
          gReflection = vec3(0.0);
        }
      }
      // Lintel shadow and recess darkening at the sides.
      glass *= mix(0.45, 1.0, (1.0 - smoothstep(0.82, 1.0, gy))) * mix(0.7, 1.0, (1.0 - smoothstep(0.75, 1.0, abs(gx))));
      // Iron balcony rail in front of the lower part.
      float iron = 0.0;
      if (balcony && gy < 0.36) iron = gy > 0.32 || gy < 0.03 ? 1.0 : bStripe(gx * 6.0, 0.16, width.x * 6.0);
      if (modernBalc && gy < 0.36) glass = mix(glass, vec3(0.75, 0.78, 0.8), 0.5);
      // Iron grille (reja) on ground-floor windows of old houses.
      if (!upper && (vHist > 0.5 || !isModern) && sy >= 1485.0)
        iron = max(bStripe(gx * 4.0, 0.115, width.x * 4.0), bStripe(gy * 4.0, 0.094, width.y * 4.0));
      col3 = mix(col3, mix(glass, vec3(0.046, 0.045, 0.043), iron), opening);
      gReflection *= (1.0 - iron) * opening;
    }
  }

  if ((!isModern || restored) && sy >= 1485.0 && h > -0.2 && h < 0.85 && col3 == wc) {
    // Painted plinth (zocalo).
    col3 = hsh < 0.33 ? vec3(0.50, 0.50, 0.48) : (hsh < 0.66 ? vec3(0.70, 0.56, 0.34) : vec3(0.40, 0.44, 0.50));
    if (restored) col3 = mix(stoneTrim * 0.71, wc, 0.12 + 0.37 * hsh);
    col3 *= 0.9 + 0.2 * pl;
  }
  // Cornice and eave shadow at the top of the wall.
  col3 = mix(col3, vec3(0.92, 0.9, 0.86), 0.5 * smoothstep(-0.31, -0.24, h - vWallH));
  col3 *= mix(1.0, 0.7, smoothstep(vWallH - 0.9, vWallH - 0.35, h) * (isModern ? 0.74 : 1.0));
  // Taper sub-pixel openings before a distant wall turns into noise.
  diffuseColor.rgb = mix(col3, wc * 0.85, smoothstep(0.26, 0.8, max(aa.x, aa.y)));
} else if (kindF > 2.5) {
  // --------------------------------------------------------- pitched roofs
  vec2 tuv = vec2(vR.x, vR.y) / 3.6 + vec2(hsh * 5.0, 0.0);
  vec3 tile = texture2D(tRoof, tuv).rgb;
  // Clay colour per building: fresh orange to old brown, a few with lichen.
  vec3 tint = mix(vec3(1.25, 1.05, 0.95), vec3(0.85, 0.75, 0.72), hsh);
  vec3 c = tile / vec3(0.296, 0.193, 0.096) * vec3(0.42, 0.22, 0.11) * tint;
  c = mix(c, vec3(lumOf(c)) * vec3(1.0, 0.95, 0.8), bNoise(vBPos.xz * 0.5) * 0.25);
  if (!isModern && sy < -206.0) c = vec3(0.46, 0.39, 0.26) * (0.85 + 0.3 * bNoise(vBPos.xz * 2.0)); // thatch
  float ridge = 1.0 - smoothstep(0.12, 0.3, vR.y);
  c = mix(c, c * vec3(1.05, 0.95, 0.9) * (0.75 + 0.25 * step(0.5, fract(vR.x / 0.42))), ridge);
  float eave = smoothstep(vR.z - 0.25, vR.z - 0.05, vR.y);
  c *= mix(1.0, 0.55, eave);
  diffuseColor.rgb = c;
  gBump = lumOf(tile) * 0.12;
} else {
  // ------------------------------------------------------------ flat roofs
  vec3 c;
  if (vHist > 0.5 && (!isModern || hsh > 0.35)) {
    // Old town: complex footprints are tiled too; tiles laid along the longer side.
    vec3 tile = texture2D(tRoof, vBPos.xz / 3.6 + vec2(hsh * 5.0)).rgb;
    vec3 tint = mix(vec3(1.2, 1.02, 0.95), vec3(0.85, 0.75, 0.72), hsh);
    c = tile / vec3(0.296, 0.193, 0.096) * vec3(0.4, 0.21, 0.11) * tint;
    gBump = lumOf(tile) * 0.08;
  } else if (isModern) {
    // Azotea: light paving with a darker parapet colour variation.
    vec3 pv = texture2D(tPlaster, vBPos.xz / 4.0).rgb / 0.4;
    vec2 joint = abs(fract(vBPos.xz * 1.4) - 0.5);
    pv *= 1.0 - 0.18 * close * smoothstep(0.47, 0.5, max(joint.x, joint.y));
    c = mix(vec3(0.78, 0.74, 0.66), vec3(0.62, 0.62, 0.6), hsh) * mix(1.0, clamp(lumOf(pv), 0.6, 1.4), 0.6);
  } else {
    c = sy < -206.0 ? vec3(0.50, 0.41, 0.29) * (0.85 + 0.3 * bNoise(vBPos.xz * 1.5))
      : sy < 711.0 ? vec3(0.62, 0.33, 0.2)
      : sy < 1485.0 ? vec3(0.82, 0.77, 0.66) * (0.9 + 0.2 * bNoise(vBPos.xz * 0.8))
      : vec3(0.62, 0.33, 0.2);
  }
  diffuseColor.rgb = c;
}
if (!isWall && uRoofPhoto > 0.0 && uModernReady > 0.5) {
  // Orthographic projection preserves actual roof colour, skylights and terraces.
  // Photos contain baked lighting; keep a little material variation at close range.
  vec3 photographed = modernPhoto(vec2(vBPos.x + 2000.0, 2000.0 - vBPos.z) / 4000.0);
  // Aerial photos include deep shadows cast by neighbouring houses. Let
  // the local tile material and the actual sun supply those shadows up close.
  float lit = smoothstep(0.012, 0.18, lumOf(photographed));
  float photoMix = mix(0.9, kindF > 2.5 ? 0.38 : 0.63, close) * mix(0.29, 1.0, lit);
  diffuseColor.rgb = mix(diffuseColor.rgb, photographed, uRoofPhoto * photoMix);
  gBump *= 1.0 - uRoofPhoto * photoMix * 0.78;
}
// Crevices retain less light even with low-resolution or disabled screen-space AO.
// The modern skyline must not cast shade on earlier reconstructions.
diffuseColor.rgb *= 1.0 - uRoofPhoto * vKH.z * (isWall ? 0.47 : 0.33);
`;

/** A single low corner on a steep street can bury the whole ground floor.
 * Keep the footing there, but raise the entrance if both the centre and the
 * median perimeter sample are a storey higher. Return decimetres. */
function foundationHeight(dem: Dem, p: PartRecord, x: number, n: number) {
  const [, , base, rings] = p;
  const threshold = base + 30;
  const centre = surfaceHeight(dem, x, n) * 10;
  if (centre <= threshold) return 0;
  const heights: number[] = [];
  const ring = rings[0];
  for (let i = 0; i < ring.length; i += 2) {
    heights.push(surfaceHeight(dem, ring[i] / 10, ring[i + 1] / 10) * 10);
  }
  heights.sort((a, b) => a - b);
  const middle = (heights.length - 1) / 2;
  const median = (heights[Math.floor(middle)] + heights[Math.ceil(middle)]) / 2;
  return median > threshold ? Math.round(Math.min(median, centre) - base) : 0;
}

/** The finer ground mesh can dip below the original 3 m foundation between
 * corners. Check at most one survey cell apart, allowing 0.5 m of overlap.
 * Extend only the foot of the wall. The entrance and eaves stay in place. */
function foundationExtension(dem: Dem, p: PartRecord) {
  let bottom = p[2] - 30;
  for (const ring of p[3]) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const dx = ring[i] - ring[j], dn = ring[i + 1] - ring[j + 1];
      const steps = Math.ceil(Math.sqrt(dx * dx + dn * dn) / (dem.cell * 10));
      for (let k = 0; k < steps; k++) {
        const y = surfaceHeight(dem, (ring[j] + dx * k / steps) / 10, (ring[j + 1] + dn * k / steps) / 10);
        bottom = Math.min(bottom, Math.floor(y * 10) - 5);
      }
    }
  }
  return p[2] - 30 - bottom;
}

/** No additional copies of the arrays transferred from the geometry worker. */
function createBlock(data: BlockData, mat: THREE.Material, depth: THREE.Material) {
  const { minY, maxY, ranges, presentRanges, years: sorted } = data;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(data.normals, 3, true));
  geo.setAttribute("color", new THREE.BufferAttribute(data.colors, 3, true));
  geo.setAttribute("aInfo", new THREE.BufferAttribute(data.info, 4));
  geo.setAttribute("aB", new THREE.BufferAttribute(data.attributes, 4));
  geo.setAttribute("aR", new THREE.BufferAttribute(data.mapping, 3));
  const historicalElements = new THREE.BufferAttribute(data.historical, 1);
  const presentElements = new THREE.BufferAttribute(data.present, 1);
  geo.setIndex(historicalElements);
  geo.computeBoundingBox();
  const bounds = geo.boundingBox!;
  bounds.min.y = minY;
  bounds.max.y = maxY;
  geo.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());

  const mesh = new THREE.Mesh(geo, mat);
  mesh.customDepthMaterial = depth;
  mesh.castShadow = mesh.receiveShadow = true;
  return {
    mesh,
    setYear(year: number) {
      const visible = countUpTo(sorted, year);
      const present = year >= 2022;
      const elements = present ? presentElements : historicalElements;
      if (geo.index !== elements) geo.setIndex(elements);
      geo.setDrawRange(0, visible ? (present ? presentRanges : ranges)[visible - 1] : 0);
      mesh.visible = visible > 0;
    },
  };
}

async function prepareBlocks(cells: Part[][]): Promise<BlockData[]> {
  // A restricted frame can deny worker creation or block the worker script.
  // Keep a cooperative main-thread path for those browsers and tiny datasets.
  if (cells.length > 1 && typeof Worker !== "undefined") {
    let worker: Worker | undefined;
    try {
      worker = new Worker(new URL("./buildings.worker.ts", import.meta.url), { type: "module" });
      const result = new Promise<BlockData[]>((resolve, reject) => {
        worker!.onmessage = event => resolve(event.data);
        worker!.onerror = event => { event.preventDefault(); reject(new Error(event.message)); };
        worker!.onmessageerror = reject;
      });
      worker.postMessage(cells);
      return await result;
    } catch {
      console.warn("Building worker unavailable. Preparing blocks locally.");
    } finally {
      worker?.terminate();
    }
  }
  const result: BlockData[] = [];
  const shade = createCityLight(cells);
  let start = performance.now();
  for (const parts of cells) {
    const block = buildBlock(parts);
    shade(block);
    result.push(block);
    if (performance.now() - start > 6) {
      await yieldToBrowser();
      start = performance.now();
    }
  }
  return result;
}

export function createBuildings(data: BuildingData, exclude: (x: number, n: number) => boolean, roofTextures: Record<string, THREE.IUniform>, dem?: Dem): Buildings {
  const cells = new Map<string, Part[]>();
  const years: number[] = [];
  data.parts.forEach((p, i) => {
    const ring = p[3][0];
    let x = 0, n = 0;
    for (let j = 0; j < ring.length; j += 2) { x += ring[j] / 10; n += ring[j + 1] / 10; }
    x /= ring.length / 2;
    n /= ring.length / 2;
    if (exclude(x, n)) return;
    years.push(p[0]);
    const key = `${Math.floor(x / 200)},${Math.floor(n / 200)}`;
    if (!cells.has(key)) cells.set(key, []);
    // Keep the original record number so repartitioning never changes house styles.
    const part: Part = { p, i, footing: dem ? foundationHeight(dem, p, x, n) : 0 };
    if (dem) {
      const extension = foundationExtension(dem, p);
      if (extension) part.extension = extension;
    }
    cells.get(key)!.push(part);
  });

  const uniforms = {
    ...roofTextures,
    uRoofPhoto: { value: 0 },
    uYear: { value: 2026 },
    uGrow: { value: 5 },
    tMasonry: { value: pbr("masonry").map },
    tPlaster: { value: pbr("plaster").map },
    tRoof: { value: pbr("roof").map },
  };
  // Diffuse lighting is sufficient for rough limewash on mobile. Keep the
  // normal perturbation, per-pixel shadows, glazing and material maps.
  const mat = constrainedDevice ? new THREE.MeshLambertMaterial({ vertexColors: true })
    : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>" + VERTEX_HEAD + FACADE_ATTRIBUTE + FACADE_VARYINGS)
      .replace("#include <begin_vertex>", "#include <begin_vertex>" + VERTEX_BODY + FACADE_VERTEX);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>" + FRAGMENT_HEAD)
      .replace("#include <color_fragment>", "#include <color_fragment>" + FRAGMENT_COLOR)
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nif (close > 0.0) normal = bPerturb(-vViewPosition, normal, gBump * close, faceDirection);")
      .replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\ntotalEmissiveRadiance += gReflection + vec3(1.0, 0.55, 0.18) * vFresh * 0.9;",
      );
  };
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (s) => {
    s.uniforms.uYear = uniforms.uYear;
    s.uniforms.uGrow = uniforms.uGrow;
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>" + VERTEX_HEAD)
      .replace("#include <begin_vertex>", "#include <begin_vertex>" + VERTEX_BODY);
  };

  const mesh = new THREE.Group();
  mesh.name = "City blocks";
  const balconies = createBalconies(dem);
  const blocks: ReturnType<typeof createBlock>[] = [];
  const ready = prepareBlocks([...cells.values()]).then(result => {
    for (const data of result) {
      const block = createBlock(data, mat, depth);
      block.setYear(uniforms.uYear.value);
      balconies.register(block.mesh.geometry.boundingSphere!, data.balconies);
      mesh.add(block.mesh);
      blocks.push(block);
    }
  });
  return {
    mesh, ready, balconies,
    years: Float32Array.from(years).sort(),
    setYear(year, growYears) {
      for (const block of blocks) block.setYear(year);
      uniforms.uYear.value = year;
      uniforms.uRoofPhoto.value = THREE.MathUtils.smoothstep(year, 2022, 2023);
      uniforms.uGrow.value = Math.max(growYears, 0.3);
    },
  };
}

export function countUpTo(sorted: Float32Array, year: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= year) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
