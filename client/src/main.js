import * as THREE from 'three';
import { App } from './core/App.js';
import { isMobile, lockMobileZoom } from './core/device.js';
import { platform } from './core/platform.js';
import { migrateToPlatformStorage } from './core/Storage.js';
import { analytics } from './core/analytics.js';

if (isMobile()) document.body.classList.add('mobile');
lockMobileZoom();

async function start() {
  // CrazyGames build: the SDK comes first (progress is stored through it). Elsewhere a no-op.
  await platform.init();
  platform.loadingStart();
  migrateToPlatformStorage();
  const app = new App();
  window.__app = app; // handy for debugging in the console
  if (import.meta.env.DEV) window.__THREE = THREE; // dev tools (raycasting in tests)
  await app.init();
  platform.loadingStop();
  // how long a visitor waited for the first menu (ms since navigation), by starting quality
  analytics.track('load_time', { v: Math.round(performance.now()), x: app.settings.quality, m: platform.name });
  app.afterPlatformReady();
}

start().catch((err) => {
  console.error(err);
  const t = document.getElementById('loading-text');
  if (t) t.textContent = 'Failed to start: ' + err.message;
});
