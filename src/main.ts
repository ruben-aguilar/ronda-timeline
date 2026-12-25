import { SceneTextureLoader, requestMaterials } from "./images";
import { t, getLanguage, setLanguage, bindTranslations, onLanguageChange } from "./i18n";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import "./style.css";
import { countUpTo, createBuildings } from "./buildings";
import { CamMode, createCameraRig, VIEWPOINTS, ERA_VIEWS, type Viewpoint } from "./camera";
import { BuildingData, loadBuildings, loadDem, loadTrees } from "./data";
import { createLandmarks } from "./landmarks";
import { afterPaint } from "./scheduling";
import { createAlameda } from "./alameda";
import { bridgeHeight } from "./bridge-site";
import { createGallery } from "./gallery";
import { createTerrain, RURAL_PREFETCH } from "./terrain";
import { createSky } from "./sky";
import { createSierra } from "./sierra";
import { configureShadows, createShadowFit } from "./shadows";
import { createTrees, setCanopyMultisampling } from "./trees";
import { createRailway } from "./railway";
import { createTajo } from "./tajo";
import { CONFIDENCE_LABEL, Era, eraAt, formatNumber, formatYear, eraRange, PLAY_SECONDS, posAt, yearAt, yearsPerStep } from "./timeline";
import { buildTimelineUI, controlBounds, sceneControls } from "./ui";
import { bindMusicControls } from "./music-controls";
import { applyGraphicsLimits, constrainedDevice, createQualityMonitor, initialQuality, screenRatio } from "./device";

const HAZE = new THREE.Color("#b9c6d2");
const SUN_DIR = new THREE.Vector3(-1400, 1150, 900).normalize();

function showStartupError(message: string, error: unknown) {
  console.error(error);
  const status = document.getElementById("graphics-status")!;
  status.querySelector("p")!.textContent = t(message);
  status.hidden = false;
  document.getElementById("loading")?.remove();
  document.getElementById("graphics-retry")!.focus();
}

async function main() {
  document.documentElement.lang = getLanguage();
  bindTranslations(document.documentElement);
  const languageSelect = document.querySelector<HTMLSelectElement>("#language-select")!;
  const syncLanguage = () => { languageSelect.value = getLanguage(); };
  syncLanguage();
  onLanguageChange(syncLanguage);
  languageSelect.addEventListener("change", () => setLanguage(languageSelect.value === "en" ? "en" : "es"));
  document.getElementById("graphics-retry")!.addEventListener("click", () => location.reload());
  const app = document.getElementById("app")!;
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: false,
      powerPreference: constrainedDevice ? "low-power" : "high-performance" });
  } catch (error) {
    showStartupError("La vista 3D necesita WebGL 2. Activa la aceleración gráfica o usa otro navegador.", error);
    return;
  }
  const gl = renderer.getContext();
  const maxSide = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), renderer.capabilities.maxTextureSize);
  applyGraphicsLimits(maxSide);
  let quality = initialQuality;
  const shadowSizeFor = (level: number) => Math.min(maxSide, constrainedDevice ? (level === 2 ? 2048 : 1024)
    : level === 2 ? 4096 : level === 1 ? 2048 : 1024);
  configureShadows(renderer, constrainedDevice);
  renderer.info.autoReset = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.96;
  app.appendChild(renderer.domElement);

  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.className = "labels";
  app.appendChild(labelRenderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(HAZE, 500, 8400);

  const sky = createSky(SUN_DIR, HAZE, renderer.capabilities.maxTextureSize);
  scene.add(sky.mesh);

  const camera = new THREE.PerspectiveCamera(42, 1, 1.2, 30000);

  scene.add(new THREE.HemisphereLight(0xd8e0ea, 0x9a8466, 1.05));
  const sun = new THREE.DirectionalLight(0xffe7c4, 2.8);
  sun.position.copy(SUN_DIR).multiplyScalar(2500);
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowSizeFor(quality), shadowSizeFor(quality));
  const sc = sun.shadow.camera;
  sc.near = 100;
  sc.far = 6000;
  const fitShadows = createShadowFit(sun);
  scene.add(sun);
  scene.add(sun.target);

  // Postproceso: oclusión ambiental (GTAO) sobre un render multimuestreado.
  const floatTargets = renderer.extensions.has("EXT_color_buffer_float");
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: floatTargets ? THREE.HalfFloatType : THREE.UnsignedByteType,
  });
  target.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const gtao = new GTAOPass(scene, camera, 1, 1);
  gtao.updateGtaoMaterial({ radius: 3, distanceExponent: 1.5, thickness: 1, scale: 1, samples: 8 });
  // Read the visible render depth: the override normal pass does not apply building growth.
  gtao.setGBuffer(composer.readBuffer.depthTexture!);
  gtao.blendIntensity = 0.65;
  gtao.enabled = !constrainedDevice && quality > 0 && floatTargets;
  // Compute half-resolution occlusion only. Composite and apply ACES in a single
  // screen pass, keeping the multisampled scene buffer in place across frames.
  gtao.output = GTAOPass.OUTPUT.Off;
  gtao.needsSwap = false;
  composer.addPass(gtao);
  const output = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, tAO: { value: null }, intensity: { value: gtao.blendIntensity },
      tDepth: { value: null }, clip: { value: new THREE.Vector2(camera.near, camera.far) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D tDiffuse, tAO, tDepth;
      uniform vec2 clip;
      uniform float intensity;
      void main() {
        gl_FragColor = vec4(texture2D(tDiffuse, vUv).rgb, 1.0);
        // A 3 m AO radius projects to less than a pixel on the distant mountains.
        // Fade it there to avoid speckling the horizon with quantized depth.
        float z = texture2D(tDepth, vUv).r;
        float depth = clip.x * clip.y / (clip.y - z * (clip.y - clip.x));
        float ao = intensity * (1.0 - smoothstep(950.0, 2800.0, depth));
        gl_FragColor.rgb *= mix(vec3(1.0), texture2D(tAO, vUv).rgb, ao);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  output.material.depthWrite = output.material.depthTest = false;
  output.uniforms.tAO.value = gtao.gtaoMap;
  output.uniforms.tDepth.value = composer.readBuffer.depthTexture;
  output.needsSwap = false;
  composer.addPass(output);
  let dirty = true;
  let contextLost = false;
  let started = false, frozen = false, framePending = false;
  // Run through the last damping step, then stop requesting frames entirely.
  // A gesture, asset arrival or UI change wakes the same loop.
  const schedule = () => {
    if (!started || framePending || frozen || document.hidden || contextLost) return;
    framePending = true;
    requestAnimationFrame(() => {
      framePending = false;
      if (!lastRender) timer.reset();
      frame();
    });
  };
  const invalidate = () => { dirty = true; schedule(); };
  let recoverRenderer = () => {};
  renderer.domElement.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    contextLost = true;
    document.getElementById("graphics-status")!.hidden = false;
    // Three restores its shadow renderer with a fresh filter cache. Release
    // the old target even when Light uses the same resolution. Otherwise it
    // tries to delete the previous context's framebuffer on the next draw.
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    recoverRenderer();
  });
  renderer.domElement.addEventListener("webglcontextrestored", () => {
    contextLost = false;
    renderer.shadowMap.needsUpdate = true;
    invalidate();
    recoverRenderer();
    document.getElementById("graphics-status")!.hidden = true;
  });
  let labelsOn = true;
  const frameSubject = (width: number, height: number) => {
    camera.aspect = width / height;
    // Keep the subject above the controls on short screens. The projection
    // is shared with labels and picking. Hiding the controls restores centre.
    const landscape = height <= 540 && width > height;
    const shift = document.body.classList.contains("ui-hidden") ? 0
      : landscape ? height * 0.067 : width <= 540 ? height * 0.042 : 0;
    camera.setViewOffset(width, height, 0, shift, width, height);
  };
  const resize = () => {
    invalidate();
    // A stale canvas width can inflate innerWidth after rotating a mobile browser.
    const width = Math.max(1, document.documentElement.clientWidth);
    const height = Math.max(1, document.documentElement.clientHeight);
    const ratio = screenRatio(quality, width, height, maxSide);
    frameSubject(width, height);
    renderer.setDrawingBufferSize(width, height, ratio);
    // At high resolution use the extra pixels instead of allocating another
    // four multisample color and depth buffers. The passes never swap buffers.
    const w = renderer.domElement.width, h = renderer.domElement.height;
    const samples = gtao.enabled && quality === 2 && w * h <= 2_600_000 ? Math.min(4, renderer.capabilities.maxSamples) : 0;
    setCanopyMultisampling(samples > 0);
    if (composer.readBuffer.samples !== samples) {
      composer.readBuffer.dispose();
      composer.readBuffer.samples = samples;
    }
    // Use integral dimensions, including at fractional DPR. Direct rendering
    // on phones and in Light mode does not allocate offscreen color or depth.
    composer.setSize(gtao.enabled ? w : 1, gtao.enabled ? h : 1);
    gtao.setSize(gtao.enabled ? Math.ceil(w / 2) : 1, gtao.enabled ? Math.ceil(h / 2) : 1);
    labelRenderer.setSize(width, height);
  };
  resize();
  window.addEventListener("resize", resize);

  const loading = document.getElementById("loading")!;
  void sky.ready.then(invalidate);
  const yearParam = new URLSearchParams(location.hash.slice(1)).get("year");
  const initialYear = yearParam && Number.isFinite(Number(yearParam)) ? Number(yearParam) : -25000;
  const prehistoric = eraAt(initialYear).id === "prehistory";
  // Decode the terrain as soon as its survey arrives, while the larger
  // cadastral file is still in flight. Only the dated preview and its mask
  // gate the first frame. Other materials refine the scene in place.
  const loader = new SceneTextureLoader(new THREE.LoadingManager());
  const previewsReady = new Promise<void>(resolve => { loader.manager.onLoad = resolve; });
  const land = loadDem().then(dem => ({
    dem,
    terrain: createTerrain(dem, loader, initialYear, renderer.capabilities.getMaxAnisotropy(), renderer.capabilities.maxTextureSize, invalidate),
  }));
  const [{ dem, terrain }, bdata] = await Promise.all([land, prehistoric ? undefined : loadBuildings()]);
  scene.add(terrain.mesh);
  let sierraRequested = false;
  const sierra = createSierra(dem, SUN_DIR, HAZE, renderer.capabilities.maxTextureSize, terrain).then(detail => {
    scene.add(detail.mesh);
    invalidate();
    return detail;
  }).catch(() => console.warn("Distant terrain unavailable. Using the city terrain."));
  // During prehistory the terrain can be explored before any cadastral
  // records arrive. Direct links to later periods open with the city in place.
  const prepareCity = async (data: BuildingData) => {
    const { createMonuments } = await import("./monuments");
    const monuments = await createMonuments(dem, data);
    const buildings = createBuildings(data, monuments.exclude, terrain.roofTextures, dem);
    await buildings.ready;
    return { monuments, buildings };
  };
  const park = createAlameda(dem);
  const river = createTajo(dem, terrain.grain, sky.uniforms);
  const woodland = Promise.all([loadTrees(), park, river]).then(([raw, alameda, tajo]) =>
    createTrees(dem, raw, alameda.covers, tajo.inChannel));
  const [trees, alameda, railway, tajo, gallery, initialCity] = await Promise.all([
    woodland, park, createRailway(dem), river,
    createGallery(() => pausePlayback()), bdata && prepareCity(bdata),
  ]);
  let city = initialCity;
  scene.add(trees.group, trees.close);
  scene.add(alameda.group);
  const landmarks = createLandmarks(dem, alameda.labels);
  scene.add(landmarks.group);
  scene.add(railway.group);
  scene.add(tajo.group);
  let modern: Awaited<ReturnType<typeof import("./modern").createModern>> | undefined;
  let modernRequested = false;
  const prepared = new Set<THREE.Object3D>();

  // Cámara.
  let pos = posAt(initialYear);
  const rig = createCameraRig(camera, labelRenderer.domElement, dem, (x, n) => {
    const year = yearAt(pos);
    return Math.max(bridgeHeight(x, -n, 0, year),
      year >= 1900 ? alameda.balconyHeight(x, n) : -Infinity);
  }, invalidate);
  window.addEventListener("resize", rig.resize);
  rig.jumpTo(VIEWPOINTS[0]);
  // A stationary phone should stop drawing. Cine is still available explicitly.
  rig.setMode(constrainedDevice || matchMedia("(prefers-reduced-motion: reduce)").matches ? "orbit" : "cine");
  const camFor = (year: number) => {
    const t = THREE.MathUtils.smoothstep(posAt(year), 0.25, 0.85);
    return {
      tx: THREE.MathUtils.lerp(40, 120, t),
      tn: THREE.MathUtils.lerp(-330, 180, t),
      dist: THREE.MathUtils.lerp(1100, 2600, t),
      height: THREE.MathUtils.lerp(150, 360, t),
    };
  };

  // Estado.
  let playing = false;
  let speed = 1;
  let currentEra: Era | null = null;
  const splash = document.getElementById("splash")!;

  const ui = buildTimelineUI({
    onSeek(p) {
      pausePlayback();
      pos = p;
      invalidate();
    },
    onPlay(on) {
      if (on) {
        playing = true;
        if (pos >= 1) pos = 0;
      } else pausePlayback();
      invalidate();
    },
    onSpeed(s) {
      speed = s;
    },
  });

  const pausePlayback = () => {
    playing = false;
    ui.setPlaying(false);
    if (constrainedDevice) splash.classList.remove("show");
  };
  // Cache the panels for label collision tests. No per-frame layout reads.
  let panels: DOMRect[] = [];
  const measurePanels = () => {
    panels = controlBounds().map(({ box }) => box);
    invalidate();
  };
  window.addEventListener("resize", measurePanels);
  const panelObserver = new ResizeObserver(entries => {
    const timeline = entries.find(entry => entry.target.id === "timeline");
    if (timeline && timeline.contentRect.height > 0) {
      const height = timeline.target.getBoundingClientRect().height;
      document.documentElement.style.setProperty("--timeline-height", `${height}px`);
      rig.refit();
    }
    measurePanels();
  });

  const yearEl = document.getElementById("year")!;
  const countEl = document.getElementById("count")!;
  const showCount = (year: number) => {
    if (!city && eraAt(year).id !== "prehistory") {
      countEl.textContent = t("Cargando edificios…");
      return;
    }
    const count = city ? countUpTo(city.buildings.years, year) : 0;
    countEl.textContent = `${formatNumber(count)} ${t("edificios")}`;
  };
  const eraTitle = document.getElementById("era-title")!;
  const eraSub = document.getElementById("era-sub")!;
  const eraText = document.getElementById("era-text")!;
  const eraConf = document.getElementById("era-conf")!;

  const more = document.getElementById("era-more") as HTMLDetailsElement;
  const sources = document.getElementById("era-sources") as HTMLDetailsElement;
  for (const panel of [more, sources]) panel.addEventListener("toggle", () => {
    if (panel.open) pausePlayback();
  });
  const card = document.getElementById("era-card")!;
  const toggle = document.getElementById("era-toggle")!;
  const setCollapsed = (on: boolean) => {
    card.classList.toggle("collapsed", on);
    toggle.setAttribute("aria-label", t(on ? "Mostrar panel" : "Ocultar panel"));
    toggle.setAttribute("title", t(on ? "Mostrar panel" : "Ocultar panel"));
    toggle.setAttribute("aria-expanded", String(!on));
  };
  let collapsed = matchMedia("(max-width: 860px), (max-height: 540px)").matches;
  try {
    const saved = localStorage.getItem("eraCollapsed");
    if (saved !== null) collapsed = saved === "1";
  } catch { /* Storage may be disabled. */ }
  setCollapsed(collapsed);
  const visit = (view: Viewpoint) => {
    // A phone's open reading panel can cover almost half the scene. Put
    // it away for the visit without changing the saved reading preference.
    if (matchMedia("(max-width: 860px), (max-height: 540px)").matches) setCollapsed(true);
    rig.goTo(view);
  };
  buildCameraBar(rig, visit);
  document.querySelectorAll(sceneControls).forEach(el => panelObserver.observe(el));
  toggle.addEventListener("click", () => {
    const on = !card.classList.contains("collapsed");
    setCollapsed(on);
    try { localStorage.setItem("eraCollapsed", on ? "1" : "0"); } catch { /* Optional preference. */ }
  });

  const showEra = (e: Era, animate = true) => {
    music.setEra(e.id);
    if (animate) {
      gallery.show(e.id);
      more.open = sources.open = false;
      document.getElementById("era-card")!.scrollTop = 0;
    }
    eraTitle.textContent = t(e.title);
    eraSub.textContent = `${eraRange(e)} · ${t(e.subtitle)}`;
    eraText.textContent = t(e.text);
    document.getElementById("era-places")!.replaceChildren(...(ERA_VIEWS[e.id] ?? []).map(id => {
      const view = VIEWPOINTS.find(v => v.id === id)!;
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.place = id;
      if (view.from) {
        button.dataset.viewFrom = String(view.from);
        button.hidden = yearAt(pos) < view.from;
      }
      button.textContent = `↗ ${t(view.name)}`;
      button.title = t("Ir a este lugar · mantiene la fecha actual");
      button.addEventListener("click", () => visit(view));
      return button;
    }));
    document.getElementById("era-detail")!.textContent = t(e.detail);
    document.getElementById("era-look")!.textContent = t(e.look);
    document.getElementById("era-note")!.textContent = t(e.note);
    const sourceLinks = document.getElementById("era-source-links")!;
    sourceLinks.replaceChildren(...e.sources.map(source => {
      const li = document.createElement("li");
      const link = document.createElement("a");
      link.textContent = source.title;
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener";
      li.appendChild(link);
      return li;
    }));
    eraConf.innerHTML = `<span class="dots">${"●".repeat(e.confidence + 1)}${"○".repeat(3 - e.confidence)}</span> ${t(CONFIDENCE_LABEL[e.confidence])}`;
    document.documentElement.style.setProperty("--era", e.color);
    splash.innerHTML = `<div class="splash-title">${t(e.title)}</div><div class="splash-sub">${t(e.subtitle)}</div>`;
    if (!animate) return;
    splash.classList.remove("show");
    // Keep the centre clear when a phone user opens a link or scrubs to
    // a date. The chapter title is already visible above the scene.
    if (constrainedDevice && !playing) return;
    void splash.offsetWidth;
    splash.classList.add("show");
  };

  window.addEventListener("keydown", (ev) => {
    if ((ev.target as HTMLElement).closest("input, select, button, textarea, summary, a")) return;
    if (ev.code === "Space") {
      ev.preventDefault();
      ui.togglePlay();
    } else if (rig.mode === "orbit" || rig.mode === "cine") {
      if (ev.code === "ArrowRight") pos = Math.min(pos + 0.005, 1);
      else if (ev.code === "ArrowLeft") pos = Math.max(pos - 0.005, 0);
      else return;
      invalidate();
    }
  });

  await Promise.all([terrain.ready, previewsReady]);
  if (city) {
    scene.add(city.monuments.group, city.buildings.mesh, city.buildings.balconies.mesh);
    ui.setGrowth(city.buildings.years);
  }
  loading.classList.add("done");
  setTimeout(() => loading.remove(), 900);
  const timer = new THREE.Timer();
  let lastHash = 0;

  // Use only rendered frames for adaptation; an idle or hidden tab is not a slow GPU.
  let automatic = true;
  const monitor = createQualityMonitor();
  let recovering = false;
  let lastRender = 0;
  let renderedFrames = 0;
  let shadowFrames = 0;
  let lastShadow = 0;
  let pendingShadow = false;
  const focus = new THREE.Vector3();
  const setQuality = (level: number, preserveTextureDetail = false) => {
    quality = level;
    gtao.enabled = !constrainedDevice && level > 0 && floatTargets;
    terrain.setDetail(level > 0 || preserveTextureDetail ? 1 : 0);
    const shadowSize = shadowSizeFor(level);
    if (sun.shadow.mapSize.x !== shadowSize) {
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      sun.shadow.mapSize.set(shadowSize, shadowSize);
    }
    renderer.shadowMap.needsUpdate = true;
    resize();
    monitor.reset();
    lastRender = 0;
  };
  recoverRenderer = () => {
    // Restore with a smaller GPU budget, including cached shadows and a fresh frame.
    prepared.clear();
    recovering = true;
    setQuality(0);
    timer.reset();
    lastRender = 0;
    const detailSelect = document.querySelector<HTMLSelectElement>("#detail-select");
    if (detailSelect) detailSelect.value = "0";
  };
  const adaptQuality = (now: number) => {
    const previous = lastRender;
    const elapsed = now - previous;
    lastRender = now;
    if (!automatic || recovering || !previous) return;
    const next = monitor.sample(elapsed, quality);
    // Frame cadence and the photo cache have independent budgets.
    if (next !== quality) setQuality(next, true);
  };
  const settings = document.createElement("div");
  settings.className = "scene-settings";
  settings.id = "scene-settings";
  settings.hidden = true;
  settings.setAttribute("role", "region");
  settings.setAttribute("aria-labelledby", "settings-btn");
  settings.innerHTML = `
    <label>Luz <select id="light-select" aria-label="Luz"><option value="day">Día</option><option value="late">Tarde</option></select></label>
    <label>Detalle <select id="detail-select" aria-label="Detalle"><option value="auto">Auto</option><option value="2">Alto</option><option value="1">Medio</option><option value="0">Ligero</option></select></label>
    <button id="labels-toggle" aria-pressed="true" title="Mostrar u ocultar nombres">Nombres</button>
    <div class="music-controls">
      <button id="music-toggle" aria-pressed="false" aria-describedby="music-description">Música</button>
      <label>Volumen <input id="music-volume" type="range" min="0" max="100" value="35" aria-label="Volumen de la música" />
        <span id="music-level" aria-hidden="true"></span></label>
      <p id="music-description">Cuerdas suaves · música original inspirada en cada etapa</p>
      <p id="music-status" role="status"></p>
    </div>`;
  document.getElementById("clock")!.appendChild(settings);
  const settingsButton = document.getElementById("settings-btn")!;
  const setSettingsOpen = (open: boolean, restoreFocus = false) => {
    settings.hidden = !open;
    settingsButton.setAttribute("aria-expanded", String(open));
    if (open) pausePlayback();
    if (restoreFocus) settingsButton.focus();
  };
  settingsButton.addEventListener("click", () => setSettingsOpen(!!settings.hidden));
  document.addEventListener("pointerdown", event => {
    const target = event.target as Node;
    if (!settings.contains(target) && !settingsButton.contains(target)) setSettingsOpen(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !settings.hidden) {
      setSettingsOpen(false, true);
      event.preventDefault();
    }
  });
  document.getElementById("info-btn")!.addEventListener("click", () => setSettingsOpen(false));
  document.addEventListener("ronda:interface", () => setSettingsOpen(false));
  bindTranslations(settings);
  settings.querySelector<HTMLSelectElement>("#light-select")!.onchange = (event) => {
    const late = (event.target as HTMLSelectElement).value === "late";
    SUN_DIR.set(-1400, late ? 650 : 1150, 900).normalize();
    sun.position.copy(SUN_DIR).multiplyScalar(2500);
    HAZE.set(late ? 0xe3c3a5 : 0xb9c6d2);
    scene.fog!.color.copy(HAZE);
    sky.align();
    sun.color.set(late ? 0xffd6a0 : 0xffe7c4);
    sun.intensity = late ? 2.5 : 2.8;
    renderer.shadowMap.needsUpdate = true;
    invalidate();
  };
  settings.querySelector<HTMLSelectElement>("#detail-select")!.onchange = (event) => {
    const value = (event.target as HTMLSelectElement).value;
    automatic = value === "auto";
    recovering = false;
    setQuality(automatic ? initialQuality : Number(value));
  };
  settings.querySelector<HTMLButtonElement>("#labels-toggle")!.onclick = (event) => {
    labelsOn = !labelsOn;
    (event.currentTarget as HTMLButtonElement).setAttribute("aria-pressed", String(labelsOn));
    labelRenderer.domElement.classList.toggle("hide-names", !labelsOn);
    invalidate();
  };
  const music = bindMusicControls();
  document.addEventListener("visibilitychange", () => { timer.reset(); monitor.reset(); invalidate(); lastRender = 0; });
  const previousCamera = new THREE.Matrix4();
  let previousYear = NaN;
  let lastUI = 0;
  let displayedYear = NaN;
  let hashYear = NaN;
  onLanguageChange(() => {
    const year = yearAt(pos);
    showEra(eraAt(year), false);
    ui.setPos(pos, year, eraAt(year));
    yearEl.textContent = formatYear(year);
    showCount(year);
    const heading = t(card.classList.contains("collapsed") ? "Mostrar panel" : "Ocultar panel");
    toggle.setAttribute("aria-label", heading);
    toggle.setAttribute("title", heading);
    invalidate();
  });
  document.addEventListener("ronda:interface", () => {
    frameSubject(document.documentElement.clientWidth, document.documentElement.clientHeight);
    rig.refit();
    invalidate();
  });

  // Gancho de depuración para capturas: __ronda.shot(año, [x, y, z], [tx, ty, tz]) dibuja un
  // fotograma con ese año y esa cámara y para el bucle hasta __ronda.resume().
  (window as unknown as { __ronda: object }).__ronda = {
    shot(year: number, cam?: [number, number, number], tgt?: [number, number, number]) {
      pos = posAt(year);
      playing = false;
      rig.setPose(cam, tgt);
      document.body.classList.add("shot");
      frozen = false;
      invalidate();
      frame();
      frame();
      frozen = true;
    },
    view(year: number, id: string) {
      pos = posAt(year);
      playing = false;
      rig.jumpTo(VIEWPOINTS.find((v) => v.id === id)!);
      document.body.classList.add("shot");
      frozen = false;
      invalidate();
      frame();
      frame();
      frozen = true;
    },
    resume() {
      document.body.classList.remove("shot");
      frozen = false;
      invalidate();
    },
    stats() {
      return { renderedFrames, framePending, cityReady: !!city, shadowFrames, shadowTexel: (sc.right - sc.left) / sun.shadow.mapSize.x, quality, year: previousYear, pixelRatio: renderer.getPixelRatio(), ao: gtao.enabled,
        calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
        geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
        terrainTextures: terrain.textureStats() };
    },
    dbg: { scene, renderer, gtao, sun, composer, direct: false },
  };

  // Compile with the lights and colour space of the next draw. On mobile
  // drivers even a linked program can block on the first attribute query.
  // Spread those queries over the frames before a new layer appears.
  async function preparePrograms(group: THREE.Object3D, visibleFrom: number) {
    const parallel = renderer.extensions.has("KHR_parallel_shader_compile");
    const ahead = () => playing && !contextLost && yearAt(pos) < visibleFrom;
    if (contextLost || (!parallel && !ahead())) return;
    const target = renderer.getRenderTarget();
    const start = renderer.info.programs?.length ?? 0;
    let compiling;
    try {
      if (gtao.enabled) renderer.setRenderTarget(composer.readBuffer);
      if (parallel) compiling = renderer.compileAsync(group, camera, scene);
      else renderer.compile(group, camera, scene);
    } finally {
      renderer.setRenderTarget(target);
    }
    const added = renderer.info.programs?.slice(start) ?? [];
    if (compiling) await compiling;
    if (!added.length || !ahead()) return;
    // Without a completion query, allow the GPU queue to drain first.
    if (!parallel) await new Promise(resolve => setTimeout(resolve, 90));
    for (const program of added) {
      await afterPaint();
      if (!ahead()) return;
      if (renderer.info.programs?.includes(program)) program.getAttributes();
    }
  }

  function prepareAhead(object: THREE.Object3D | undefined, visibleFrom: number) {
    if (!object || prepared.has(object)) return;
    prepared.add(object);
    void preparePrograms(object, visibleFrom).catch(error => console.warn("Shader preparation failed", error));
  }

  async function prepareModern() {
    const { createModern } = await import("./modern");
    const detail = await createModern(dem, terrain.roofTextures, trees.group, sky.uniforms, invalidate);
    await preparePrograms(detail.group, 2022).catch(error => console.warn("Map shader preparation failed", error));
    modern = detail;
    scene.add(detail.group);
    const current = yearAt(pos);
    requestMaterials(current, invalidate);
    city?.monuments.update(current, true);
    invalidate();
  }

  function frame() {
    if (frozen || document.hidden || contextLost) return;
    timer.update();
    const dt = Math.min(timer.getDelta(), 0.1);
    if (playing) {
      pos += (dt * speed) / PLAY_SECONDS;
      if (pos >= 1) {
        pos = 1;
        pausePlayback();
      }
    }
    const year = yearAt(pos);
    if (playing) {
      // All city blocks share one material. Compile it once with a single
      // representative mesh, without uploading the other blocks.
      if (city && year >= -760 && year < city.buildings.years[0]) {
        prepareAhead(city.buildings.mesh.children[0], city.buildings.years[0]);
      }
      if (year >= 1751 && year < 1759) prepareAhead(city?.monuments.puenteNuevo, 1759);
      if (year >= 1797 && year < 1806) prepareAhead(alameda.group, 1806);
    }
    // Allow a short lead during playback. Map features and tree edits stay
    // hidden until 2022, including when the user seeks during preparation.
    if (!modernRequested && (year >= 2022 || (playing && year >= 2020))) {
      modernRequested = true;
      void prepareModern().catch(error => console.warn("Optional modern detail unavailable", error));
    }
    const now = performance.now();
    const yearChanged = year !== previousYear;
    if (yearChanged) {
      if (!sierraRequested && year >= RURAL_PREFETCH) {
        sierraRequested = true;
        void sierra.then(detail => detail?.refine(invalidate));
      }
      requestMaterials(year, invalidate);
      city?.buildings.setYear(year, yearsPerStep(pos));
      const coverChanged = terrain.setYear(year);
      city?.monuments.update(year, !!modern);
      // Keep the same shadow through early prehistory. Coalesce changes as
      // scrub thins and buildings grow. Always draw the exact state on pause.
      pendingShadow ||= coverChanged || Math.max(previousYear, year) >= (city?.buildings.years[0] ?? Infinity);
      dirty = true;
    }
    const era = eraAt(year);
    if (era !== currentEra) { currentEra = era; showEra(era); }
    if (year !== displayedYear && (!playing || now - lastUI > 80)) {
      ui.setPos(pos, year, era);
      document.querySelectorAll<HTMLButtonElement>("[data-view-from]").forEach(button => {
        button.hidden = year < Number(button.dataset.viewFrom);
      });
      yearEl.textContent = formatYear(year);
      showCount(year);
      lastUI = now;
      displayedYear = year;
    }
    if (year !== hashYear && (!playing || now - lastHash > 500)) {
      lastHash = now;
      hashYear = year;
      history.replaceState(null, "", `#year=${Math.round(year)}`);
    }
    previousYear = year;
    rig.update(dt, camFor(year));
    camera.updateMatrixWorld();
    const cameraChanged = camera.matrixWorld.elements.some((value, i) =>
      Math.abs(value - previousCamera.elements[i]) > (i < 12 ? 1e-7 : 1e-5));
    if (!dirty && !cameraChanged && !pendingShadow) { lastRender = 0; return; }
    if (rig.mode === "orbit" || rig.mode === "cine") focus.copy(rig.controls.target);
    else camera.getWorldDirection(focus).multiplyScalar(180).add(camera.position);
    if (modern?.update(year, camera)) renderer.shadowMap.needsUpdate = true;
    if (city?.buildings.balconies.update(camera.position, year >= 2022 && quality > 0)) renderer.shadowMap.needsUpdate = true;
    if (alameda.update(year, camera, quality > 0)) renderer.shadowMap.needsUpdate = true;
    tajo.update(year, camera, dt);
    trees.update(camera, quality > 0, !!modern?.group.visible, alameda.open);
    if (fitShadows(focus, camera.position.distanceTo(focus))) renderer.shadowMap.needsUpdate = true;
    if (terrain.update(camera, focus)) renderer.shadowMap.needsUpdate = true;
    if (pendingShadow && (!playing || now - lastShadow >= 80)) renderer.shadowMap.needsUpdate = true;
    if (renderer.shadowMap.needsUpdate) {
      lastShadow = now;
      shadowFrames++;
      pendingShadow = false;
    }
    landmarks.update(year, camera, panels);
    railway.update(year, camera);
    previousCamera.copy(camera.matrixWorld);
    renderer.info.reset();
    if (!gtao.enabled || (window as unknown as { __ronda: { dbg: { direct: boolean } } }).__ronda.dbg.direct) renderer.render(scene, camera);
    else composer.render();
    if (labelsOn) labelRenderer.render(scene, camera);
    dirty = false;
    renderedFrames++;
    adaptQuality(now);
    schedule();
  }
  started = true;
  schedule();
  if (!city) {
    await afterPaint();
    const next = await prepareCity(await loadBuildings());
    // A user may have changed the date or language during the download.
    const year = yearAt(pos);
    city = next;
    ui.setGrowth(city.buildings.years);
    showCount(year);
    city.buildings.setYear(year, yearsPerStep(pos));
    city.monuments.update(year, !!modern);
    scene.add(city.monuments.group, city.buildings.mesh, city.buildings.balconies.mesh);
    requestMaterials(year, invalidate);
    if (year >= city.buildings.years[0]) {
      renderer.shadowMap.needsUpdate = true;
      invalidate();
    }
  }
}

/** Barra de cámara: modos y vistas. */
function buildCameraBar(rig: ReturnType<typeof createCameraRig>, visit: (view: Viewpoint) => void) {
  const bar = document.getElementById("cambar")!;
  const modes: Array<[CamMode, string, string, string]> = [
    ["cine", "Cine", "La cámara se mueve sola mientras pasa el tiempo.", '<path d="M3 6h12v12H3zM15 10l6-3.5v11L15 14z"/>'],
    ["orbit", "Órbita", "Arrastra para girar · botón derecho para desplazar · rueda para acercar · doble clic para volar a un punto.", '<circle cx="12" cy="12" r="2.6"/><ellipse cx="12" cy="12" rx="9.5" ry="4.2" fill="none" stroke="currentColor" stroke-width="1.8"/>'],
    ["fly", "Vuelo", "W A S D para moverte · Q / E para bajar y subir · arrastra para mirar · Mayús para ir rápido · rueda para la velocidad.", '<path d="M21 3 3 10.5l7 2.5 2.5 7z"/>'],
    ["walk", "Paseo", "A pie de calle · W A S D para andar · arrastra para mirar · Mayús para correr.", '<circle cx="13" cy="4" r="2.2"/><path d="M11 8h3l3 4-1.6 1.2L13.5 11l-.8 3.6 2.8 3V22h-2v-3.6l-2.4-2.4-1.5 3.6L7.6 22l-1.8-1 2.4-4.7L9.6 10 8 11.2V14H6V10z"/>'],
  ];
  bar.innerHTML = `
    <div class="cam-modes">
      ${modes.map(([m, label, , icon]) => `<button data-mode="${m}"><svg viewBox="0 0 24 24">${icon}</svg><span>${label}</span></button>`).join("")}
    </div>
    <div class="cam-help"></div>
    <div class="cam-views">
      <button class="cam-views-title" aria-expanded="false">Vistas</button>
      ${VIEWPOINTS.map((v) => `<button data-view="${v.id}"${v.from ? ` data-view-from="${v.from}" hidden` : ""}>${v.name}</button>`).join("")}
    </div>
    <button class="ui-toggle" aria-pressed="false"></button>`;
  bindTranslations(bar);
  const uiToggle = bar.querySelector<HTMLButtonElement>(".ui-toggle")!;
  const refreshToggle = () => {
    const hidden = document.body.classList.contains("ui-hidden");
    uiToggle.textContent = t(hidden ? "Mostrar interfaz" : "Ocultar interfaz");
    uiToggle.setAttribute("aria-pressed", String(hidden));
  };
  uiToggle.addEventListener("click", () => {
    document.body.classList.toggle("ui-hidden");
    document.getElementById("info")!.classList.remove("open");
    document.dispatchEvent(new Event("ronda:interface"));
    refreshToggle();
  });
  refreshToggle();
  const viewMenu = bar.querySelector<HTMLElement>(".cam-views")!;
  const viewToggle = bar.querySelector<HTMLButtonElement>(".cam-views-title")!;
  viewToggle.addEventListener("click", () => {
    const open = viewMenu.classList.toggle("open");
    viewToggle.setAttribute("aria-expanded", String(open));
  });
  const help = bar.querySelector<HTMLDivElement>(".cam-help")!;
  const sync = (m: CamMode) => {
    bar.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((b) => {
      b.classList.toggle("on", b.dataset.mode === m);
      b.setAttribute("aria-pressed", String(b.dataset.mode === m));
    });
    help.textContent = t(modes.find((x) => x[0] === m)![2]);
  };
  rig.onModeChange = sync;
  sync(rig.mode);
  onLanguageChange(() => { sync(rig.mode); refreshToggle(); });
  bar.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((b) => b.addEventListener("click", () => {
    rig.setMode(b.dataset.mode as CamMode);
  }));
  bar.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((b) =>
    b.addEventListener("click", () => {
      viewMenu.classList.remove("open");
      viewToggle.setAttribute("aria-expanded", "false");
      visit(VIEWPOINTS.find((v) => v.id === b.dataset.view)!);
    }),
  );

  const info = document.getElementById("info")!;
  document.getElementById("info-btn")!.addEventListener("click", () => info.classList.toggle("open"));
  info.querySelector(".close")!.addEventListener("click", () => info.classList.remove("open"));
}

main().catch(error => showStartupError("No se pudo cargar el mapa. Comprueba la conexión y vuelve a intentarlo.", error));
