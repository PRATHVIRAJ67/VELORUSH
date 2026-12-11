// Stunt friend challenge in real browsers (host, friend, a third rider): the host kicks the third
// rider from the lobby (two taps), the others ride L01 on autopilot, the results show the next
// level with a countdown (host gets "Start now" and Kick buttons, the friend gets neither), and the
// room moves on to L02 by itself without anyone pressing a button.
// Needs the dev servers: server on :8080 and the client with VITE_SERVER_URL=ws://localhost:8080
// on URL (default http://localhost:5182/). Usage: node tools/stunt-next-browser.mjs [shots-dir]
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const out = process.argv[2] || 'next-shots';
mkdirSync(out, { recursive: true });
const url = process.env.URL || 'http://localhost:5182/';
const SHARED = '/@fs/' + encodeURI(fileURLToPath(new URL('../shared/', import.meta.url)).split('\\').join('/'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
const ok = (c, m) => results.push(`${c ? 'PASS' : 'FAIL'} ${m}`);

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const pages = {};
for (const name of ['Host', 'Friend', 'Third']) {
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  await p.setViewport({ width: 1280, height: 720 });
  p.on('pageerror', (e) => errors.push(name + ' pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/WebSocket|net::|favicon/.test(m.text()) && errors.push(name + ' ' + m.text()));
  await p.evaluateOnNewDocument((n) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('velorush.profile.v1', JSON.stringify({ name: n }));
  }, name);
  pages[name] = p;
}
const { Host: A, Friend: B, Third: T } = pages;
for (const p of [A, B, T]) await p.goto(url, { waitUntil: 'domcontentloaded' });
for (const p of [A, B, T]) {
  await p.waitForFunction(() => document.getElementById('menu-main')?.classList.contains('show'), { timeout: 180000 });
  await p.evaluate((root) => {
    window.__sharedRoot = root;
    window.__app.settings.quality = 'low';
    window.__app.applySettings();
  }, SHARED);
}
const shot = (p, n) => p.screenshot({ path: `${out}/${n}.png` });
const inLobby = (p) => p.waitForFunction(() => document.getElementById('menu-lobby').classList.contains('show'), { timeout: 30000 });
const autopilot = (p) =>
  p.evaluate(async () => {
    const { StuntPilot, chooseTrick } = await import(window.__sharedRoot + 'stunts/pilot.js');
    const s = window.__app.session;
    const pilot = new StuntPilot(s.run, s.course.features.map((f) => ({ v: f.designV })));
    pilot.chooser = (pl) => {
      const r = chooseTrick(pl);
      s.run.bike.trick = s.pose;
      return r;
    };
    window.__app.input.read = () => ({ ...pilot.input() });
  });

// ---- host opens a challenge on L01, friend and third join by code
await A.click('#btn-stunt');
await A.waitForSelector('#st-grid .lv-card[data-level="L01"]', { visible: true });
await A.click('#st-grid .lv-card[data-level="L01"]');
await A.click('#st-challenge');
await inLobby(A);
await sleep(600);
const code = await A.evaluate(() => document.getElementById('lobby-code').textContent);
for (const p of [B, T]) {
  await p.click('[data-go="mp"]');
  await sleep(600);
  await p.evaluate((c) => {
    const i = document.getElementById('mp-code');
    i.value = c;
    i.dispatchEvent(new Event('input'));
    document.getElementById('btn-join').click();
  }, code);
  await inLobby(p);
}
await sleep(800);
const kickBtns = await Promise.all([A, B, T].map((p) => p.evaluate(() => document.querySelectorAll('#lobby-players .kick-btn').length)));
ok(kickBtns[0] === 2 && kickBtns[1] === 0 && kickBtns[2] === 0, `only the host sees Kick buttons (host ${kickBtns[0]}, friend ${kickBtns[1]}, third ${kickBtns[2]})`);
await shot(A, '01-host-lobby-kick');

// ---- host kicks the third rider: first tap asks, second tap kicks
const thirdId = await T.evaluate(() => window.__app.net.id);
await A.click(`#lobby-players [data-kick="${thirdId}"]`);
await sleep(300);
const sure = await A.evaluate((id) => document.querySelector(`#lobby-players [data-kick="${id}"]`)?.textContent, thirdId);
ok(sure === 'Sure?', 'first tap asks "Sure?" (nobody kicked yet)');
await shot(A, '02-host-kick-sure');
await A.click(`#lobby-players [data-kick="${thirdId}"]`);
await sleep(1200);
const afterKick = await A.evaluate(() => document.querySelectorAll('#lobby-players li').length);
const thirdState = await T.evaluate(() => ({ menu: window.__app.ui.currentMenu, toast: document.getElementById('toast').textContent, room: !!window.__app.net.room }));
ok(afterKick === 2, `host lobby now shows 2 riders (${afterKick})`);
ok(thirdState.menu === 'mp' && !thirdState.room && /removed/.test(thirdState.toast), `kicked rider is back on the Multiplayer screen: "${thirdState.toast}"`);
await shot(T, '03-kicked-rider');
await T.evaluate((c) => {
  const i = document.getElementById('mp-code');
  i.value = c;
  i.dispatchEvent(new Event('input'));
  document.getElementById('btn-join').click();
}, code);
await sleep(1000);
ok(await T.evaluate(() => window.__app.ui.currentMenu === 'mp' && /removed/.test(document.getElementById('toast').textContent)), 'kicked rider cannot rejoin with the code');

// ---- ride L01 on autopilot
await A.click('#btn-ready');
await B.evaluate(() => document.getElementById('btn-ready').click());
await sleep(500);
await A.click('#btn-host-start');
for (const p of [A, B]) await p.waitForFunction(() => window.__app.session?.isStunt && window.__app.session.level.id === 'L01', { timeout: 90000 });
for (const p of [A, B]) await p.waitForFunction(() => window.__app.session?.phase === 'racing' || window.__app.session?.run.state.time > -0.5, { timeout: 30000 });
await Promise.all([autopilot(A), autopilot(B)]);
for (const p of [A, B]) await p.waitForFunction(() => document.getElementById('results').classList.contains('show') && /official/.test(document.getElementById('res-sub').textContent), { timeout: 150000 });
await sleep(1500);
const res = await Promise.all([A, B].map((p) => p.evaluate(() => ({
  goal: document.getElementById('goal-title').textContent,
  sub: document.getElementById('goal-sub').textContent,
  goalShown: document.getElementById('res-goal').classList.contains('show'),
  startNow: getComputedStyle(document.getElementById('btn-goal')).display !== 'none' ? document.getElementById('btn-goal').textContent : null,
  kicks: document.querySelectorAll('#res-body .kick-btn').length,
}))));
ok(res[0].goalShown && /Next: L2/.test(res[0].goal) && /Starts in \d+s/.test(res[0].sub), `host results: "${res[0].goal}" · "${res[0].sub}"`);
ok(res[1].goalShown && /Next: L2/.test(res[1].goal), `friend results show the next level too: "${res[1].goal}"`);
ok(res[0].startNow === 'Start now' && res[1].startNow === null, 'only the host gets "Start now"');
ok(res[0].kicks === 1 && res[1].kicks === 0, `Kick on the results for the host only (host ${res[0].kicks}, friend ${res[1].kicks})`);
await shot(A, '04-host-results-next');
await shot(B, '05-friend-results-next');
const s1 = Number(res[0].sub.match(/(\d+)s/)[1]);
await sleep(2100);
const s2 = Number((await A.evaluate(() => document.getElementById('goal-sub').textContent)).match(/(\d+)s/)?.[1]);
ok(s2 < s1, `the countdown ticks (${s1}s → ${s2}s)`);

// ---- nobody presses anything: L02 starts for both
for (const p of [A, B]) await p.waitForFunction(() => window.__app.session?.isStunt && window.__app.session.level.id === 'L02' && document.getElementById('hud').classList.contains('show'), { timeout: 40000 });
const l2 = await Promise.all([A, B].map((p) => p.evaluate(() => ({ lvl: window.__app.session.level.id, remotes: window.__app.session.remotes.size, results: document.getElementById('results').classList.contains('show') }))));
ok(l2.every((x) => x.lvl === 'L02' && x.remotes === 1 && !x.results), 'L02 started by itself for both riders (results closed, each sees the other)');
await sleep(3000);
await shot(A, '06-host-L02');
await shot(B, '07-friend-L02');

ok(errors.length === 0, `no page errors (${errors.length})`);
for (const e of errors.slice(0, 8)) results.push('  ERR ' + e);
console.log(results.join('\n'));
await browser.close();
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
