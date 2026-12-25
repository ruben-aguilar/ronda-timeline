// The first frame does not wait for the city worker or the detail photos.
// Keep the scene live while each new camera selects and decodes its images.
import { createRequire } from 'node:module';
import { launchSceneBrowser, prepareScene } from './local-scene.mjs';

export async function settleView(page) {
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() => {
    const s = window.__ronda.stats();
    return !s.framePending && !s.terrainTextures.loading;
  });
}

export async function captureScene(year, capture) {
  const deviceScaleFactor = Number(process.env.DPR ?? 1);
  if (!Number.isFinite(year) || !Number.isFinite(deviceScaleFactor) || deviceScaleFactor <= 0) {
    throw new Error('Supply a year and a positive DPR');
  }
  const browser = process.env.PW
    ? await createRequire(import.meta.url)(process.env.PW).chromium.launch({ channel: 'chrome' })
    : await launchSceneBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor, reducedMotion: 'reduce' });
    await prepareScene(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });
    const url = new URL(process.env.SCENE_URL ?? 'http://localhost:5317');
    url.hash = 'year=' + year;
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(modern => {
      const scene = window.__ronda;
      return scene?.stats().cityReady && scene.stats().renderedFrames &&
        (!modern || scene.dbg.scene.getObjectByName('Present-day mapped detail')?.visible);
    }, year >= 2022, { timeout: 60000 });
    await page.evaluate(() => document.fonts.ready);
    await settleView(page);
    await capture(page);
    if (errors.length) throw new Error(errors.join('\n'));
  } finally {
    await browser.close();
  }
}
