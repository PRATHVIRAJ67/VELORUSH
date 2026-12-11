// Automatic graphics quality: a starting guess from the hardware, then a frame-rate watcher that
// steps quality down while play stays choppy. It only switches at a safe moment (menus, results,
// pause or the countdown; never mid-race, since a switch recompiles shaders for about a second).
// Choosing a quality in Settings turns it off for good (settings.qualityAuto = false).
import { isMobile } from './device.js';
import { analytics } from './analytics.js';

const ORDER = ['low', 'medium', 'high', 'ultra'];
const LABEL = { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' };
const WINDOW_S = 2; // frame rate is judged over 2 s windows
const SLOW_SHARE = 0.67; // under 2/3 of the frame-rate target (40 of 60, 20 of 30)...
const SLOW_WINDOWS = 2; // ...for 2 windows in a row (4 s) means step down
const SETTLE_S = 3; // ignore the hitches right after a map load or a quality switch

/** First-visit quality: phones stay at medium; desktops with few cores or little memory start at medium. */
export function initialQuality() {
  if (isMobile()) return 'medium';
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 8; // Chrome only; others assume a capable machine
  return cores >= 8 && mem >= 8 ? 'high' : 'medium';
}

export class AutoQuality {
  constructor(app) {
    this.app = app;
    this.reset();
  }

  reset() {
    this.t = 0;
    this.frames = 0;
    this.target = 0;
    this.slow = 0;
    this.settle = SETTLE_S;
    this.pending = false;
  }

  get enabled() {
    return this.app.settings.qualityAuto !== false;
  }

  /** Called every rendered frame with the real (unscaled) frame time. */
  update(realDt) {
    if (!this.enabled || document.hidden) return;
    const q = this.app.settings.quality;
    // already at Low: the last step is the 30 fps battery saver (steady 30 instead of an uneven 25-40)
    if (ORDER.indexOf(q) <= 0 && this.app.settings.fps === 30) return;
    if (this.settle > 0) {
      this.settle -= realDt;
      return;
    }
    if (!this.pending) {
      this.t += realDt;
      this.frames++;
      this.target += 1000 / (this.app._frameInterval?.() || 1000 / 60); // menus are capped at 30, races at 60
      if (this.t >= WINDOW_S) {
        const fps = this.frames / this.t;
        this.lastFps = fps;
        const target = this.target / this.frames;
        this.slow = fps < target * SLOW_SHARE ? this.slow + 1 : 0;
        this.t = 0;
        this.frames = 0;
        this.target = 0;
        if (this.slow >= SLOW_WINDOWS) this.pending = true;
      }
    }
    if (this.pending && this._safeMoment()) this._stepDown(q);
  }

  _safeMoment() {
    const s = this.app.session;
    if (!s) return !this.app.loading;
    return s.paused || s.phase === 'countdown' || s.phase === 'results';
  }

  _stepDown(q) {
    const app = this.app;
    if (ORDER.indexOf(q) <= 0) {
      app.settings.fps = 30;
      analytics.track('quality_auto', { x: 'low>fps30', v: Math.round(this.lastFps || 0) });
      app.saveSettings();
      app.ui.syncQuality?.();
      app.ui.toast('Battery saver on: 30 FPS for steady riding (change it in Settings)', 3500);
      this.reset();
      return;
    }
    const next = ORDER[ORDER.indexOf(q) - 1];
    analytics.track('quality_auto', { x: `${q}>${next}`, v: Math.round(this.lastFps || 0) });
    app.settings.quality = next;
    app.applySettings();
    app.saveSettings();
    app.ui.syncQuality?.();
    app.ui.toast(`Graphics set to ${LABEL[next]} for smoother riding (change it in Settings)`, 3500);
    this.reset();
  }
}
