// In-race performance: plays a real 8-rider race (player pedalling, 7 AI) and reports the main
// thread cost per frame (whole frame, game update, render), draw calls and triangles, plus the
// hottest functions from a CPU profile. Needs the client dev server (module file names in the profile).
//   URL=http://localhost:5173/ node tools/race-perf.mjs [quality] [cpuSlowdown] [map] [--mobile]
import puppeteer from 'puppeteer-core';

const url = process.env.URL || 'http://localhost:5173/';
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const quality = args[0] || 'high';
const rate = Number(args[1] || 1);
const map = args[2] || 'mountain';
const mobile = process.argv.includes('--mobile');
const SECONDS = 12;

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
if (mobile) {
  await page.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
  await page.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true, deviceScaleFactor: 3, isLandscape: true });
} else await page.setViewport({ width: 1920, height: 1080 });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__app && document.getElementById('menu-main')?.classList.contains('show') && !document.getElementById('loading').classList.contains('show'), { timeout: 240000 });
await page.evaluate(async (q, map) => {
  const a = window.__app;
  a.settings.quality = q;
  a.settings.qualityAuto = false;
  a.profile.ccSeen = 99; // no controls card
  a.applySettings();
  await a.startLocal({ mode: 'ai', laps: 2, ai: 7, skill: 'hard', track: map });
}, quality, map);
await page.waitForFunction(() => window.__app.session?.phase === 'racing', { timeout: 60000 });
await page.keyboard.down('KeyW');
await new Promise((r) => setTimeout(r, 2000));

// per-frame timing: wrap the game loop pieces
await page.evaluate(() => {
  const a = window.__app;
  const T = (window.__perf = { frame: [], render: [], gaps: [], last: performance.now() });
  const r = a.renderer;
  const origRender = r.render.bind(r);
  r.render = (dt) => {
    const t = performance.now();
    origRender(dt);
    T.render.push(performance.now() - t);
  };
  const origFrame = a.frame.bind(a);
  const RI = a.renderer.renderer.info;
  RI.autoReset = false;
  T.calls = [];
  T.tris = [];
  a.renderer.renderer.setAnimationLoop(() => {
    RI.reset();
    const t = performance.now();
    T.gaps.push(t - T.last);
    T.last = t;
    origFrame();
    T.frame.push(performance.now() - t);
    T.calls.push(RI.render.calls);
    T.tris.push(RI.render.triangles);
  });
});
const cdp = await page.target().createCDPSession();
await cdp.send('Emulation.setCPUThrottlingRate', { rate });
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
await cdp.send('Profiler.start');
await new Promise((r) => setTimeout(r, SECONDS * 1000));
const { profile } = await cdp.send('Profiler.stop');
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
const res = await page.evaluate(() => {
  const T = window.__perf;
  const avg = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  const pct = (a, p) => [...a].sort((x, y) => x - y)[Math.floor(a.length * p)] || 0;
  const R = window.__app.renderer.renderer;
  return {
    fps: Math.round(1000 / avg(T.gaps.slice(1))),
    frameMs: avg(T.frame).toFixed(2),
    frameP95: pct(T.frame, 0.95).toFixed(2),
    renderMs: avg(T.render).toFixed(2),
    updateMs: (avg(T.frame) - avg(T.render)).toFixed(2),
    calls: Math.round(avg(T.calls)),
    tris: Math.round(avg(T.tris)),
    objects: (() => { let n = 0, auto = 0; window.__app.renderer.scene.traverse((o) => { n++; if (o.matrixAutoUpdate) auto++; }); return `${n} (${auto} auto-update)`; })(),
    programs: R.info.programs.length,
    textures: R.info.memory.textures,
    geometries: R.info.memory.geometries,
    speed: Math.round(window.__app.session.player.bike.v * 3.6),
  };
});
console.log(`${map} · ${quality} · CPU x${rate}${mobile ? ' · phone' : ''}:`, JSON.stringify(res), errs.length ? 'ERRORS ' + errs.join(' | ') : '');

// hottest functions by self time (idle and GPU wait excluded)
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const self = new Map();
let total = 0;
for (let i = 0; i < profile.samples.length; i++) {
  const f = byId.get(profile.samples[i]).callFrame;
  if (f.functionName === '(idle)') continue;
  const ms = (profile.timeDeltas[i] || 0) / 1000;
  total += ms;
  const file = f.url.split('/').pop().split('?')[0];
  const key = `${f.functionName || '(anon)'} ${file}:${f.lineNumber + 1}`;
  self.set(key, (self.get(key) || 0) + ms);
}
console.log(`busy ${Math.round(total)} ms of ${SECONDS * 1000} ms`);
for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, Number(process.env.TOP || 25))) console.log(String(Math.round(v)).padStart(6), (v / total * 100).toFixed(1).padStart(5) + '%', k);
await browser.close();
