// VIEW=puente DPR=2 CLEAN=1 node tools/shot.mjs bridge.png 1793
// node tools/shot.mjs out.png year [camX camY camZ [tgtX tgtY tgtZ]]
import { join } from 'node:path';
import { captureScene, settleView } from './capture.mjs';

const [out, date, ...coords] = process.argv.slice(2);
const year = Number(date), v = coords.map(Number);
if (!out || ![0, 3, 6].includes(v.length) || !v.every(Number.isFinite)) throw new Error('Invalid output or camera coordinates');

await captureScene(year, async page => {
  if (process.env.PRE) await page.evaluate(process.env.PRE);
  if (process.env.CLEAN === '1') await page.evaluate(() => {
    document.body.classList.add('ui-hidden');
    document.getElementById('cambar').style.display = 'none';
    document.dispatchEvent(new Event('ronda:interface'));
  });
  const all = process.env.VIEW === 'all';
  const views = all ? await page.locator('#cambar [data-view]:not([hidden])')
    .evaluateAll(nodes => nodes.map(node => node.dataset.view)) : [process.env.VIEW];
  if (!views.length) throw new Error('No camera presets found');
  for (const id of views) {
    const setView = resume => page.evaluate(({ year, v, id, resume }) => {
      const scene = window.__ronda;
      if (id) scene.view(year, id);
      else scene.shot(year, v.length >= 3 ? v.slice(0, 3) : undefined, v.length === 6 ? v.slice(3) : undefined);
      if (resume) scene.resume();
    }, { year, v, id, resume });
    await setView(true);
    await settleView(page);
    await setView(false);
    const path = all ? join(out, id + '-' + year + '.png') : out;
    await page.screenshot({ path });
    console.log(path);
  }
});
