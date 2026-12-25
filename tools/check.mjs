import { launchSceneBrowser, prepareScene } from './local-scene.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const output = process.argv[3] ?? '/tmp/ronda-check';
await mkdir(output, { recursive: true });
const url = process.argv[2] ?? 'http://localhost:5317';
const browser = await launchSceneBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await prepareScene(page);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', r => { if (r.status() >= 400 && new URL(r.url()).origin === new URL(url).origin) errors.push(`${r.status()} ${r.url()}`); });
  await page.goto(`${url}/#year=2026`);
  await page.waitForFunction(() => window.__ronda?.stats(), null, { timeout: 60000 });
  const scenes = await page.evaluate(() => {
    const r = window.__ronda;
    return [-25000, -206, 1200, 1793, 1900, 1956, 1980, 2004, 2026].map(year => {
      r.view(year, 'general');
      const buildings = r.dbg.scene.getObjectByName('City blocks').children;
      const result = { year, count: document.getElementById('count').textContent,
        indices: buildings.reduce((sum, m) => sum + m.geometry.drawRange.count, 0), ...r.stats() };
      return result;
    });
  });
  assert.equal(scenes[0].indices, 0, 'Prehistory must not submit future buildings');
  for (let i = 1; i < scenes.length; i++) assert.ok(scenes[i].indices >= scenes[i-1].indices, 'Building visibility must be monotonic');
  assert.ok(scenes.at(-1).indices > 0);
  assert.equal(scenes.at(-1).count.replace(/\D/g, ''), '16039', 'Exclude the church gallery and hotel from generic buildings');
  // Both desktop resolutions of the centre share the same shader binding.
  // Cross the zoom boundary in both directions and inspect the actual image.
  const centreImages = [];
  for (const view of ['general', 'puente', 'general']) {
    await page.evaluate(id => { window.__ronda.view(2026, id); window.__ronda.resume(); }, view);
    await page.waitForLoadState('networkidle');
    await page.waitForFunction(() => {
      const s = window.__ronda.stats();
      return !s.framePending && !s.terrainTextures.loading;
    });
    const { width, selected, reserved, peak, limit } = await page.evaluate(() => {
      const r = window.__ronda, stats = r.stats().terrainTextures;
      const terrain = r.dbg.scene.getObjectByName('Terrain tiles').children[0].children[0].material;
      return {
        width: r.dbg.renderer.properties.get(terrain).uniforms.tModernCenter.value.image.width,
        selected: stats.resident.filter(t => t.name.endsWith('ortho_2024_center.webp')).map(t => t.width),
        reserved: stats.reservedBytes, peak: stats.peakBytes, limit: stats.budgetBytes,
      };
    });
    assert.deepEqual(selected, [width], 'Only the active centre resolution may be resident');
    assert.ok(reserved <= limit && peak <= limit);
    centreImages.push(width);
  }
  assert.deepEqual(centreImages, [2048, 4096, 2048]);
  await page.evaluate(() => { window.__ronda.view(2026, 'tajo'); window.__ronda.resume(); });
  await page.waitForTimeout(1000);
  const views = await page.evaluate(() => {
    const results = [];
    for (const { dataset: { view: id } } of document.querySelectorAll('#cambar [data-view]')) {
      window.__ronda.view(2026, id);
      results.push({ id, triangles: window.__ronda.stats().triangles });
    }
    window.__ronda.view(2026, 'tajo');
    window.__ronda.resume();
    return results;
  });
  assert.ok(views.length >= 22 && views.every(v => v.triangles > 0), 'Every saved view must render');
  await page.waitForTimeout(1000);
  await page.waitForFunction(() => !window.__ronda.stats().terrainTextures.loading);
  await page.waitForLoadState('networkidle');
  const idleStart = await page.evaluate(() => window.__ronda.stats().renderedFrames);
  await page.waitForTimeout(700);
  assert.equal(await page.evaluate(() => window.__ronda.stats().renderedFrames), idleStart, 'An idle orbit must stop rendering');
  assert.equal(await page.evaluate(() => window.__ronda.stats().framePending), false, 'An idle orbit must release its animation callback');
  await page.locator('#settings-btn').click();
  await page.getByLabel('Luz', { exact: true }).selectOption('late');
  await page.waitForTimeout(200);
  assert.ok(await page.evaluate(start => window.__ronda.stats().renderedFrames > start, idleStart), 'Changing light must invalidate the frame');
  await page.getByLabel('Detalle', { exact: true }).selectOption('0');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.__ronda.stats().ao), false);
  await page.getByLabel('Detalle', { exact: true }).selectOption('2');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.__ronda.stats().ao), true);
  await page.locator('#labels-toggle').click();
  assert.equal(await page.locator('.labels').evaluate(el => el.classList.contains('hide-names')), true);
  await page.locator('#labels-toggle').click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Reproducir', exact: true }).click();
  await page.waitForTimeout(250);
  await page.getByRole('button', { name: 'Pausa', exact: true }).click();
  assert.ok(await page.evaluate(() => location.hash !== '#year=2026'), 'Playback at the end must restart');
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => Number(location.hash.split('=')[1]) === Math.round(window.__ronda.stats().year)), true, 'Paused URL must match the displayed scene');
  await page.evaluate(() => { window.__ronda.view(2026, 'tajo'); window.__ronda.resume(); });
  await page.locator('.g-thumb').first().click();
  assert.equal(await page.locator('#lightbox').getAttribute('aria-hidden'), 'false');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#lightbox').getAttribute('aria-hidden'), 'true');
  await page.screenshot({ path: `${output}/desktop.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await page.locator('#settings-btn').click();
  const layout = await page.evaluate(() => {
    const box = s => { const r = document.querySelector(s).getBoundingClientRect(); return { x:r.x,y:r.y,right:r.right,bottom:r.bottom }; };
    return { settings:box('.scene-settings'), timeline:box('#timeline'), card:box('#era-card'), clock:box('#clock') };
  });
  assert.ok(layout.settings.x >= 0 && layout.settings.right <= 390, 'Mobile settings must fit');
  assert.ok(layout.settings.bottom <= layout.timeline.y, 'Settings must not overlap the timeline');
  assert.ok(layout.card.right <= layout.clock.x || layout.card.y >= layout.clock.bottom, 'Mobile title and year must not overlap');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Vistas', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Vistas', exact: true }).getAttribute('aria-expanded'), 'true');
  await page.getByRole('button', { name: 'Plaza de toros', exact: true }).click();
  await page.waitForTimeout(2400);
  assert.equal(await page.getByRole('button', { name: 'Vistas', exact: true }).getAttribute('aria-expanded'), 'false');
  await page.locator('#settings-btn').click();
  await page.evaluate(() => { window.__ronda.view(2026, 'tajo'); });
  await page.screenshot({ path: `${output}/mobile.png` });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ browser: browser.version(), scenes, views, centreImages, idleFrames: 0, layout, errors }, null, 2));
} finally { await browser.close(); }
