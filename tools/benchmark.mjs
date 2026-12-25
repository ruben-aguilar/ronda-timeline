import { prepareScene } from './local-scene.mjs';
// npm run benchmark -- http://localhost:5317 docs/performance/after
// Uses installed Chrome and WebGL timer queries. These are GPU timings, not FPS estimates.
import { chromium } from 'playwright-core';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
const [url = 'http://localhost:5317', output = '/tmp/ronda-benchmark/scene', profile = 'fixed'] = process.argv.slice(2);
const screens = {
  fixed: [1440, 900, 1], desktop: [1440, 900, 1], retina: [1440, 900, 2], uhd: [3840, 2160, 1],
  phone: [390, 844, 3], phoneFixed: [390, 844, 3], tablet: [1024, 1366, 2],
};
if (!Object.hasOwn(screens, profile)) throw new Error(`Unknown screen profile: ${profile}`);
const [width, height, deviceScaleFactor] = screens[profile];
const touch = profile.startsWith('phone') || profile === 'tablet';
await mkdir(dirname(output), { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor,
    hasTouch: touch, isMobile: touch, reducedMotion: 'reduce' });
  await prepareScene(page);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text()); });
  // The reference build also has a third-party font stylesheet. Keep both runs local.
  await page.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto(`${url}/#year=2026`);
  await page.waitForFunction(() => window.__ronda, null, { timeout: 60000 });
  await page.waitForFunction(() => window.__ronda.dbg.scene.getObjectByName('Present-day mapped detail')?.visible);
  // Pin both builds to the same world coordinates, field of view and drawing buffer.
  const result = await page.evaluate(profile => {
    const r = window.__ronda, gl = r.dbg.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const cameras = {
      general: [[-1250, 288.25, -650], [60, 143.25, 120]],
      // Capture the actual eye after the reference orbit control clamps its
      // polar angle, including the old elevation correction under the span.
      tajo: [[-359.958211, 95.727369, 239.975566], [6, 89.06785, 26]],
      // Both the old and corrected cliff leave this sight line open.
      puente: [[-159, 79, 119], [3, 65, 27]],
      alameda: [[-470, 148.5, -170], [-280, 122, -290]],
      estacion: [[160, 267, -1190], [610, 145.5, -1000]],
    };
    window.benchView = view => {
      if (profile !== 'fixed' && profile !== 'phoneFixed') return r.view(2026, view);
      r.shot(2026, ...cameras[view]);
      if (profile === 'phoneFixed') {
        const camera = r.dbg.composer.passes[0].camera;
        camera.fov = 42;
        camera.clearViewOffset();
        camera.updateProjectionMatrix();
        r.shot(2026);
      }
    };
    window.fixedCameras = cameras;
    return { gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
      profile, viewport: [innerWidth, innerHeight], views: Object.keys(cameras), results: [] };
  }, profile);
  for (const view of result.views) {
    // Wait for this specific view. Moving between views can release a
    // previously warm image before its GPU timer query starts.
    await page.evaluate(view => { window.benchView(view); window.__ronda.resume(); }, view);
    await page.waitForLoadState('networkidle');
    await page.waitForFunction(() => !window.__ronda.stats().terrainTextures?.loading);
    await page.waitForTimeout(180);
    const sample = await page.evaluate(async ({ profile, view }) => {
      const r = window.__ronda, d = r.dbg, gl = d.renderer.getContext();
      const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      if (!timer) throw new Error('GPU timer queries unavailable');
      // Observe the active rendering path once. Some releases use the
      // composer for an output pass even when occlusion is disabled.
      let composed = false;
      const compose = d.composer.render;
      d.composer.render = function (...args) { composed = true; return compose.apply(this, args); };
      try { window.benchView(view); } finally { d.composer.render = compose; }
      const camera = d.composer.passes[0].camera;
      const eye = camera.position.toArray(), fov = camera.fov;
      if (profile === 'fixed' || profile === 'phoneFixed') {
        const [position, target] = window.fixedCameras[view];
        const forward = camera.getWorldDirection(camera.position.clone());
        const expected = camera.position.clone().fromArray(target).sub(camera.position).normalize();
        if (eye.some((x, i) => Math.abs(x - position[i]) > 0.001) || forward.distanceTo(expected) > 0.0001 || fov !== 42) {
          throw new Error(`Unexpected camera for ${view}: ${eye}, ${fov}°`);
        }
        const ratio = profile === 'phoneFixed' ? 1.5 : 1;
        d.renderer.setPixelRatio(ratio);
        d.renderer.setSize(innerWidth, innerHeight);
        if (composed) {
          d.composer.setPixelRatio(ratio);
          d.composer.setSize(innerWidth, innerHeight);
          d.gtao.enabled = profile === 'fixed';
          d.gtao.setSize(d.gtao.enabled ? innerWidth / 2 : 1, d.gtao.enabled ? innerHeight / 2 : 1);
        }
      }
      d.renderer.info.autoReset = false;
      const render = () => {
        // Submit exactly one stationary draw. The reference shot helper
        // can draw twice while its orbit constraint settles.
        if (composed) {
          d.gtao.setGBuffer(d.composer.readBuffer.depthTexture);
          d.composer.render();
        } else d.renderer.render(d.scene, camera);
        gl.flush();
      };
      for (let i = 0; i < 5; i++) render();
      const times = [];
      for (let i = 0; i < 40; i++) {
        d.renderer.info.reset();
        const query = gl.createQuery();
        gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
        render();
        gl.endQuery(timer.TIME_ELAPSED_EXT);
        const deadline = performance.now() + 10000;
        while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
          if (performance.now() > deadline) throw new Error('GPU query timeout');
          await new Promise(resolve => setTimeout(resolve, 4));
        }
        if (gl.getParameter(timer.GPU_DISJOINT_EXT)) throw new Error('Disjoint GPU timer; rerun');
        times.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
        gl.deleteQuery(query);
      }
      times.sort((a,b) => a-b);
      return {
        pixelRatio: d.renderer.getPixelRatio(), drawingBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
        view, eye, fov, composed, samples: composed ? d.composer.readBuffer.samples : 0,
        medianMs: (times[19] + times[20]) / 2, p90Ms: times[35],
        calls: d.renderer.info.render.calls, triangles: d.renderer.info.render.triangles,
      };
    }, { profile, view });
    const { pixelRatio, drawingBuffer, ...timings } = sample;
    Object.assign(result, { pixelRatio, drawingBuffer });
    result.results.push(timings);
    await page.evaluate(() => document.getElementById('era-card').classList.add('collapsed'));
    await page.screenshot({ path: `${output}-${view}.png` });
  }
  delete result.views;
  result.errors = errors;
  await writeFile(`${output}.json`, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
  if (errors.length) process.exitCode = 1;
} finally { await browser.close(); }
