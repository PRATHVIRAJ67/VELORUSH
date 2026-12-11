// Browser test of the CrazyGames build (npm run build:crazygames) with the CrazyGames SDK in its
// local mode (it runs on localhost and logs every call). Checks: SDK loading/gameplay/happytime
// events, the daily bonus on the first finish, progress saved through the SDK Data module and kept
// across a reload, the controls card only holding a new player's first starts, the portal invite
// button and invite link for a private room, and a friend joining straight from an invite link.
//
//   cd client && npx vite preview --outDir dist-crazygames --port 4190
//   npm run dev:server            (local game server on ws://localhost:8080 for the invite part)
//   URL=http://localhost:4190/ node tools/portal-test.mjs [outDir]
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const url = process.env.URL || 'http://localhost:4190/';
const server = process.env.SERVER || 'ws://localhost:8080';
const out = process.argv[2] || 'portal-shots';
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (c, m) => results.push(`${c ? 'PASS' : 'FAIL'} ${m}`);

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });

/** A page with its own storage, recording SDK log lines and page errors. */
async function openPage(ctx, path = '') {
  const page = await ctx.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  page.sdk = [];
  page.errors = [];
  page.on('console', (m) => {
    const t = m.text();
    if (/\(local\)/.test(t)) page.sdk.push(t.replace(/^.*?(Requesting |Show |Hide |Add )/, '$1'));
  });
  page.on('pageerror', (e) => page.errors.push(e.message));
  // the game talks to a local server (the build points at production by default)
  await page.evaluateOnNewDocument((server) => {
    if (!localStorage.getItem('velorush.settings.v1')) localStorage.setItem('velorush.settings.v1', JSON.stringify({ server, serverCustom: true, quality: 'low', qualityAuto: false }));
  }, server);
  await page.goto(url + path, { waitUntil: 'domcontentloaded' });
  // loaded: an invite link goes straight to the multiplayer screens instead of the main menu
  await page.waitForFunction(() => window.__app && !document.getElementById('loading').classList.contains('show') && document.querySelector('[id^="menu-"].show'), { timeout: 180000 });
  return page;
}
const has = (page, s) => page.sdk.some((l) => l.includes(s));
const count = (page, s) => page.sdk.filter((l) => l.includes(s)).length;

/** Walk the local rider to the line (legitimate checkpoints) and wait for the results screen. */
async function finishRace(page) {
  await page.waitForFunction(() => window.__app.session?.phase === 'racing', { timeout: 30000 });
  await page.evaluate(() => {
    const s = window.__app.session;
    const t = window.__app.track;
    const b = s.player.bike;
    for (let u = b.u; u < t.length * s.race.laps - 40; u += 5) {
      b.u = u;
      s.race.checkProgress(s.player);
    }
    b.s = t.wrap(b.u);
    b.d = 0;
    b.yaw = t.sample(b.s).head;
    b.y = t.sample(b.s).y;
    b.v = 15;
  });
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => document.getElementById('results').classList.contains('show'), { timeout: 30000 }).catch(() => {});
  await page.keyboard.up('KeyW');
  return page.evaluate(() => document.getElementById('results').classList.contains('show'));
}

// ------------------------------------------------------------------ player A: first visit
const ctxA = await browser.createBrowserContext();
const A = await openPage(ctxA);
ok(await A.evaluate(() => window.CrazyGames?.SDK?.environment === 'local'), 'CrazyGames SDK loaded and initialised (local mode on localhost)');
ok(has(A, 'game loading start') && has(A, 'game loading stop'), `loadingStart + loadingStop sent (${A.sdk.filter((l) => /loading/.test(l)).join(' | ')})`);
ok(has(A, 'settings change listener'), 'listens for the portal mute setting');
ok(await A.evaluate(() => /Finish any race today to collect 🪙 100/.test(document.getElementById('bonus-text').textContent)), `main menu shows today's daily bonus (${await A.evaluate(() => document.getElementById('bonus-text').textContent)})`);
await A.screenshot({ path: `${out}/01-menu.png` });

// first race: the controls card holds the countdown for a new player
const coins0 = await A.evaluate(() => window.__app.profile.stunt?.coins || 0);
await A.click('#btn-ride-now');
await A.waitForFunction(() => window.__app.session?.phase === 'countdown', { timeout: 30000 });
await sleep(1500);
ok(await A.evaluate(() => window.__app.ui.controlsCardOpen && window.__app.ui.controlsCardHolding), 'first race: controls card shown and holding the countdown');
ok(has(A, 'gameplay start'), 'gameplayStart sent when the race countdown begins');
await A.click('#btn-controls-ok');
const finished = await finishRace(A);
ok(finished, 'first race finished → results');
await sleep(800);
ok(has(A, 'gameplay stop'), 'gameplayStop sent at the results screen');
ok(has(A, 'happytime'), 'happytime sent for the win');
const bonus = await A.evaluate(() => ({ show: document.getElementById('res-bonus').classList.contains('show'), text: document.getElementById('res-bonus').textContent, coins: window.__app.profile.stunt?.coins || 0 }));
ok(bonus.show && /Day 1\/7/.test(bonus.text) && /tomorrow for Day 2: 🪙 150/.test(bonus.text), `results show the daily bonus and tomorrow's reward (${bonus.text})`);
ok(bonus.coins - coins0 === 100, `bonus paid into the coin wallet (${coins0} → ${bonus.coins})`);
await A.screenshot({ path: `${out}/02-results-bonus.png` });

// second race: no second bonus the same day; third start: card no longer holds the countdown
await A.evaluate(() => document.getElementById('btn-rematch').click());
await A.waitForFunction(() => window.__app.session?.phase === 'countdown', { timeout: 30000 });
await sleep(300);
ok(await A.evaluate(() => window.__app.ui.controlsCardHolding), 'second race: still holding (first two starts)');
await A.evaluate(() => window.__app.ui.hideControlsCard());
await finishRace(A);
await sleep(500);
ok(await A.evaluate(() => !document.getElementById('res-bonus').classList.contains('show')), 'no second bonus on the same day');
await A.evaluate(() => document.getElementById('btn-rematch').click());
await A.waitForFunction(() => window.__app.session?.phase === 'countdown', { timeout: 30000 });
await sleep(300);
const third = await A.evaluate(() => ({ open: window.__app.ui.controlsCardOpen, hold: window.__app.ui.controlsCardHolding }));
ok(third.open && !third.hold, `third race: card shown but the countdown runs (${JSON.stringify(third)})`);
await A.waitForFunction(() => window.__app.session?.phase === 'racing', { timeout: 15000 }).then(() => ok(true, 'third race: countdown ran to GO without closing the card'), () => ok(false, 'third race: countdown ran to GO without closing the card'));
await A.keyboard.press('Escape');
await sleep(400);
const stops = count(A, 'gameplay stop');
await A.evaluate(() => document.getElementById('btn-quit').click());
await A.waitForFunction(() => document.getElementById('menu-main').classList.contains('show'), { timeout: 15000 });
ok(stops >= 3, `pause and menus send gameplayStop (${stops})`);

// progress lives in the SDK Data module and survives a reload
const saved = await A.evaluate(() => {
  const raw = window.CrazyGames.SDK.data.getItem('velorush.profile.v1');
  const p = raw ? JSON.parse(raw) : null;
  return p && { races: p.races, coins: p.stunt?.coins, login: p.login };
});
ok(saved && saved.races >= 2 && saved.login?.day === 1, `profile saved through the SDK Data module (${JSON.stringify(saved)})`);
await A.reload({ waitUntil: 'domcontentloaded' });
await A.waitForFunction(() => document.getElementById('menu-main')?.classList.contains('show') && !document.getElementById('loading').classList.contains('show') && window.__app, { timeout: 180000 });
const after = await A.evaluate(() => ({ races: window.__app.profile.races, coins: window.__app.profile.stunt?.coins, text: document.getElementById('bonus-text').textContent }));
ok(after.races === saved.races && after.coins === saved.coins && /Collected today · tomorrow: 🪙 150/.test(after.text), `progress kept across reload (${JSON.stringify(after)})`);
await A.screenshot({ path: `${out}/03-menu-after.png` });

// ------------------------------------------------------------------ invites
A.sdk.length = 0;
await A.click('[data-go="mp"]');
await A.waitForFunction(() => document.getElementById('menu-mp').classList.contains('show'), { timeout: 10000 });
await A.waitForFunction(() => window.__app.net.online, { timeout: 15000 }).catch(() => {});
await A.click('#btn-create');
await A.waitForFunction(() => document.getElementById('menu-lobby').classList.contains('show') && document.getElementById('lobby-code').textContent.length >= 4, { timeout: 15000 });
const code = await A.evaluate(() => document.getElementById('lobby-code').textContent);
ok(has(A, 'Show invite button'), `private room shows the portal invite button (room ${code})`);
ok(await A.evaluate(() => document.getElementById('btn-copy-code').textContent === 'Copy invite link'), 'lobby offers "Copy invite link"');
await A.screenshot({ path: `${out}/04-lobby.png` });

// a friend opens the invite link: straight into the room
const ctxB = await browser.createBrowserContext();
const B = await openPage(ctxB, `?room=${code}`);
const joined = await B.waitForFunction((c) => document.getElementById('menu-lobby').classList.contains('show') && document.getElementById('lobby-code').textContent === c, { timeout: 20000 }, code).then(() => true, () => false);
ok(joined, "friend arriving with ?room= lands in the host's lobby");
await sleep(800);
ok(await A.evaluate(() => [...document.querySelectorAll('#lobby-players li')].filter((li) => !li.querySelector('.bot')).length === 2), 'host sees the friend in the lobby (2 riders + bots)');
await B.screenshot({ path: `${out}/05-friend-lobby.png` });
await A.evaluate(() => document.getElementById('btn-leave').click());
await sleep(500);
ok(has(A, 'Hide invite button'), 'leaving the lobby hides the invite button');

ok(A.errors.length + B.errors.length === 0, `no page errors (${[...A.errors, ...B.errors].join(' | ') || 0})`);
console.log(results.join('\n'));
await browser.close();
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
