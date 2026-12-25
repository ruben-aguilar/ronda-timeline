import { optionalImages } from "./images";
import * as THREE from "three";
import { constrainedDevice, smallTextureBudget } from "./device";

/** Shared by the background and the water. Sky data is radiance, not sRGB. */
export const SKY_SAMPLE_GLSL = /* glsl */ `
  uniform sampler2D uSky;
  uniform float uReady;
  uniform vec3 uSun, uHaze;
  uniform vec2 uSkyAlignment;
  const float SKY_PI = 3.14159265359;
  vec3 sampleSky(vec3 direction) {
    vec3 d = normalize(direction);
    float afternoon = 1.0 - smoothstep(0.36, 0.57, uSun.y);
    vec3 sky = mix(uHaze, vec3(0.075, 0.19, 0.40), smoothstep(0.0, 0.85, d.y));
    if (uReady > 0.5) {
      float u = atan(d.z, d.x) / (2.0 * SKY_PI) + uSkyAlignment.x;
      float v = atan(max(d.y, 0.0) * uSkyAlignment.y, max(length(d.xz), 1e-5)) * (2.0 / SKY_PI);
      vec3 encoded = texture2D(uSky, vec2(u, v)).rgb;
      // Invert the radiance curve in scripts/export_scenery.py.
      sky = 0.45 * encoded / max(vec3(0.004), 1.0 - encoded);
      sky *= mix(vec3(1.0), vec3(1.14, 0.97, 0.79), afternoon);
    }
    return mix(uHaze, sky, smoothstep(0.0, 0.17, d.y));
  }
`;

export function createSky(sun: THREE.Vector3, haze: THREE.Color, maxTextureSize: number) {
  const uniforms = {
    uSky: { value: null as THREE.Texture | null },
    uReady: { value: 0 },
    uSun: { value: sun },
    uHaze: { value: haze },
    uSkyAlignment: { value: new THREE.Vector2() },
  };
  const align = () => {
    // The sun is at (4876, 958) in the original equirectangular 8192 x 4096 image.
    // Keep the horizon horizontal in both light modes.
    const azimuth = 4876.5 / 8192 - Math.atan2(sun.z, sun.x) / (2 * Math.PI);
    const elevation = Math.tan((0.5 - 958.5 / 4096) * Math.PI);
    uniforms.uSkyAlignment.value.set(azimuth, elevation * Math.hypot(sun.x, sun.z) / sun.y);
  };
  align();
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = clip.xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      ${SKY_SAMPLE_GLSL}
      varying vec3 vDirection;
      void main() {
        gl_FragColor = vec4(sampleSky(vDirection), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material);
  mesh.name = "Photographic sky";
  mesh.frustumCulled = false;
  // Draw at the far plane after opaque geometry. Early depth testing skips hidden sky.
  mesh.renderOrder = 1000;
  const width = smallTextureBudget || maxTextureSize < 4096 ? 2048
    : constrainedDevice || maxTextureSize < 8192 ? 4096 : 8192;
  const ready = optionalImages
    .loadAsync(`textures/sky/clouds-${width}.webp`).then(texture => {
      texture.wrapS = THREE.RepeatWrapping;
      texture.minFilter = texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = false;
      uniforms.uSky.value = texture;
      uniforms.uReady.value = 1;
    }).catch(() => console.warn("Sky image unavailable. Using the clear sky."));
  return { mesh, ready, uniforms, align };
}
