/** One projection for the ground, roofs and courts. Accumulate from the finest
 * layer down so only the feathered border needs to read the image underneath. */
export const MODERN_PHOTO_GLSL = /* glsl */ `
uniform sampler2D tModernBase, tModernCenter, tModernStation, tModernNortheast, tModernTajo, tModernWest, tModernSouth;
uniform float uModernReady, uRoofStation, uRoofNortheast, uRoofTajo, uRoofWest, uRoofSouth;
uniform sampler2D tOverlay;
uniform vec3 uInset;
float photoEdge(vec2 uv, float feather) {
  return smoothstep(0.0, feather, min(min(uv.x, uv.y), min(1.0-uv.x, 1.0-uv.y)));
}
vec3 encodedPhoto(vec2 uv, vec2 dx, vec2 dy) {
  // Explicit derivatives keep mip selection stable when adjacent pixels take
  // different branches at a tile edge.
  vec4 color = vec4(0.0);
  vec2 p;
  float w;
  if (uInset.z > 0.0) {
    p = (uv - uInset.xy) / uInset.z;
    w = photoEdge(p, 0.06);
    if (w > 0.0) color = vec4(textureGrad(tOverlay, p, dx / uInset.z, dy / uInset.z).rgb * w, w);
    if (color.a >= 1.0) return color.rgb;
  }
  vec2 gx = dx / 0.3, gy = dy / 0.3;
  p = (uv - 0.3375) / 0.3;
  w = (1.0 - color.a) * photoEdge(p, 0.025) * uRoofTajo;
  if (w > 0.0) color += vec4(textureGrad(tModernTajo, p, gx, gy).rgb, 1.0) * w;
  if (color.a >= 1.0) return color.rgb;
  p = (uv - vec2(0.5, 0.625)) / 0.3;
  w = (1.0 - color.a) * photoEdge(p, 0.025) * uRoofStation;
  if (w > 0.0) color += vec4(textureGrad(tModernStation, p, gx, gy).rgb, 1.0) * w;
  if (color.a >= 1.0) return color.rgb;
  // North/east edges coincide with the terrain boundary.
  p = (uv - 0.7) / 0.3;
  w = (1.0 - color.a) * smoothstep(0.0, 0.025, min(p.x, p.y)) * uRoofNortheast;
  if (w > 0.0) color += vec4(textureGrad(tModernNortheast, clamp(p, 0.0, 1.0), gx, gy).rgb, 1.0) * w;
  if (color.a >= 1.0) return color.rgb;
  p = (uv - vec2(0.3375, 0.0625)) / 0.3;
  w = (1.0 - color.a) * photoEdge(p, 0.025) * uRoofSouth;
  if (w > 0.0) color += vec4(textureGrad(tModernSouth, p, gx, gy).rgb, 1.0) * w;
  if (color.a >= 1.0) return color.rgb;
  p = (uv - vec2(0.2875, 0.625)) / 0.3;
  w = (1.0 - color.a) * photoEdge(p, 0.025) * uRoofWest;
  if (w > 0.0) color += vec4(textureGrad(tModernWest, p, gx, gy).rgb, 1.0) * w;
  if (color.a >= 1.0) return color.rgb;
  p = (uv - 0.25) * 2.0;
  w = (1.0 - color.a) * photoEdge(p, 0.02) * step(1.5, uModernReady);
  if (w > 0.0) color += vec4(textureGrad(tModernCenter, p, dx * 2.0, dy * 2.0).rgb, 1.0) * w;
  if (color.a < 1.0) color.rgb += textureGrad(tModernBase, uv, dx, dy).rgb * (1.0 - color.a);
  return color.rgb;
}
// Upload photos as RGBA8. On ANGLE, SRGB8_ALPHA8 can block the main thread
// for a CPU conversion on every 4K upload. Decode the chosen layer once.
vec3 modernPhoto(vec2 uv, vec2 dx, vec2 dy) {
  return sRGBTransferEOTF(vec4(encodedPhoto(uv, dx, dy), 1.0)).rgb;
}
vec3 modernPhoto(vec2 uv) {
  return modernPhoto(uv, dFdx(uv), dFdy(uv));
}
`;
