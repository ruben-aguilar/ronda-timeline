import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Dem, elevation, Y_OFFSET } from "./data";
import { bridge } from "./bridge-site";
import { controlBounds } from "./ui";

export type CamMode = "orbit" | "fly" | "walk" | "cine";

export interface Viewpoint {
  id: string;
  name: string;
  /** Camera and target in local metres: [x east, n north, height above ground]. */
  cam: [number, number, number];
  tgt: [number, number, number];
  mode?: CamMode;
  /** Minimum horizontal coverage at the subject on a portrait display, in metres. */
  width?: number;
  /** Vertical angle needed to frame the full height of a subject. */
  minFov?: number;
  /** Current mapped detail: hide this preset in earlier periods. */
  from?: number;
}

export const VIEWPOINTS: Viewpoint[] = [
  { id: "general", width: 414, name: "Vista general", cam: [-848, -406, 368], tgt: [30, 45, -6] },
  { id: "tajo", name: "El Tajo desde el valle", cam: [-360, -240, 90], tgt: [6, -26, 72] },
  { id: "puente", width: 109, name: "Puente Nuevo de cerca", cam: [-159, -119, 121.65], tgt: [3, -27, 45] },
  { id: "puente-rio", width: 120, minFov: 60, name: "Puente Nuevo desde el río", cam: [-250, -153, 29], tgt: [6, -26, 19] },
  { id: "toros", width: 107, name: "Plaza de toros", cam: [-2, 103, 53], tgt: [-98, 158, 4] },
  { id: "santamaria", width: 48, name: "Santa María la Mayor", cam: [44, -466, 15], tgt: [47, -401, 15] },
  { id: "almocabar", width: 23, name: "Puerta de Almocábar", cam: [120, -736, 6.3], tgt: [114, -708, 4.65] },
  { id: "viejo", width: 29, name: "Puente Viejo", cam: [208, -115, 29], tgt: [234.44, -138.12, 20.5] },
  { id: "socorro", width: 45, minFov: 53, name: "Plaza del Socorro", cam: [18.6, 192.4, 18.8], tgt: [28.6, 236, 10.35] },
  { id: "banos", width: 29, name: "Baños árabes", cam: [244, -212, 20.4], tgt: [280, -236, 1.85] },
  { id: "alameda", name: "Alameda del Tajo y miradores", cam: [-470, 170, 210], tgt: [-280, 290, 0] },
  { id: "ciudad", name: "La Ciudad (medina)", cam: [520, -760, 180], tgt: [40, -380, 10] },
  { id: "mercadillo", name: "El Mercadillo", cam: [-480, 420, 230], tgt: [-60, 180, 10] },
  { id: "noreste", name: "Entrada noreste · A-367", cam: [1470, 1280, 135], tgt: [1770, 1720, 10] },
  { id: "estacion", width: 305, name: "Estación y vías", cam: [160, 1190, 110], tgt: [610, 1000, 5] },
  { id: "deportes", width: 310, name: "Ciudad Deportiva y piscina", cam: [1440, 620, 170], tgt: [1660, 950, 3], from: 2022 },
  { id: "fuerte", name: "El Fuerte · deporte e industria", cam: [-50, 600, 140], tgt: [235, 940, 5], from: 2022 },
  { id: "sanfrancisco", name: "Barrio de San Francisco", cam: [-380, -1310, 170], tgt: [125, -990, 8], from: 2022 },
  { id: "cijara", name: "Murallas del Carmen y la Cijara", cam: [530, -520, 115], tgt: [245, -420, 10], from: 2022 },
  { id: "cenital", name: "Vista cenital", cam: [60, -101, 2300], tgt: [60, -100, 0] },
  { id: "paseo", name: "A pie: Balcón del Tajo", cam: [-341.5, 319.5, 1.7], tgt: [-700, 373, 128], mode: "walk" },
  { id: "avenida", name: "A pie: Alameda del Tajo", cam: [-151, 281.4, 1.7], tgt: [-222, 239, 4.7], mode: "walk", from: 1806 },
];

/** Local places discussed in each chapter. Off-map sites have no camera link. */
export const ERA_VIEWS: Record<string, string[]> = {
  prehistory: ["ciudad"], iberian: ["ciudad"], roman: ["ciudad"],
  visigoth: ["ciudad"], andalus: ["ciudad"], taifa: ["ciudad", "tajo"],
  frontier: ["banos", "almocabar"], castile: ["santamaria", "viejo"],
  bridges: ["puente", "toros"], romantic: ["tajo", "alameda", "estacion"],
  early20: ["socorro"], war: ["cenital"], democracy: ["estacion", "noreste"],
  today: ["puente-rio", "ciudad", "deportes", "fuerte", "sanfrancisco", "cijara"],
};

const EYE = 1.7;

// The fall and the parapet are at different distances. Fit their two
// elevation angles in the free part of the screen when selecting the view.
function frameBridge(camera: THREE.PerspectiveCamera, eye: THREE.Vector3, aim: THREE.Vector3, fov: number) {
  const view = camera.view;
  if (!view || document.body.classList.contains("ui-hidden")) return fov;
  const { width, height } = view;
  const centre = 0.5 - view.offsetY / height;
  let top = Math.max(height * 0.1, Math.min(65, height * 0.16)), bottom = height;
  for (const { top: overhead, box } of controlBounds()) {
    if (box.right < width * 0.47 || box.left > width * 0.54) continue;
    if (overhead) top = Math.max(top, box.bottom + (height > 710 ? 78 : 15));
    else bottom = Math.min(bottom, box.top);
  }
  const above = Math.max(0.1, centre - top / height);
  const below = Math.max(0.1, bottom / height - centre - 0.035);
  const angle = (x: number, y: number, z: number) =>
    Math.atan2(y - eye.y, Math.hypot(x - eye.x, z - eye.z));
  const high = angle(bridge.x, bridge.deck + 2, bridge.z);
  const low = angle(-16, 8, 43);
  const scale = Math.min(0.8, Math.max(Math.tan(THREE.MathUtils.degToRad(fov / 2)),
    1.02 * Math.tan((high - low) / 2) / (above + below)));
  const pitch = (high - Math.atan(2 * scale * above) + low + Math.atan(2 * scale * below)) / 2;
  aim.y = eye.y + Math.tan(pitch) * Math.hypot(aim.x - eye.x, aim.z - eye.z);
  return THREE.MathUtils.radToDeg(2 * Math.atan(scale));
}

export interface CameraRig {
  controls: OrbitControls;
  mode: CamMode;
  setMode(m: CamMode): void;
  resize(): void;
  refit(): void;
  goTo(v: Viewpoint): void;
  /** Place the camera at a viewpoint at once, without a transition. */
  jumpTo(v: Viewpoint): void;
  /** Set an explicit camera position using world coordinates. */
  setPose(camera?: [number, number, number], target?: [number, number, number]): void;
  update(dt: number, cine: { tx: number; tn: number; dist: number; height: number }): void;
  onModeChange?: (m: CamMode) => void;
}

export function createCameraRig(camera: THREE.PerspectiveCamera, dom: HTMLElement, dem: Dem,
  walkSurface: (x: number, n: number) => number, invalidate: () => void): CameraRig {
  const ground = (x: number, n: number) => elevation(dem, x, n) - Y_OFFSET;
  const floor = (x: number, n: number) => {
    // A walker under an arch must stay at river level when passing the deck.
    const deck = walkSurface(x, n);
    return Math.max(ground(x, n), camera.position.y >= deck - 0.5 ? deck : -Infinity);
  };
  const w = (x: number, n: number, h: number) => new THREE.Vector3(x, ground(x, n) + h, -n);

  const controls = new OrbitControls(camera, dom);
  controls.addEventListener("change", invalidate);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.zoomToCursor = true;
  // From the valley the arch and skyline are above eye level.
  controls.maxPolarAngle = Math.PI * 0.68;
  controls.minDistance = 15;
  controls.maxDistance = 6000;
  controls.screenSpacePanning = false;

  // Free look (fly and walk): drag to look, WASD / arrows to move.
  const keys = new Set<string>();
  let yaw = 0;
  let pitch = 0;
  const pad = document.getElementById("move-pad")!;
  const knob = pad.firstElementChild as HTMLElement;
  const stick = new THREE.Vector2();
  let stickId: number | undefined;
  let lookId: number | undefined;
  let startX = 0, startY = 0, lastX = 0, lastY = 0;
  const release = () => {
    stickId = undefined;
    stick.set(0, 0);
    knob.style.transform = "";
  };
  const resetInput = () => { lookId = undefined; keys.clear(); release(); };
  const moveStick = (e: PointerEvent) => {
    if (e.pointerId !== stickId) return;
    invalidate();
    stick.set((e.clientX - startX) / 30, (e.clientY - startY) / 30).clampLength(0, 1);
    knob.style.transform = `translate(${stick.x * 28}px, ${stick.y * 28}px)`;
  };
  pad.addEventListener("pointerdown", e => {
    if (stickId !== undefined) return;
    const bounds = pad.getBoundingClientRect();
    startX = bounds.left + bounds.width / 2;
    startY = bounds.top + bounds.height / 2;
    stickId = e.pointerId;
    pad.setPointerCapture(e.pointerId);
    moveStick(e);
  });
  pad.addEventListener("pointermove", moveStick);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    pad.addEventListener(type, e => { if (e.pointerId === stickId) release(); });
    dom.addEventListener(type, e => { if (e.pointerId === lookId) lookId = undefined; });
  }
  let speedScale = 1;
  const syncAngles = () => {
    const e = new THREE.Euler().setFromQuaternion(camera.quaternion, "YXZ");
    yaw = e.y;
    pitch = e.x;
  };

  // Leave enough room for wide subjects without changing a hand-placed camera.
  let preset: Viewpoint | undefined;
  const fieldOfView = (v?: Viewpoint) => {
    const landscape = (camera.view?.height ?? Infinity) <= 540 && camera.aspect > 1;
    const angle = landscape ? 50 : THREE.MathUtils.lerp(61, 42, THREE.MathUtils.smoothstep(camera.aspect, 0.46, 1.15));
    return Math.max(angle, v?.minFov ?? 0);
  };
  const setFov = (angle: number) => {
    if (camera.fov === angle) return;
    camera.fov = angle;
    camera.updateProjectionMatrix();
  };
  const placement = (v: Viewpoint) => {
    const to = w(...v.cam), tTo = w(...v.tgt);
    const fov = fieldOfView(v);
    if (v.id === "general") {
      // Bring the skyline, bullring and bridge together on a narrow screen.
      const portrait = 1 - THREE.MathUtils.smoothstep(camera.aspect, 0.46, 1);
      to.lerp(w(-680, -355, 331), portrait);
      tTo.y -= 22 * portrait;
    } else if (v.id === "socorro") {
      // Look along the square on phones so the roofs in the foreground
      // stay below the church doors and the fountain remains visible.
      const portrait = 1 - THREE.MathUtils.smoothstep(camera.aspect, 0.47, 1.17);
      to.lerp(w(7, 168, 29.5), portrait);
      tTo.lerp(w(30.4, 235, 10.4), portrait);
    }
    if (v.width) {
      const distance = v.width / (2 * camera.aspect * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
      if (to.distanceTo(tTo) < distance) to.sub(tTo).setLength(distance).add(tTo);
    }
    return { to, tTo, fov: v.id === "puente" ? frameBridge(camera, to, tTo, fov) : fov };
  };
  // Smooth transitions between viewpoints.
  let tween: {
    from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3;
    fromFov: number; fov: number; t: number; then?: CamMode;
  } | null = null;
  // Do not carry the last drag's inertia into a new preset or an exact shot.
  const finishDrag = () => {
    if (preset || rig.mode !== "orbit") return;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
  };
  const cineTarget = new THREE.Vector3(), cineEye = new THREE.Vector3();
  const fwd = new THREE.Vector3(), right = new THREE.Vector3(), look = new THREE.Vector3();
  const move = new THREE.Vector3(), orientation = new THREE.Euler(0, 0, 0, "YXZ");

  /** Where a ray from the camera hits the terrain (marching over the elevation model). */
  const terrainHit = (origin: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 | null => {
    const p = origin.clone();
    for (let s = 0; s < 8000; s += 4) {
      p.copy(origin).addScaledVector(dir, s);
      if (p.y < ground(p.x, -p.z)) return p;
    }
    return null;
  };

  const rig: CameraRig = {
    controls,
    mode: "cine",
    setMode(m) {
      if (m === rig.mode) return;
      invalidate();
      resetInput();
      pad.hidden = m !== "fly" && m !== "walk";
      if (m !== "orbit") { tween = null; preset = undefined; setFov(fieldOfView()); }
      const prev = rig.mode;
      rig.mode = m;
      controls.enabled = m === "orbit" || m === "cine";
      if (m === "fly" || m === "walk") {
        if (prev === "orbit" || prev === "cine") camera.lookAt(controls.target);
        syncAngles();
        if (m === "walk") camera.position.y = floor(camera.position.x, -camera.position.z) + EYE;
      }
      if (m === "orbit" && (prev === "fly" || prev === "walk")) {
        const dir = camera.getWorldDirection(new THREE.Vector3());
        const hit = terrainHit(camera.position, dir);
        controls.target.copy(hit ?? camera.position.clone().addScaledVector(dir, 300));
      }
      rig.onModeChange?.(m);
    },
    resize() {
      if (!preset) setFov(fieldOfView());
      else rig.refit();
    },
    refit() {
      if (!preset) return;
      if (tween) {
        Object.assign(tween, placement(preset));
      }
      else if (rig.mode === "orbit") rig.jumpTo(preset);
    },
    goTo(v) {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return rig.jumpTo(v);
      invalidate();
      finishDrag();
      preset = v;
      if (rig.mode !== "orbit") rig.setMode("orbit");
      tween = { from: camera.position.clone(), tFrom: controls.target.clone(), fromFov: camera.fov,
        ...placement(v), t: 0, then: v.mode };
    },
    jumpTo(v) {
      invalidate();
      finishDrag();
      tween = null;
      rig.setMode("orbit");
      preset = v;
      const { to, tTo, fov } = placement(v);
      setFov(fov);
      camera.position.copy(to);
      controls.target.copy(tTo);
      camera.lookAt(controls.target);
      if (v.mode) rig.setMode(v.mode);
    },
    setPose(eye, target) {
      finishDrag();
      tween = null;
      rig.setMode("orbit");
      if (eye || target) {
        preset = undefined;
        setFov(fieldOfView());
        if (eye) camera.position.set(...eye);
        if (target) controls.target.set(...target);
        camera.lookAt(controls.target);
      }
      invalidate();
    },
    update(dt, cine) {
      if (tween) {
        // The cubic easing can move less than a pixel at either end. Keep
        // the on-demand loop awake until the final pose and FOV are exact.
        invalidate();
        tween.t = Math.min(tween.t + dt / 2.2, 1);
        const e = tween.t < 0.5 ? 4 * tween.t ** 3 : 1 - (-2 * tween.t + 2) ** 3 / 2;
        // Arc upwards a little so long moves do not cut through hills.
        const lift = Math.sin(e * Math.PI) * Math.min(tween.from.distanceTo(tween.to) * 0.25, 400);
        camera.position.lerpVectors(tween.from, tween.to, e).y += lift;
        controls.target.lerpVectors(tween.tFrom, tween.tTo, e);
        setFov(THREE.MathUtils.lerp(tween.fromFov, tween.fov, e));
        camera.lookAt(controls.target);
        if (tween.t >= 1) {
          const then = tween.then;
          tween = null;
          if (then) rig.setMode(then);
        }
        return;
      }
      if (rig.mode === "cine") {
        orbit += dt * 0.035;
        const ang = -2.1 + Math.sin(orbit) * 0.9;
        const tgt = cineTarget.set(cine.tx, ground(cine.tx, cine.tn) + 20, -cine.tn);
        controls.target.lerp(tgt, 1 - Math.exp(-1.83 * dt));
        const want = cineEye.set(tgt.x + Math.cos(ang) * cine.dist, tgt.y + cine.height, tgt.z - Math.sin(ang) * cine.dist);
        camera.position.lerp(want, 1 - Math.exp(-1.21 * dt));
        controls.update();
      } else if (rig.mode === "orbit") {
        controls.update();
      } else {
        const fast = keys.has("ShiftLeft") || keys.has("ShiftRight") ? 4 : 1;
        const base = rig.mode === "walk" ? 6 : 70;
        const v = base * fast * speedScale * dt;
        fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
        right.set(-fwd.z, 0, fwd.x);
        orientation.set(pitch, yaw, 0);
        look.set(0, 0, -1).applyEuler(orientation);
        move.set(0, 0, 0);
        const along = rig.mode === "fly" ? look : fwd;
        if (keys.has("KeyW") || keys.has("ArrowUp")) move.add(along);
        if (keys.has("KeyS") || keys.has("ArrowDown")) move.sub(along);
        if (keys.has("KeyD") || keys.has("ArrowRight")) move.add(right);
        if (keys.has("KeyA") || keys.has("ArrowLeft")) move.sub(right);
        if (rig.mode === "fly") {
          if (keys.has("KeyE")) move.y += 1;
          if (keys.has("KeyQ")) move.y -= 1;
        }
        if (stick.lengthSq() > 0.0064) {
          move.addScaledVector(along, -stick.y).addScaledVector(right, stick.x);
        }
        if (move.lengthSq() > 0) {
          move.clampLength(0, 1).multiplyScalar(v);
          // Stop at a drop when walking. Flight can still cross the gorge.
          if (rig.mode === "fly" || floor(camera.position.x + move.x, -camera.position.z - move.z)
            >= camera.position.y - EYE - 1.1) camera.position.add(move);
        }
        const g = rig.mode === "walk" ? floor(camera.position.x, -camera.position.z) : ground(camera.position.x, -camera.position.z);
        if (rig.mode === "walk") camera.position.y = THREE.MathUtils.lerp(camera.position.y, g + EYE, 1 - Math.exp(-21.4 * dt));
        else camera.position.y = Math.max(camera.position.y, g + 3);
        camera.quaternion.setFromEuler(orientation);
      }
      // Never go under the terrain.
      const g = ground(camera.position.x, -camera.position.z);
      if (camera.position.y < g + 1.2) camera.position.y = g + 1.2;
    },
  };
  let orbit = 0;

  controls.addEventListener("start", () => {
    preset = undefined;
    tween = null;
    if (rig.mode === "cine") rig.setMode("orbit");
  });

  dom.addEventListener("pointerdown", (e) => {
    if (rig.mode !== "fly" && rig.mode !== "walk") return;
    if (lookId !== undefined) return;
    lookId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    dom.setPointerCapture(e.pointerId);
  });
  dom.addEventListener("pointermove", (e) => {
    if (e.pointerId !== lookId) return;
    invalidate();
    // Safari can report zero movementX/Y on a touch drag.
    const sensitivity = e.pointerType === "touch" ? 0.0052 : 0.0035;
    yaw -= (e.clientX - lastX) * sensitivity;
    pitch = THREE.MathUtils.clamp(pitch - (e.clientY - lastY) * sensitivity, -1.45, 1.45);
    lastX = e.clientX;
    lastY = e.clientY;
  });
  dom.addEventListener(
    "wheel",
    (e) => {
      if (rig.mode !== "fly" && rig.mode !== "walk") return;
      speedScale = THREE.MathUtils.clamp(speedScale * (e.deltaY > 0 ? 0.85 : 1.18), 0.2, 8);
    },
    { passive: true },
  );
  // Double click: fly to that point of the terrain.
  dom.addEventListener("dblclick", (e) => {
    const r = dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, camera);
    const hit = terrainHit(ray.ray.origin, ray.ray.direction);
    if (!hit) return;
    invalidate();
    const off = camera.position.clone().sub(controls.target).setLength(Math.min(camera.position.distanceTo(controls.target) * 0.5, 600));
    if (rig.mode !== "orbit") rig.setMode("orbit");
    preset = undefined;
    tween = { from: camera.position.clone(), to: hit.clone().add(off), tFrom: controls.target.clone(), tTo: hit,
      fromFov: camera.fov, fov: camera.fov, t: 0 };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) tween.t = 1;
  });
  window.addEventListener("keydown", (e) => {
    if (rig.mode !== "walk" && rig.mode !== "fly") return;
    if (e.ctrlKey || e.metaKey || e.altKey || !/^(Key[WASDQE]|Shift(Left|Right)|Arrow(Up|Down|Left|Right))$/.test(e.code)) return;
    // A click on Fly or Walk leaves that button focused in Chrome.
    const target = e.target as HTMLElement;
    if (target.closest("input, select, textarea, summary, a, [contenteditable]") ||
      (target.closest("button") && !target.closest("#cambar"))) return;
    e.preventDefault();
    keys.add(e.code);
    invalidate();
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));
  window.addEventListener("blur", resetInput);
  document.addEventListener("visibilitychange", resetInput);

  return rig;
}
