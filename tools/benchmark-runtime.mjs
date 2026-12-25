// Run against a production build, one browser at a time. Fresh contexts keep
// the two entry points independent. Mobile is an emulated viewport, touch and
// DPR. MOBILE_NETWORK=1 applies a reproducible Chrome network and CPU limit.
import { chromium, webkit } from 'playwright-core';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import assert from 'node:assert/strict';
import { prepareScene } from './local-scene.mjs';

const [url = 'http://localhost:5317', output = '/tmp/ronda-benchmark/runtime', profile = 'phone'] = process.argv.slice(2);
const devices = { desktop: [1440, 900, 1], retina: [1440, 900, 2], uhd: [3840, 2160, 1],
  phone: [390, 844, 3], tablet: [1024, 1366, 2] };
if (!Object.hasOwn(devices, profile)) throw new Error(`Unknown profile: ${profile}`);
const [width, height, deviceScaleFactor] = devices[profile];
const touch = profile === 'phone' || profile === 'tablet';
const throttled = process.env.MOBILE_NETWORK === '1';
const fullTour = process.env.PLAYBACK_TEST === 'full';
const tourMusic = process.env.TOUR_MUSIC === '1';
if (tourMusic && !fullTour) throw new Error('TOUR_MUSIC=1 requires PLAYBACK_TEST=full');
const memory = Number(process.env.MEMORY_GB);
if (process.env.MEMORY_GB && ![2, 4, 8].includes(memory)) throw new Error('Use MEMORY_GB=2, 4 or 8');
if (throttled && process.env.PW_BROWSER === 'webkit') throw new Error('Network emulation needs Chrome CDP');
const browser = process.env.PW_BROWSER === 'webkit' ? await webkit.launch()
  : await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const result = { browser: browser.browserType().name(), version: browser.version(), profile, width, height,
  deviceScaleFactor, limits: throttled ? { mbps: 10, latencyMs: 60, cpuSlowdown: 3 } : null,
  entry: {}, motion: {}, errors: [] };
if (memory) result.reportedMemoryGB = memory;

async function settle(page, modern) {
  await page.waitForFunction(() => window.firstFrame > 0, null, { timeout: 90000 });
  await page.waitForLoadState('networkidle', { timeout: 90000 });
  await page.waitForFunction(modern => {
    const r = window.__ronda;
    if (!r?.stats().renderedFrames || r.stats().cityReady === false || r.stats().terrainTextures?.loading) return false;
    if (modern && !r.dbg.scene.getObjectByName('Present-day mapped detail')?.visible) return false;
    return performance.now() - performance.getEntriesByType('resource').reduce((last, e) =>
      Math.max(last, e.responseEnd), 0) > 450;
  }, modern, { timeout: 90000 });
  // Allow queued bitmap decodes to update the paused view.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function measure(page, year) {
  await page.goto(`${url}/#year=${year}`, { waitUntil: 'domcontentloaded' });
  await settle(page, year >= 2022);
  return page.evaluate(() => {
    const r = window.__ronda, { renderer, scene } = r.dbg;
    const stats = r.stats(), gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const resources = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')]
      .filter(e => e.name.startsWith(location.origin + '/'));
    // Size of unique geometry arrays and a mip-inclusive estimate of active
    // colour/normal images. Does not include render targets or driver overhead.
    const seen = new Set(), images = new Set();
    let geometryBytes = 0, imageBytes = 0;
    const inspect = texture => {
      const image = texture?.isTexture && texture.image;
      if (!image?.width || !image.height || !renderer.properties.get(texture).__webglInit ||
        images.has(texture.source)) return;
      images.add(texture.source);
      const bytes = image.data?.byteLength ?? image.width * image.height * 4;
      imageBytes += bytes * (texture.generateMipmaps ? 4 / 3 : 1);
    };
    scene.traverse(obj => {
      if (!obj.geometry) return;
      for (const attr of [...Object.values(obj.geometry.attributes), obj.geometry.index, obj.instanceMatrix, obj.instanceColor]) {
        if (!attr || seen.has(attr.array)) continue;
        seen.add(attr.array);
        geometryBytes += attr.array.byteLength;
      }
      for (const material of [obj.material].flat()) {
        Object.values(material).forEach(inspect);
        Object.values(renderer.properties.get(material).uniforms ?? {}).forEach(u => inspect(u.value));
      }
    });
    return {
      gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
      buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight], quality: stats.quality,
      firstFrameMs: Math.round(window.firstFrame),
      lastResourceMs: Math.round(Math.max(...resources.map(e => e.responseEnd))),
      encodedBytes: resources.reduce((sum, e) => sum + e.encodedBodySize, 0),
      requests: resources.length, geometryBytes, estimatedImageBytes: Math.round(imageBytes),
      calls: stats.calls, triangles: stats.triangles, textures: stats.textures,
      maxLongTaskMs: window.longTasks && Math.round(Math.max(0, ...window.longTasks)),
      blockedMs: window.longTasks && Math.round(window.longTasks.reduce((t, d) => t + d - 50, 0)),
    };
  });
}

async function motion(page, mode) {
  const cine = mode === 'cine';
  await page.evaluate(cine => {
    const r = window.__ronda;
    r.view(cine ? 2026 : 1880, cine ? 'general' : 'tajo');
    r.resume();
  }, cine);
  await settle(page, cine);
  await page.locator(cine ? '[data-mode="cine"]' : '.tl-play').evaluate(button => button.click());
  await page.waitForTimeout(1100);
  const sample = await page.evaluate(() => new Promise(resolve => {
    const r = window.__ronda;
    const intervals = [];
    let start = 0, last = 0, first;
    function frame(now) {
      if (!start) { start = now; first = r.stats(); }
      else intervals.push(now - last);
      last = now;
      if (now - start < 3200) { requestAnimationFrame(frame); return; }
      const end = r.stats();
      intervals.sort((a, b) => a - b);
      resolve({
        frames: end.renderedFrames - first.renderedFrames, seconds: (now - start) / 1000,
        fps: (end.renderedFrames - first.renderedFrames) * 1000 / (now - start),
        medianMs: intervals[Math.floor(intervals.length / 2)], p95Ms: intervals[Math.floor(intervals.length * 0.95)],
        over38Ms: intervals.filter(d => d > 38).length,
        startQuality: first.quality, endQuality: end.quality,
        shadowFrames: end.shadowFrames == null ? null : end.shadowFrames - first.shadowFrames,
        startYear: first.year, endYear: end.year,
      });
    }
    requestAnimationFrame(frame);
  }));
  assert.ok(sample.frames > 0 && (cine || sample.endYear > sample.startYear), 'The camera or timeline did not move');
  if (!cine) await page.locator('.tl-play').evaluate(button => button.click());
  return sample;
}

// Use the prehistoric page so no later imagery has been warmed. The short
// run holds the bridge in view. The full tour moves the camera at 1x.
async function playback(page) {
  if (!fullTour) await page.evaluate(() => {
    const r = window.__ronda;
    r.view(1950, 'puente');
    r.resume();
  });
  await settle(page, false);
  // The normal test profile starts muted. Switch on the existing mix with
  // a real gesture and measure its clock independently of scene frames.
  if (tourMusic) {
    await page.evaluate(() => {
      const probe = window.tourAudio = { starts: 0, late: 0 };
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        probe.context ??= this.context;
        probe.starts++;
        probe.last = args[0];
        if (args[0] < this.context.currentTime - .05) probe.late++;
        return start.apply(this, args);
      };
    });
    await page.locator('#timeline-music').click();
    await page.waitForFunction(() => window.tourAudio.context?.state === 'running');
  }
  const sample = await page.evaluate(full => new Promise((resolve, reject) => {
    const r = window.__ronda, first = r.stats(), start = performance.now();
    const intervals = [];
    let minQuality = first.quality, maxTextures = first.textures;
    let last = start;
    const frame = () => {
      const now = performance.now(), state = r.stats();
      intervals.push({ ms: +(now - last).toFixed(1), year: +state.year.toFixed(2) });
      last = now;
      minQuality = Math.min(minQuality, state.quality);
      maxTextures = Math.max(maxTextures, state.textures);
      if (now - start > (full ? 420000 : 90000)) return reject(new Error('Timeline did not finish'));
      if (state.year < 2026) return requestAnimationFrame(frame);
      // Include the next few callbacks. The first shadow draw can follow
      // the visible object by up to 80 ms during playback.
      const transitionMaxMs = {};
      for (const year of [-647, 1759, 1806, 2022]) {
        if (first.year >= year) continue;
        const index = intervals.findIndex(frame => frame.year >= year);
        transitionMaxMs[year] = Math.max(...intervals.slice(index, index + 8).map(frame => frame.ms));
      }
      intervals.sort((a, b) => a.ms - b.ms);
      const percentile = p => intervals[Math.floor(intervals.length * p)].ms;
      const frames = state.renderedFrames - first.renderedFrames;
      resolve({
        startYear: first.year, endYear: state.year, speed: full ? 1 : 2, frames,
        seconds: (now - start) / 1000, fps: frames * 1000 / (now - start),
        medianMs: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99),
        over38Ms: intervals.filter(i => i.ms > 38).length, transitionMaxMs,
        slowest: intervals.slice(-5).reverse(), startQuality: first.quality, endQuality: state.quality,
        minQuality, maxTextures, peakDetailBytes: state.terrainTextures.peakBytes,
        shadowFrames: state.shadowFrames == null ? null : state.shadowFrames - first.shadowFrames,
      });
    };
    if (full) document.querySelector('[data-mode="cine"]').click();
    else document.querySelector('.tl-speed [data-s="2"]').click();
    document.querySelector('.tl-play').click();
    requestAnimationFrame(frame);
  }), fullTour);
  if (tourMusic) {
    sample.audio = await page.evaluate(() => {
      const { context, starts, last, late } = window.tourAudio;
      return { starts, late, last, state: context.state, clock: context.currentTime, sampleRate: context.sampleRate };
    });
    assert.equal(sample.audio.state, 'running');
    assert.ok(sample.audio.starts > 100 && sample.audio.last > sample.seconds - 3, 'Music stopped before 2026');
  }
  assert.ok(sample.frames > 0 && sample.startYear === (fullTour ? -25000 : 1950) && sample.endYear === 2026);
  if (fullTour) await page.locator('[data-mode="orbit"]').evaluate(button => button.click());
  await settle(page, true);
  return sample;
}

try {
  for (const year of [-25000, 2026]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor, isMobile: touch,
      hasTouch: touch, reducedMotion: 'reduce' });
    if (memory) await page.addInitScript(value => {
      Object.defineProperty(navigator, 'deviceMemory', { value });
    }, memory);
    if (throttled) {
      const { mbps, latencyMs, cpuSlowdown } = result.limits;
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false, latency: latencyMs, connectionType: 'cellular4g',
        downloadThroughput: mbps * 1e6 / 8, uploadThroughput: mbps * 1e6 / 8,
      });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuSlowdown });
    }
    await prepareScene(page);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    page.on('pageerror', error => result.errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') result.errors.push(msg.text()); });
    await page.addInitScript(() => {
      performance.setResourceTimingBufferSize(1000);
      if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
        window.longTasks = [];
        new PerformanceObserver(list => window.longTasks.push(...list.getEntries().map(e => e.duration)))
          .observe({ type: 'longtask', buffered: true });
      }
      function firstDraw() {
        if (!window.__ronda?.stats().renderedFrames) requestAnimationFrame(firstDraw);
        else window.firstFrame = performance.now();
      }
      requestAnimationFrame(firstDraw);
    });
    result.entry[year] = await measure(page, year);
    if (year === -25000 && (fullTour || process.env.PLAYBACK_TEST === '1')) result.motion.playback = await playback(page);
    if (year === 2026) {
      const first = await page.evaluate(() => window.__ronda.stats().renderedFrames);
      await page.waitForTimeout(1000);
      result.idleFrames = await page.evaluate(() => window.__ronda.stats().renderedFrames) - first;
      for (const mode of ['cine', 'timeline']) result.motion[mode] = await motion(page, mode);
    }
    await page.close();
  }
  await mkdir(dirname(output), { recursive: true });
  await writeFile(`${output}.json`, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
  assert.deepEqual(result.errors, []);
} finally {
  await browser.close();
}
