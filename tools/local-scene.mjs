import { chromium, firefox, webkit } from 'playwright-core';

export function launchSceneBrowser({ mobile = false } = {}) {
  const engine = process.env.PW_BROWSER ?? 'chrome';
  if (engine === 'webkit') return webkit.launch();
  if (engine === 'firefox' && !mobile) return firefox.launch();
  if (engine !== 'chrome') throw new Error(`Unsupported ${mobile ? 'mobile' : 'desktop'} browser: ${engine}`);
  return chromium.launch({ channel: 'chrome', headless: true,
    args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
}

// Keep local WebGL checks independent of the external analytics endpoint.
// Application requests, including every model and texture, still use the server.
export async function prepareScene(page, { music = false } = {}) {
  await page.route('https://static.cloudflareinsights.com/**', route =>
    route.fulfill({ contentType: 'application/javascript', body: '' }));
  if (!music) await page.addInitScript(() => {
    try { localStorage.setItem('ronda-music', '0'); } catch { /* storage denied */ }
  });
}
