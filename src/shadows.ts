import * as THREE from "three";

/** Some mobile WebKit renderers return zero for every sampler2DShadow
 * comparison, even against a freshly cleared depth map. Use ordinary depth
 * reads on the mobile path. The four comparisons reproduce bilinear PCF
 * without the five rotated hardware samples used by the desktop shader. */
export function configureShadows(renderer: THREE.WebGLRenderer, mobile: boolean) {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.shadowMap.type = mobile ? THREE.BasicShadowMap : THREE.PCFShadowMap;
  if (!mobile) return;

  // Three shares this chunk across all lit materials. Change only its basic
  // directional light comparison, before any material compiles. If a future
  // release changes the chunk, the unfiltered depth test still works.
  THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replace(
    "shadow = step( shadowCoord.z, depth );",
    /* glsl */ `
      // BasicShadowMap has already read the nearest depth. Take three more
      // samples in the direction from that texel's centre to the receiver.
      vec2 offset = fract(shadowCoord.xy * shadowMapSize) - 0.5;
      vec2 strideUV = sign(offset) / shadowMapSize;
      vec4 depths = vec4(depth,
        texture2D(shadowMap, shadowCoord.xy + vec2(strideUV.x, 0.0)).r,
        texture2D(shadowMap, shadowCoord.xy + vec2(0.0, strideUV.y)).r,
        texture2D(shadowMap, shadowCoord.xy + strideUV).r);
      vec4 lit = step(vec4(shadowCoord.z), depths);
      vec2 row = mix(lit.xz, lit.yw, abs(offset.x));
      shadow = mix(row.x, row.y, abs(offset.y));`,
  );
}

/** Fit the existing directional map around the part of the city in view.
 * Discrete extents and a dead band keep the cached map fixed during small gestures.
 */
export function createShadowFit(sun: THREE.DirectionalLight) {
  const camera = sun.shadow.camera;
  const right = new THREE.Vector3(), up = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  let radius = 0, previousSize = 0;
  let oldX = NaN, oldY = NaN;
  return (focus: THREE.Vector3, distance: number) => {
    // Keep the larger footprint on the way back across a threshold.
    const fits = (size: number) => distance <= (radius > size ? size * 0.88 : size);
    const next = fits(320) ? 320 : fits(640) ? 640 : fits(1120) ? 1120 : 1680;
    basis.lookAt(sun.position, sun.target.position, camera.up);
    right.setFromMatrixColumn(basis, 0);
    up.setFromMatrixColumn(basis, 1);
    const size = sun.shadow.mapSize.x;
    const texel = 2 * next / size;
    const step = 64 * texel;
    const snap = (p: number, previous: number) =>
      next === radius && size === previousSize && Math.abs(p - previous) < step * 0.75 ? previous : Math.round(p / step) * step;
    const x = snap(focus.dot(right), oldX);
    const y = snap(focus.dot(up), oldY);
    if (next === radius && size === previousSize && x === oldX && y === oldY) return false;
    oldX = x;
    oldY = y;
    radius = next;
    previousSize = size;
    camera.left = x - radius;
    camera.right = x + radius;
    camera.bottom = y - radius;
    camera.top = y + radius;
    camera.updateProjectionMatrix();
    sun.shadow.normalBias = Math.min(0.65, texel * 0.5);
    sun.shadow.bias = -Math.min(0.7, texel * 0.32) / (camera.far - camera.near);
    return true;
  };
}
