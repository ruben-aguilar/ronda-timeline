// Observe the application's own Web Audio graph without adding sources.
import assert from 'node:assert/strict';
import { launchSceneBrowser, prepareScene } from './local-scene.mjs';

const url = process.argv[2] ?? 'http://localhost:5317';
const browser = await launchSceneBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' });
  await prepareScene(page, { music: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    const probe = window.audioProbe = { contexts: [], starts: [], samples: [], outputs: 0 };
    const Original = window.AudioContext;
    window.AudioContext = class extends Original {
      constructor(...args) {
        if (probe.deny) throw new DOMException('Audio device unavailable', 'NotAllowedError');
        super(...args);
        probe.contexts.push(this);
      }
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      probe.starts.push({ at: args[0], now: this.context.currentTime });
      return start.apply(this, args);
    };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (...args) {
      if (this instanceof AudioBufferSourceNode && args[0] instanceof GainNode) {
        const data = this.buffer.getChannelData(0);
        const rms = (first, last) => {
          let energy = 0;
          for (let i = first; i < last; i++) energy += data[i] ** 2;
          return Math.sqrt(energy / (last - first));
        };
        const attack = rms(0, Math.round(this.buffer.sampleRate * .35));
        const tail = rms(data.length - Math.round(this.buffer.sampleRate * .1), data.length);
        probe.samples.push({ attack, tail, level: attack * args[0].gain.value });
      }
      if (args[0] === this.context.destination && this instanceof GainNode) {
        probe.outputs++;
        probe.master = this;
        probe.analyser = this.context.createAnalyser();
        probe.analyser.fftSize = 4096;
        connect.call(this, probe.analyser);
      }
      return connect.apply(this, args);
    };
  });
  const quick = page.locator('#timeline-music'), toggle = page.locator('#music-toggle');
  const volume = page.locator('#music-volume');
  const wait = fn => page.waitForFunction(fn, null, { timeout: 8000 });
  const state = value => page.waitForFunction(value => window.audioProbe.contexts[0]?.state === value,
    value, { timeout: 8000 });
  const peak = () => page.evaluate(async () => {
    const { analyser } = window.audioProbe;
    let peak = 0;
    const a = new Float32Array(analyser.fftSize);
    for (let i = 0; i < 24; i++) {
      await new Promise(r => setTimeout(r, 60));
      analyser.getFloatTimeDomainData(a);
      for (const v of a) peak = Math.max(peak, Math.abs(v));
    }
    return peak;
  });
  const ready = () => page.waitForFunction(() => window.__ronda?.stats().renderedFrames, null, { timeout: 60000 });
  const checkToggle = async on => {
    for (const button of [quick, toggle]) assert.equal(await button.getAttribute('aria-pressed'), String(on));
  };
  await page.goto(url + '/#year=1793');
  await ready();
  await checkToggle(true);
  assert.equal(await volume.inputValue(), '35');
  assert.equal(await page.evaluate(() => window.audioProbe.contexts.length), 0, 'No audio device on entry');
  await quick.tap();
  await checkToggle(false);
  await page.locator('.tl-play').tap();
  assert.equal(await page.evaluate(() => window.audioProbe.contexts.length), 0, 'First tap on mute must stay silent');
  await quick.tap();
  await state('running');
  await checkToggle(true);
  const firstPeak = await peak();
  assert.ok(firstPeak > .001 && firstPeak < 1, 'No signal or clipping at default volume: ' + firstPeak);
  assert.equal(await page.locator('.tl-play').getAttribute('aria-label'), 'Pausa', 'Music must not pause the tour');
  await page.locator('#settings-btn').tap();
  await volume.fill('0');
  await state('suspended');
  await checkToggle(false);
  assert.equal(await page.evaluate(() => window.audioProbe.master.gain.value), 0);
  await volume.fill('100');
  await state('running');
  await checkToggle(true);
  const fullPeak = await peak();
  assert.ok(fullPeak > firstPeak && fullPeak < 1, 'Volume must increase without clipping: ' + fullPeak);
  await volume.fill('55');
  await wait(() => Math.abs(window.audioProbe.master.gain.value - .55) < .001);
  assert.equal(await page.locator('#music-level').textContent(), '55%');
  // Several changes within one task must leave the last era playing.
  await page.evaluate(() => {
    const r = window.__ronda;
    for (const year of [1040, 1937, -800, 1793, 1040]) r.view(year, 'general');
    r.resume();
  });
  const eraPeak = await peak();
  assert.ok(eraPeak > .001 && eraPeak < 1);
  assert.equal(await page.evaluate(() => window.audioProbe.outputs), 1);
  const levels = await page.evaluate(() => window.audioProbe.samples);
  assert.ok(levels.length >= 4 && levels.every(s => s.attack > .01 && s.tail < s.attack));
  // The opening accent and subsequent quieter plucks should keep their
  // relative strengths despite differences in the raw sample envelopes.
  assert.ok(levels[0].level > .08 && levels[0].level < .09);
  assert.ok(levels[1].level > .05 && levels[1].level < .06);
  // A paused main thread must not cause a queue of late starts.
  await page.evaluate(() => {
    window.audioProbe.starts.length = 0;
    const until = performance.now() + 1350;
    while (performance.now() < until) { /* emulate a blocked main thread */ }
  });
  await wait(() => window.audioProbe.starts.length);
  const overdue = await page.evaluate(() => window.audioProbe.starts.filter(v => v.now - v.at > .05));
  assert.deepEqual(overdue, []);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await state('suspended');
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  await state('running');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await state('suspended');
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await state('running');
  await toggle.tap();
  await state('suspended');
  await page.locator('#language-select').selectOption('en');
  assert.equal(await toggle.textContent(), 'Music');
  assert.equal(await quick.getAttribute('title'), 'Turn music on');
  assert.equal(await quick.getAttribute('aria-label'), 'Music');
  await page.reload();
  await ready();
  await checkToggle(false);
  await page.locator('#settings-btn').tap();
  assert.equal(await volume.inputValue(), '0');
  assert.equal(await page.evaluate(() => window.audioProbe.contexts.length), 0);
  await page.evaluate(() => { window.audioProbe.deny = true; });
  await toggle.tap();
  await checkToggle(false);
  assert.match(await page.locator('#music-status').innerText(), /could not start/);
  await page.evaluate(() => { window.audioProbe.deny = false; });
  await toggle.tap();
  await state('running');
  assert.equal(await page.locator('#music-status').textContent(), '');
  assert.equal(await volume.inputValue(), '55', 'Restore the previous audible level');
  assert.equal(await page.evaluate(() => window.audioProbe.contexts.length), 1);
  assert.equal(await quick.getAttribute('title'), 'Mute music');
  const box = await page.locator('#scene-settings').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y + box.height < 844);
  const slider = await volume.boundingBox();
  assert.ok(slider.width >= 80 && slider.height >= 44, 'Touch slider must be reachable');
  if (process.argv[3]) await page.screenshot({ path: process.argv[3] + '/music.png' });
  await page.reload();
  await ready();
  await checkToggle(true);
  assert.equal(await page.evaluate(() => window.audioProbe.contexts.length), 0);
  await page.locator('.tl-play').tap();
  await state('running');
  await wait(() => Math.abs(window.audioProbe.master.gain.value - .55) < .001);
  await quick.tap();
  await state('suspended');
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
    get() { throw new DOMException('Storage denied', 'SecurityError'); },
  }));
  await page.reload();
  await ready();
  await checkToggle(true);
  await page.keyboard.press('Space');
  await state('running');
  await quick.tap();
  await state('suspended');
  await checkToggle(false);
  assert.deepEqual(errors, []);
  console.log({ firstPeak, fullPeak, eraPeak, overdue, errors });
} finally {
  await browser.close();
}
