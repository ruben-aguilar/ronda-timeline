// Exercise viewport changes, new shadow targets and image eviction together.
// Count explicit allocations and releases. Browser and driver memory can differ.
import assert from 'node:assert/strict';
import { launchSceneBrowser, prepareScene } from './local-scene.mjs';

const site = new URL(process.argv[2] ?? 'http://localhost:5317');
site.hash = 'year=2026';
const portrait = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
const route = [
  [-25000, 'general', '0'], [1793, 'puente', '1'], [1937, 'toros', '2'],
  [1956, 'general', '1'], [2023, 'estacion', '0'], [2026, 'estacion', '2'],
  [2026, 'alameda', '2'], [2026, 'socorro', '1'], [2026, 'puente-rio', '0'], [2026, 'puente', 'auto'],
];
const browser = await launchSceneBrowser({ mobile: true });
try {
  const page = await browser.newPage({ viewport: portrait, isMobile: true,
    hasTouch: true, deviceScaleFactor: 3, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await prepareScene(page);
  await page.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype;
    const counts = window.glCounts = {};
    for (const type of ['Texture', 'Framebuffer', 'Renderbuffer', 'Buffer', 'Program', 'VertexArray']) {
      // Do not keep a WebGL object alive just to observe its deletion.
      const live = new WeakSet();
      const create = proto['create' + type], release = proto['delete' + type];
      counts[type] = 0;
      proto['create' + type] = function (...args) {
        const resource = create.apply(this, args);
        if (resource) { live.add(resource); counts[type]++; }
        return resource;
      };
      proto['delete' + type] = function (resource) {
        if (resource && live.delete(resource)) counts[type]--;
        return release.call(this, resource);
      };
    }
  });
  await page.goto(site.href);
  await page.waitForFunction(() => window.__ronda?.dbg.scene.getObjectByName('Present-day mapped detail')?.visible);
  const settle = () => page.waitForFunction(() => {
    const state = window.__ronda.stats();
    return !state.framePending && !state.terrainTextures.loading;
  });
  await page.waitForLoadState('networkidle');
  await settle();
  const totals = [];
  for (let pass = 0; pass < 5; pass++) {
    for (const [index, stop] of route.entries()) {
      if (index === 0) await page.setViewportSize(landscape);
      if (index === 5) await page.setViewportSize(portrait);
      await page.evaluate(([year, view, level]) => {
        const select = document.querySelector('#detail-select');
        select.value = level;
        select.dispatchEvent(new Event('change'));
        window.__ronda.view(year, view);
        window.__ronda.resume();
      }, stop);
      await settle();
      const state = await page.evaluate(() => {
        const r = window.__ronda, gl = r.dbg.renderer.getContext();
        const { year, quality, terrainTextures } = r.stats();
        return { year, quality, peak: terrainTextures.peakBytes, budget: terrainTextures.budgetBytes,
          error: gl.getError(), lost: gl.isContextLost() };
      });
      assert.ok(Math.abs(state.year - stop[0]) < 0.1);
      assert.equal(state.quality, stop[2] === 'auto' ? 1 : Number(stop[2]));
      assert.ok(state.peak <= state.budget);
      assert.equal(state.error, 0);
      assert.equal(state.lost, false);
    }
    await page.waitForLoadState('networkidle');
    await settle();
    const end = await page.evaluate(() => {
      const r = window.__ronda, gl = r.dbg.renderer.getContext();
      const { geometries, textures } = r.stats();
      return { size: [gl.drawingBufferWidth, gl.drawingBufferHeight],
        counts: { ...window.glCounts, geometries, textures } };
    });
    assert.deepEqual(end.size, [780, 1688]);
    assert.ok(end.counts.Texture > 0 && end.counts.Buffer > 0);
    totals.push(end.counts);
  }
  // Geometry and programs can first appear on the second visit to a district.
  for (const [type, count] of Object.entries(totals[2])) {
    assert.ok(totals.at(-1)[type] <= count + 1, `${type} grew across visits: ${totals.map(r => r[type])}`);
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ browser: browser.version(), totals }, null, 2));
} finally { await browser.close(); }
