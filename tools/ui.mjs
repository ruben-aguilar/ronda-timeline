// UI check: node tools/ui.mjs outPrefix year — open panel, gallery viewer, collapsed panel.
import { captureScene, settleView } from './capture.mjs';
const [out, date] = process.argv.slice(2);

await captureScene(Number(date), async page => {
  const panel = page.locator('#era-toggle');
  if (await panel.getAttribute('aria-expanded') === 'false') await panel.click();
  await settleView(page);
  await page.screenshot({ path: out + '_open.png' });
  const thumbs = page.locator('.g-thumb');
  const count = await thumbs.count();
  if (count) {
    await thumbs.nth(Math.min(1, count - 1)).click();
    await page.locator('#lightbox.open img').evaluate(img => img.decode());
    await page.screenshot({ path: out + '_box.png' });
    await page.keyboard.press('Escape');
    await page.locator('#lightbox.open').waitFor({ state: 'hidden' });
  }
  await panel.click();
  await settleView(page);
  await page.screenshot({ path: out + '_closed.png' });
});
