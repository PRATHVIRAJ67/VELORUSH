// Load-time check, as a first-time visitor sees it: a fresh browser profile per run (no shader
// cache), navigation -> main menu visible and responding, then the menu frame rate.
//   node tools/load-time.mjs http://localhost:4190/ [quality ...]
// Serve a build first, e.g. in client/: npx vite preview --outDir dist-crazygames --port 4190
// Qualities: default (what a new player gets), low, medium, high.
import puppeteer from 'puppeteer-core';

const url = process.argv[2] || 'http://localhost:4190/';
const qualities = process.argv.slice(3).length ? process.argv.slice(3) : ['default'];
const scenarios = [
  ['desktop', 1, false],
  ['desktop, CPU x4 slower', 4, false],
  ['phone, CPU x4 slower', 4, true],
];

for (const q of qualities) {
  for (const [label, rate, mobile] of scenarios) {
    const browser = await puppeteer.launch({
      executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      headless: 'new',
      args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
    });
    const page = await browser.newPage();
    if (mobile) {
      await page.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
      await page.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true, deviceScaleFactor: 2, isLandscape: true });
    } else await page.setViewport({ width: 1366, height: 768 });
    const cdp = await page.target().createCDPSession();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    if (q !== 'default') await page.evaluateOnNewDocument((quality) => localStorage.setItem('velorush.settings.v1', JSON.stringify({ quality })), q);
    // longest main-thread freeze, seen from inside the page
    await page.evaluateOnNewDocument(() => {
      window.__longest = 0;
      let last = performance.now();
      const tick = () => {
        const now = performance.now();
        window.__longest = Math.max(window.__longest, now - last);
        last = now;
        setTimeout(tick, 0);
      };
      setTimeout(tick, 0);
    });
    const t0 = Date.now();
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('menu-main')?.classList.contains('show') && !document.getElementById('loading')?.classList.contains('show'), { timeout: 180000, polling: 50 });
    const shown = Date.now() - t0;
    // responsive: two animation frames have actually been drawn
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const ready = Date.now() - t0;
    const fps = await page.evaluate(() => new Promise((r) => {
      let n = 0;
      const start = performance.now();
      const f = () => (performance.now() - start < 4000 ? (n++, requestAnimationFrame(f)) : r(Math.round(n / ((performance.now() - start) / 1000))));
      requestAnimationFrame(f);
    }));
    const longest = await page.evaluate(() => Math.round(window.__longest));
    const quality = await page.evaluate(() => window.__app.settings.quality);
    console.log(`${q.padEnd(7)} ${label.padEnd(24)} quality=${quality.padEnd(6)} menu shown ${String(shown).padStart(5)} ms · responsive ${String(ready).padStart(5)} ms · longest freeze ${String(longest).padStart(5)} ms · menu ${fps} fps${errs.length ? ' · ERRORS ' + errs.join(' | ') : ''}`);
    await browser.close();
  }
}
