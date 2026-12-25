import { launchSceneBrowser, prepareScene } from './local-scene.mjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

// Capture the same mobile views for visual comparison, then check the real tree materials
// across quality changes. PW_BROWSER=webkit also checks the iPhone browser engine.
const [url = 'http://localhost:5317', output = '/tmp/ronda-mobile-trees'] = process.argv.slice(2);
await mkdir(output, { recursive: true });
const browser = await launchSceneBrowser({ mobile: true });
try {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 },
    deviceScaleFactor: 3, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await prepareScene(page);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${url}/?lang=en#year=2026`);
  await page.waitForFunction(() => window.__ronda, null, { timeout: 60000 });
  const samples = [];
  for (const view of ['alameda', 'avenida', 'toros', 'general']) {
    await page.evaluate(view => {
      const r = window.__ronda;
      r.view(2026, view); r.resume();
      document.body.classList.add('ui-hidden');
    }, view);
    await page.waitForLoadState('networkidle');
    await page.waitForFunction(() => !window.__ronda.stats().terrainTextures.loading);
    await page.screenshot({ path: `${output}/${view}.png` });
    samples.push(await page.evaluate(view => ({ view, ...window.__ronda.stats() }), view));
  }
  const canopy = await page.evaluate(() => {
    const r = window.__ronda, woodland = r.dbg.scene.getObjectByName('Woodland tiles');
    const crown = woodland.children[0];
    const texture = crown.material.map;
    const canvas = texture.image, ctx = canvas.getContext('2d');
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let opaque = 0;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] >= 128) opaque++;
    const crowns = woodland.children.filter((_, i) => i % 2 === 0);
    const trunks = woodland.children.filter((_, i) => i % 2 === 1);
    const composition = () => ({
      detailed: crowns.filter(m => m.geometry.index.count === 48).length,
      coarse: crowns.filter(m => m.geometry.index.count === 18).length,
      trunks: trunks.filter(m => m.visible).length,
    });
    const overview = composition();
    r.view(2026, 'alameda');
    const close = composition();
    const geometries = new Set(crowns.map(m => m.geometry));
    r.resume();
    return { overview, close, trianglesPerTree: [...geometries].map(g => g.index.count / 3).sort((a, b) => a - b),
      textureSize: [canvas.width, canvas.height], textureCoverage: opaque / (pixels.length / 4),
      sharedMaterial: woodland.children.filter((_, i) => i % 2 === 0).every(m => m.material === crown.material),
      alphaToCoverage: crown.material.alphaToCoverage,
      materialType: crown.material.type,
      samples: r.dbg.composer.readBuffer.samples };
  });
  assert.ok(canopy.samples > 0 || !canopy.alphaToCoverage, 'Leaf coverage smoothing needs a multisampled target; without it mobile trees have bright outlines');
  assert.ok(canopy.sharedMaterial, 'Trees must share their material and atlas');
  assert.deepEqual(canopy.trianglesPerTree, [6, 16], 'Trees share two levels of detail');
  assert.ok(canopy.close.detailed > 0 && canopy.close.coarse > 0, 'The park must show both levels');
  assert.ok(canopy.close.trunks > 0 && canopy.close.trunks < canopy.close.detailed, 'Only nearby trees need trunks');
  assert.notDeepEqual(canopy.close, canopy.overview, 'Camera moves must update the tree batches');
  assert.deepEqual(canopy.textureSize, [256, 256], 'The shared leaf atlas must retain its memory budget');
  // Before the 2022 layer hides individual trees, check all the decoded
  // coordinates and trunk scales against the original three-field survey.
  const survey = await page.evaluate(async () => {
    const raw = new Int16Array(await (await fetch('data/trees.bin')).arrayBuffer());
    const r = window.__ronda, tiles = r.dbg.scene.getObjectByName('Woodland tiles');
    r.view(1793, 'alameda');
    let count = 0;
    for (let i = 1; i < tiles.children.length; i += 2) {
      const trunk = tiles.children[i], m = trunk.instanceMatrix.array;
      for (let j = 0; j < trunk.count; j++) {
        const k = trunk.userData.treeIndices[j] * 3, offset = j * 16;
        if (m[offset + 12] !== raw[k] / 8 || m[offset + 14] !== -raw[k + 1] / 8 ||
          Math.abs(Math.hypot(m[offset], m[offset + 2]) - (1 + raw[k + 2] / 200)) > 1e-5) {
          throw new Error(`Decoded tree differs from source record ${k / 3}`);
        }
        count++;
      }
    }
    r.view(2026, 'alameda');
    r.resume();
    return { count, total: raw.length / 3 };
  });
  // A few trees on the steepest parts of the cliff are intentionally excluded.
  assert.ok(survey.count > survey.total * 0.99 && survey.count <= survey.total);
  // Stand still while seeking across the opening date. Neither the trunks
  // nor the additional close-up foliage may remain over the paved walks.
  const park = await page.evaluate(async () => {
    const { avenues } = await (await fetch('data/alameda.json')).json();
    const r = window.__ronda, scene = r.dbg.scene;
    const survey = scene.getObjectByName('Woodland before the Alameda');
    const trees = scene.getObjectByName('Alameda plane tree trunks');
    const close = scene.getObjectByName('Near woodland foliage');
    const years = [1805, 1806, 1805, 2026].map(year => {
      r.view(year, 'avenida');
      return [survey.visible, trees.parent.visible, !document.querySelector('[data-view="avenida"]').hidden, close.count];
    });
    let clearance = Infinity;
    for (const path of avenues) for (let i = 1; i < path.length; i++) {
      const [x, n] = path[i - 1], dx = path[i][0] - x, dn = path[i][1] - n;
      for (let j = 0; j < trees.count; j++) {
        const u = trees.instanceMatrix.array[16 * j + 12] - x, v = -trees.instanceMatrix.array[16 * j + 14] - n;
        const f = Math.min(1, Math.max(0, (dx * u + dn * v) / (dx * dx + dn * dn)));
        clearance = Math.min(clearance, Math.hypot(u - dx * f, v - dn * f));
      }
    }
    const trunkShadows = ['avenida', 'general', 'avenida'].map(view => {
      r.view(2026, view);
      return trees.castShadow;
    });
    r.resume();
    return { years, clearance, rows: avenues.length, planted: trees.count, capacity: close.instanceMatrix.count, trunkShadows };
  });
  assert.equal(park.rows, 5);
  assert.ok(park.planted > 50 && park.clearance > 2, `Tree on park path: ${park.clearance} m`);
  assert.deepEqual(park.years.map(y => y.slice(0, 3)), [
    [true, false, false], [false, true, true], [true, false, false], [false, true, true],
  ]);
  assert.ok(park.years[0][3] > park.years[1][3] && park.years[0][3] === park.years[2][3]);
  assert.equal(park.capacity, 256);
  assert.deepEqual(park.trunkShadows, [true, false, true], 'Draw fine park shadows only at close range');
  for (const level of ['0', '1', '2']) {
    await page.evaluate(() => document.body.classList.remove('ui-hidden'));
    if (await page.locator('#settings-btn').getAttribute('aria-expanded') !== 'true') {
      await page.locator('#settings-btn').click();
    }
    await page.locator('#detail-select').selectOption(level);
    const { coverage, foliage } = await page.evaluate(() => {
      const r = window.__ronda, scene = r.dbg.scene;
      r.view(2026, 'banos');
      const close = scene.getObjectByName('Near woodland foliage');
      r.resume();
      return { coverage: scene.getObjectByName('Woodland tiles').children[0].material.alphaToCoverage,
        foliage: close.visible ? close.count : 0 };
    });
    assert.ok(level === '0' ? !foliage : foliage > 0 && foliage <= park.capacity);
    assert.equal(coverage, false, 'No mobile quality level has MSAA, so all must use leaf cutouts');
  }
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await prepareScene(desktop);
  desktop.on('pageerror', e => errors.push(e.message));
  desktop.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await desktop.goto(`${url}/#year=2026`);
  await desktop.waitForFunction(() => window.__ronda, null, { timeout: 60000 });
  await desktop.locator('#settings-btn').click();
  for (const level of ['0', '1', '2', '0']) {
    await desktop.locator('#detail-select').selectOption(level);
    await desktop.waitForTimeout(100);
    const state = await desktop.evaluate(() => {
      const r = window.__ronda;
      return { samples: r.dbg.composer.readBuffer.samples,
        coverage: r.dbg.scene.getObjectByName('Woodland tiles').children[0].material.alphaToCoverage };
    });
    assert.equal(state.coverage, state.samples > 0, 'Desktop quality changes must match leaf smoothing to the render target');
  }
  assert.deepEqual(errors, []);
  await writeFile(`${output}/report.json`, JSON.stringify({ samples, canopy, park, errors }, null, 2));
  console.log(JSON.stringify({ samples: samples.map(({ view, calls, triangles, textures }) => ({ view, calls, triangles, textures })), canopy, park, errors }, null, 2));
} finally { await browser.close(); }
