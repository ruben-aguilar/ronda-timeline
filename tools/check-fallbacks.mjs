// Run against the production build. Simulate embedded browsers and corrupt
// optional downloads without a second server or any external requests.
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { launchSceneBrowser, prepareScene } from './local-scene.mjs';

const url = process.argv[2] ?? 'http://localhost:5317';
const browser = await launchSceneBrowser({ mobile: true });
try {
  // A denied graphics context or a broken data download must leave a usable
  // recovery control, in the selected language, even on a narrow viewport.
  for (const webgl of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
    await prepareScene(page);
    if (!webgl) {
      await page.addInitScript(() => {
        const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
          return kind === 'webgl2' ? null : get.call(this, kind, ...options);
        };
      });
    } else {
      await page.route('**/data/dem.json', route => route.fulfill({ body: 'broken' }), { times: 1 });
    }
    await page.goto(url + (webgl ? '/?lang=es' : '/?lang=en'));
    const retry = page.locator('#graphics-retry');
    await retry.waitFor({ state: 'visible' });
    assert.match(await page.locator('#graphics-status p').textContent(), webgl ? /Comprueba la conexión/ : /WebGL 2/);
    assert.equal(await retry.textContent(), webgl ? 'Recargar' : 'Reload');
    assert.equal(await retry.evaluate(b => b === document.activeElement), true);
    if (webgl) {
      await retry.tap();
      await page.waitForFunction(() => window.__ronda?.stats().renderedFrames);
    }
    await page.close();
  }
  console.log(browser.version(), 'Localized graphics and startup recovery passed');

  // Hold the building survey until the user has explored a different year.
  // The terrain is interactive throughout. The city must use the new date.
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await prepareScene(page);
    let resume;
    const held = new Promise(resolve => { resume = resolve; });
    await page.route('**/data/buildings.json', async route => { await held; await route.continue(); });
    await page.goto(url + '/?lang=en', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ronda?.stats().renderedFrames);
    assert.equal(await page.locator('#count').textContent(), '0 buildings');
    await page.evaluate(() => { window.__ronda.view(2026, 'puente'); window.__ronda.resume(); });
    assert.equal(await page.locator('#count').textContent(), 'Loading buildings…');
    await page.waitForFunction(() => window.__ronda.dbg.scene.getObjectByName('Present-day mapped detail')?.visible);
    await page.locator('#language-select').selectOption('es');
    resume();
    await page.waitForFunction(() => window.__ronda.dbg.scene.getObjectByName('City blocks')?.children.some(b => b.visible));
    assert.equal(await page.locator('#count').textContent(), '16.039 edificios');
    assert.equal(await page.evaluate(() => window.__ronda.dbg.scene.getObjectByName('Schematic medieval enclosure').visible), false);
    assert.ok(await page.locator('.tl-line').getAttribute('d'));
    await page.close();
    console.log(browser.version(), 'Date and language changes during city loading passed');
  }
  for (const mobile of [true, false]) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce',
    });
    await prepareScene(page);
    const errors = [], requests = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('request', req => requests.push(new URL(req.url()).pathname));
    if (mobile) {
      await page.addInitScript(() => {
        for (const key of ['Worker', 'createImageBitmap', 'DecompressionStream']) {
          Object.defineProperty(window, key, { value: undefined });
        }
      });
      // The first record is valid but the second is outside the grid. No
      // part of this patch may be visible, even on a coarser level of detail.
      await page.route('**/data/gorge.bin', route => route.fulfill({
        body: Buffer.from(new Uint16Array([200, 200, 5000, 500, 200, 6150]).buffer),
      }));
      for (const path of ['sky/clouds-4096.webp', 'mobile/sierra.webp', 'near/toros.webp',
        'mobile/ortho_tajo.webp', 'mobile/pbr/masonry_diff.webp']) {
        await page.route('**/textures/' + path, route => route.fulfill({ contentType: 'image/webp', body: 'invalid' }));
      }
    } else {
      await page.addInitScript(() => {
        const gl = WebGL2RenderingContext.prototype, original = gl.getExtension;
        gl.getExtension = function (name) {
          return name === 'EXT_color_buffer_float' ? null : original.call(this, name);
        };
      });
      // An intact gzip stream with the wrong number of records must also
      // fall back, even if the record size divides the decoded length.
      await page.route('**/data/*-gzip.bin', route => route.fulfill({
        body: route.request().url().endsWith('gorge-gzip.bin') ? 'invalid gzip' : gzipSync(Buffer.alloc(6)),
      }));
    }
    await page.goto(url + '/#year=' + (mobile ? 2026 : -25000), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ronda?.stats().renderedFrames, null, { timeout: 60000 });
    for (const year of mobile ? [2026, -25000, 2026] : [-25000, 2026]) {
      await page.evaluate(year => {
        window.__ronda.view(year, 'toros');
        window.__ronda.resume();
      }, year);
      await page.waitForLoadState('networkidle');
      await page.waitForFunction(() => {
        const stats = window.__ronda.stats();
        return !stats.framePending && !stats.terrainTextures.loading;
      });
      const result = await page.evaluate(() => {
        const r = window.__ronda, scene = r.dbg.scene, gl = r.dbg.renderer.getContext();
        const grid = scene.getObjectByName('Terrain tiles').children[4 * 8 + 4];
        const y = grid.position.y + grid.children[0].geometry.attributes.position.getY(0) + 600;
        const blocks = scene.getObjectByName('City blocks').children;
        const sky = scene.getObjectByName('Photographic sky');
        const hills = scene.getObjectByName('Sierra de Ronda (MDT25)');
        return { year: r.stats().year, tiles: r.stats().terrainTextures.resident.map(i => i.name),
          drawn: r.stats().triangles, ao: r.stats().ao, targetWidth: r.dbg.composer.readBuffer.width,
          error: gl.getError(), y, buildings: blocks.filter(o => o.visible).length,
          sky: sky.material.uniforms.uReady.value, hills: hills?.material.uniforms.uPhoto.value.name };
      });
      assert.equal(result.year, year);
      assert.equal(result.ao, false);
      assert.equal(result.targetWidth, 1);
      assert.equal(result.error, 0);
      assert.ok(result.drawn > 0);
      assert.equal(result.buildings > 0, year === 2026);
      if (mobile) {
        assert.equal(result.sky, 0);
        assert.equal(result.hills, 'textures/sierra-preview.webp');
        const original = await page.evaluate(async () => {
          const bytes = await (await fetch('data/dem.bin')).arrayBuffer();
          return new Uint16Array(bytes)[400 * 800 + 400] / 10;
        });
        assert.ok(Math.abs(result.y - original) < 0.001, 'Corrupt relief changed the underlying survey');
        if (year === 2026) {
          assert.ok(result.tiles.includes('ortho_2024_center.webp'));
          assert.ok(!result.tiles.includes('near/toros.webp'));
        }
      }
    }
    for (const name of ['dem', 'trees', 'gorge']) {
      assert.ok(requests.includes(`/data/${name}.bin`), `Expected raw ${name} fallback`);
      assert.equal(requests.includes(`/data/${name}-gzip.bin`), !mobile);
    }
    if (mobile) {
      assert.ok(requests.includes('/textures/near/toros.webp'));
      assert.ok(!requests.some(p => p.includes('buildings.worker')));
    }
    assert.deepEqual(errors, []);
    console.log(browser.version(), mobile ? 'Missing APIs and damaged optional assets passed' : 'No float targets and damaged gzip passed');
    await page.close();
  }

  for (const limit of ['texture', 'memory']) {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 2 });
    await prepareScene(page);
    const requests = [], errors = [];
    page.on('request', request => requests.push(new URL(request.url()).pathname));
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.addInitScript(limit => {
      Object.defineProperty(navigator, 'deviceMemory', { value: limit === 'memory' ? 2 : 8 });
      if (limit === 'texture') {
        const gl = WebGL2RenderingContext.prototype, original = gl.getParameter;
        gl.getParameter = function (name) {
          if (name === this.MAX_TEXTURE_SIZE || name === this.MAX_RENDERBUFFER_SIZE) return 2048;
          return original.call(this, name);
        };
      }
    }, limit);
    await page.goto(url + '/#year=2026', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ronda?.stats().renderedFrames);
    for (const [view, name] of [['puente', 'tajo'], ['estacion', 'estacion'], ['toros', 'toros']]) {
      await page.evaluate(id => { window.__ronda.view(2026, id); window.__ronda.resume(); }, view);
      await page.waitForFunction(name => {
        const stats = window.__ronda.stats();
        return !stats.framePending && !stats.terrainTextures.loading &&
          stats.terrainTextures.resident.some(t => t.name === 'near/' + name + '.webp');
      }, name);
      const state = await page.evaluate(() => {
        const r = window.__ronda, gl = r.dbg.renderer.getContext();
        return { ...r.stats(), pixels: gl.drawingBufferWidth * gl.drawingBufferHeight,
          shadow: r.dbg.sun.shadow.mapSize.x, error: gl.getError() };
      });
      assert.equal(state.error, 0);
      assert.equal(state.ao, false);
      assert.equal(state.quality, 1);
      assert.equal(state.shadow, 1024);
      assert.ok(state.pixels <= 1_000_000);
      assert.equal(state.terrainTextures.resident.length, 1);
      assert.ok(state.terrainTextures.peakBytes <= 2048 ** 2 * 4 * 4 / 3);
    }
    assert.ok(requests.includes('/textures/sky/clouds-2048.webp'));
    assert.ok(requests.includes('/textures/mobile/puente-nuevo.webp'));
    assert.ok(!requests.some(p => p.startsWith('/textures/pbr/')));
    assert.deepEqual(errors, []);
    await page.close();
    console.log(browser.version(), 'Single detail image and direct rendering passed for low', limit, 'limit');
  }
} finally { await browser.close(); }
