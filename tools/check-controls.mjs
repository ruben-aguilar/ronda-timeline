// Exercise the real render loop. Chrome supports two simultaneous touch points
// via CDP. WebKit covers the same pointer handlers with a mouse and touch taps.
import assert from 'node:assert/strict';
import { launchSceneBrowser, prepareScene } from './local-scene.mjs';

const url = process.argv[2] ?? 'http://localhost:5317';
const safari = process.env.PW_BROWSER === 'webkit';
const browser = await launchSceneBrowser({ mobile: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await prepareScene(page);
  const errors = [], requests = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => requests.push(new URL(r.url()).pathname));
  const idle = async () => {
    await page.waitForLoadState('networkidle');
    await page.waitForFunction(() => {
      const stats = window.__ronda?.stats();
      return stats?.renderedFrames && !stats.framePending && !stats.terrainTextures.loading;
    }, null, { timeout: 15000 });
  };
  const camera = () => page.evaluate(() => {
    const cam = window.__ronda.dbg.composer.passes[0].camera;
    return { position: cam.position.toArray(), q: cam.quaternion.toArray(), fov: cam.fov, ...window.__ronda.stats() };
  });
  const view = async (year, id) => {
    await page.evaluate(([year, id]) => { window.__ronda.view(year, id); window.__ronda.resume(); }, [year, id]);
    await idle();
  };
  await page.goto(url);
  await idle();
  const first = await camera();
  assert.equal(first.year, -25000);
  assert.equal(await page.locator('[data-mode="orbit"]').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(requests.filter(p => /\/(?:pbr|near)\/|ortho_|\/(?:historic|sierra)\.webp$|puente-nuevo.*\.(?:jpg|webp)$|modern\.json/.test(p)),
    [], 'Prehistory must not load building or current imagery');
  await page.waitForTimeout(300);
  assert.equal((await camera()).renderedFrames, first.renderedFrames, 'Idle rendering must stop');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(year => window.__ronda.stats().year > year, first.year);
  const scrub = () => page.evaluate(() => {
    const plants = window.__ronda.dbg.scene.getObjectByName('Early plateau scrub');
    return plants.visible ? plants.count : 0;
  });
  const full = await scrub();
  assert.ok(full > 0);
  assert.equal((await camera()).shadowFrames, first.shadowFrames, 'Unchanged early cover must reuse the shadow map');
  await view(-3000, 'general');
  assert.ok(Math.abs(await scrub() - full / 2) <= 0.5, 'The scrub must thin before settlement');
  assert.ok(requests.some(p => p.endsWith('/detail/historic.webp')));
  assert.ok(requests.some(p => p.endsWith('/mobile/sierra.webp')));
  await view(-800, 'general');
  assert.equal(await scrub(), 0, 'Clear the plateau for the first modelled buildings');
  await view(-25000, 'general');
  assert.equal(await scrub(), full, 'Rewinding must restore the same cover');
  assert.deepEqual((await camera()).terrainTextures.resident, []);

  await view(2026, 'puente');
  assert.equal(await page.locator('#splash.show').count(), 0, 'Manual dates should leave the mobile view clear');
  // Project the two ends of the subject with the live camera. Landscape
  // phones have a gap between the mode buttons and the view menu.
  const checkBridge = async () => {
    const layout = await page.evaluate(() => {
      const c = window.__ronda.dbg.composer.passes[0].camera;
      const panels = [...document.querySelectorAll('#era-card, #clock, #timeline, .cam-modes, .cam-views, .ui-toggle')]
        .map(el => el.getBoundingClientRect());
      const point = (x, y, z) => {
        const p = c.position.clone().set(x, y, z).project(c);
        const left = innerWidth * (1 + p.x) / 2, top = innerHeight * (1 - p.y) / 2;
        return { left, top, clear: Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && panels.every(r =>
          left < r.left - 4 || left > r.right + 4 || top < r.top - 4 || top > r.bottom + 4) };
      };
      return { width: innerWidth, height: innerHeight, deck: point(5.8, 120, 25.9), pool: point(-16, 9, 43) };
    });
    assert.ok(layout.deck.clear && layout.pool.clear, 'Controls cover the bridge or waterfall '+JSON.stringify(layout));
    assert.ok(layout.pool.top - layout.deck.top > layout.height * 0.39, 'Bridge too small in the close view');
  };
  await checkBridge();
  // iOS can link and run the shadow shader without reporting a GL error
  // while leaving the entire span in shade. Check the light in the image.
  const light = await page.evaluate(() => {
    const { renderer, sun, scene, composer } = window.__ronda.dbg;
    const gl = renderer.getContext(), camera = composer.passes[0].camera;
    const width = Math.floor(gl.drawingBufferWidth * 0.8);
    const height = Math.floor(gl.drawingBufferHeight * 0.5);
    const pixels = new Uint8Array(width * height * 4);
    const measure = () => {
      renderer.render(scene, camera);
      gl.readPixels(Math.floor(gl.drawingBufferWidth * 0.1), Math.floor(gl.drawingBufferHeight * 0.3),
        width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let total = 0;
      for (let i = 0; i < pixels.length; i += 4) total += pixels[i] + pixels[i + 1] + pixels[i + 2];
      return total / (width * height * 3);
    };
    const intensity = sun.intensity, shadow = sun.shadow.intensity;
    try {
      const normal = measure();
      sun.shadow.intensity = 0;
      const direct = measure();
      sun.intensity = 0;
      return { normal, direct, ambient: measure() };
    } finally {
      sun.intensity = intensity;
      sun.shadow.intensity = shadow;
      renderer.render(scene, camera);
    }
  });
  assert.ok(light.normal > light.ambient + 20, 'The bridge needs direct sunlight ' + JSON.stringify(light));
  assert.ok(light.direct > light.normal + 0.4, 'The gorge needs visible shadows ' + JSON.stringify(light));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await view(1793, 'general');
  await page.locator('#era-toggle').tap();
  await page.locator('[data-place="puente"]').tap();
  await idle();
  assert.equal(await page.locator('#era-toggle').getAttribute('aria-expanded'), 'false');
  await checkBridge();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await view(2026, 'puente');
  const framed = await camera();
  await page.locator('.ui-toggle').tap();
  await idle();
  assert.ok((await camera()).fov < framed.fov, 'Use the whole screen when the controls are hidden');
  await page.locator('.ui-toggle').tap();
  await idle();
  await checkBridge();
  for (const [width, height] of [[844, 390], [320, 568], [568, 320], [390, 844]]) {
    await page.setViewportSize({ width, height });
    // The viewport changes before the browser delivers its resize event.
    await page.waitForFunction(([w, h]) => {
      const { view } = window.__ronda.dbg.composer.passes[0].camera;
      return view.width === w && view.height === h;
    }, [width, height]);
    await idle();
    await checkBridge();
  }
  await page.locator('[data-mode="fly"]').tap();
  await page.waitForSelector('#move-pad', { state: 'visible' });
  const pad = await page.locator('#move-pad').boundingBox();
  const start = await camera();
  const move = { id: 1, x: pad.x + pad.width / 2, y: pad.y + pad.height / 2 };
  const look = { id: 2, x: 246, y: 340 };
  if (safari) {
    await page.mouse.move(move.x, move.y);
    await page.mouse.down();
    await page.mouse.move(move.x, move.y - 29, { steps: 5 });
    await page.waitForTimeout(280);
    await page.mouse.up();
    await page.mouse.move(look.x, look.y);
    await page.mouse.down();
    await page.mouse.move(look.x + 44, look.y - 20, { steps: 5 });
    await page.mouse.up();
  } else {
    const session = await page.context().newCDPSession(page);
    const touch = (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', move);
    move.y -= 29;
    await touch('touchMove', move);
    await touch('touchStart', move, look);
    look.x += 44;
    look.y -= 20;
    await touch('touchMove', move, look);
    await page.waitForTimeout(280);
    await touch('touchCancel');
  }
  await idle();
  const end = await camera();
  const travel = Math.hypot(...start.position.map((p, i) => p - end.position[i]));
  assert.ok(travel > 2, `The pad moved the camera by only ${travel} m`);
  assert.ok(Math.hypot(...start.q.map((p, i) => p - end.q[i])) > 0.03, 'Drag must change the view direction');
  assert.equal(await page.locator('#move-pad span').evaluate(e => e.style.transform), '', 'Stick must re-centre');
  await page.waitForTimeout(250);
  assert.deepEqual((await camera()).position, end.position, 'Release and cancel must stop translation');

  await page.locator('[data-mode="fly"]').focus();
  await page.keyboard.down('w');
  await page.waitForFunction(n => window.__ronda.stats().renderedFrames > n + 2, end.renderedFrames);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await idle();
  const stopped = await camera();
  await page.keyboard.up('w');
  assert.notDeepEqual(stopped.position, end.position, 'Keydown must wake the camera');
  assert.equal((await camera()).renderedFrames, stopped.renderedFrames, 'Blur must clear the movement keys');

  // Same plan coordinates, different heights and dates. Crossing the river
  // under an arch must never put a walker up on the roadway.
  const walk = async (year, height) => {
    await page.evaluate(([year, height]) => {
      window.__ronda.shot(year, [5.8, height, 25.9], [24, height - 3, 55]);
      window.__ronda.resume();
      document.querySelector('[data-mode="walk"]').click();
    }, [year, height]);
    await idle();
    return (await camera()).position[1];
  };
  const onDeck = await walk(2026, 140), under = await walk(2026, 68), early = await walk(1700, 140);
  assert.ok(Math.abs(onDeck - 120.84) < 0.02, `Walk height on deck ${onDeck}`);
  assert.ok(under < onDeck - 40 && early < onDeck - 40, 'Walker is on an absent or overhead deck');
  await view(2026, 'paseo');
  const lookout = await camera();
  assert.ok(lookout.position[1] > 110, 'The walk must begin above the gorge');
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.down('w');
  await page.waitForTimeout(1700);
  await page.keyboard.up('w');
  await idle();
  const edge = await camera();
  assert.ok(edge.position[1] >= lookout.position[1] - 1.1, 'Walker fell off the lookout');
  assert.ok(edge.position[0] < lookout.position[0] - 0.5, 'The balcony must be walkable');

  // A preset transition must finish even when its last steps move less
  // than the idle threshold. Compare it with the same immediate placement.
  await page.setViewportSize({ width: 844, height: 390 });
  const chooseView = async id => {
    await page.locator('.cam-views-title').tap();
    await page.locator(`[data-view="${id}"]`).tap();
  };
  await chooseView('puente-rio');
  await page.waitForFunction(() => window.__ronda.dbg.composer.passes[0].camera.fov > 59.9);
  await idle();
  const river = await camera();
  assert.equal(river.fov, 60);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await chooseView('puente');
  await idle();
  await checkBridge();
  await chooseView('toros');
  assert.equal((await camera()).fov, 50, 'Reduced motion must skip the view transition');
  await chooseView('puente-rio');
  await idle();
  const stillRiver = await camera();
  assert.ok(Math.hypot(...river.position.map((p, i) => p - stillRiver.position[i])) < 0.001);
  await page.evaluate(() => {
    window.__ronda.shot(2026, [-40, 123, -157], [-60, 125, -155]);
    window.__ronda.resume();
  });
  await idle();
  assert.equal((await camera()).fov, 50, 'Explicit shots must not inherit a preset lens');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => window.__ronda.dbg.composer.passes[0].camera.fov > 60);
  await idle();
  const rotated = await camera();
  assert.ok(Math.abs(rotated.position[0] + 40) < 0.001, 'Rotation must preserve a custom camera position');

  const gpu = await page.evaluate(() => {
    const d = window.__ronda.dbg, gl = d.renderer.getContext();
    let hardwareComparisons = 0;
    const counts = d.renderer.info.programs.map(({ program }) => {
      let n = 0;
      for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
        const field = gl.getActiveUniform(program, i);
        if (field.type === gl.SAMPLER_2D_SHADOW) hardwareComparisons++;
        if ([gl.SAMPLER_2D, gl.SAMPLER_CUBE, gl.SAMPLER_2D_SHADOW, gl.SAMPLER_2D_ARRAY].includes(field.type)) n += field.size;
      }
      return n;
    });
    return { maxSamplers: Math.max(...counts), hardwareComparisons, error: gl.getError() };
  });
  assert.equal(gpu.error, 0);
  assert.equal(gpu.hardwareComparisons, 0, 'Mobile lighting must work without hardware shadow comparison');
  assert.ok(gpu.maxSamplers > 0 && gpu.maxSamplers <= 16, 'Exceeds WebGL 2 fragment sampler minimum');
  assert.deepEqual(errors, []);
  console.log({ browser: browser.version(), travel, onDeck, under, early, lookout: lookout.position, edge: edge.position, light, gpu });
} finally { await browser.close(); }
