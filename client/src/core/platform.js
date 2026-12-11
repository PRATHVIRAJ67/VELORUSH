// CrazyGames SDK v3 wrapper (portal build only). Everything here is optional: outside the
// CrazyGames build, or if the SDK fails to load, is blocked or reports 'disabled', every call is a
// no-op and the game behaves exactly as on the web build. The game never waits on the SDK for
// more than a few seconds.
//
// What it does on CrazyGames:
// - loadingStart / loadingStop around the first load
// - gameplayStart / gameplayStop as races begin, pause and end (portal ad and analytics timing)
// - happytime on wins, level ups and personal bests
// - follows the portal's mute setting
// - progress (profile + settings) saved with the Data module: synced to the player's CrazyGames
//   account across devices when logged in, local storage otherwise
// - multiplayer invite links and the portal's invite button for private rooms, and joining a
//   room straight from an invite link
// - a logged-in player's CrazyGames username as their default rider name

const PORTAL = import.meta.env.MODE === 'crazygames';
const SDK_URL = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';
const INIT_TIMEOUT_MS = 6000;
const INVITE_PARAM = 'room';

let sdk = null;

const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms));

function loadScript(src) {
  if (window.CrazyGames?.SDK) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('CrazyGames SDK failed to load'));
    document.head.appendChild(s);
  });
}

/** Runs an SDK call; any error (SDK missing, disabled, throws) is swallowed. */
function call(fn, fallback = undefined) {
  if (!sdk) return fallback;
  try {
    return fn(sdk);
  } catch (e) {
    console.warn('[CrazyGames SDK]', e?.message || e);
    return fallback;
  }
}

class Platform {
  constructor() {
    this.name = 'web';
    this.playing = false;
    this.muted = false;
    this._muteListeners = [];
  }

  get active() {
    return !!sdk;
  }

  async init() {
    if (!PORTAL) return;
    try {
      await Promise.race([loadScript(SDK_URL), timeout(INIT_TIMEOUT_MS)]);
      const s = window.CrazyGames?.SDK;
      if (!s) return;
      await Promise.race([s.init(), timeout(INIT_TIMEOUT_MS)]);
      if (s.environment === 'disabled') return;
      sdk = s;
      this.name = 'crazygames';
    } catch (e) {
      console.warn('[CrazyGames SDK] unavailable:', e?.message || e);
      return;
    }
    this.muted = !!call((s) => s.game.settings?.muteAudio, false);
    call((s) =>
      s.game.addSettingsChangeListener((settings) => {
        this.muted = !!settings?.muteAudio;
        for (const fn of this._muteListeners) fn(this.muted);
      }),
    );
  }

  // ---------------------------------------------------------------- game events
  loadingStart() {
    call((s) => s.game.loadingStart());
  }

  loadingStop() {
    call((s) => s.game.loadingStop());
  }

  /** Call every frame with whether the player is actively riding; only changes are sent. */
  setPlaying(on) {
    if (on === this.playing) return;
    this.playing = on;
    call((s) => (on ? s.game.gameplayStart() : s.game.gameplayStop()));
  }

  happytime() {
    call((s) => s.game.happytime());
  }

  onMuteChange(fn) {
    this._muteListeners.push(fn);
  }

  // ---------------------------------------------------------------- storage (Data module)
  /** Storage with the localStorage API: the SDK Data module on CrazyGames, else null. */
  get storage() {
    return call((s) => s.data, null);
  }

  // ---------------------------------------------------------------- multiplayer invites
  /** A link that opens the game on CrazyGames and joins this room, or null off the portal. */
  inviteLink(code) {
    return call((s) => s.game.inviteLink({ [INVITE_PARAM]: code }), null);
  }

  showInviteButton(code) {
    if (this._inviteShown === code) return;
    this._inviteShown = code;
    call((s) => s.game.showInviteButton({ [INVITE_PARAM]: code }));
  }

  hideInviteButton() {
    if (!this._inviteShown) return;
    this._inviteShown = null;
    call((s) => s.game.hideInviteButton());
  }

  /** Room code from the invite link the player arrived with, if any. */
  inviteRoom() {
    const v = call((s) => s.game.getInviteParam(INVITE_PARAM), null);
    return typeof v === 'string' && v ? v.toUpperCase().replace(/[^A-Z0-9]/g, '') : null;
  }

  /** The player accepted an invite while already in the game. */
  onJoinRoom(fn) {
    call((s) =>
      s.game.addJoinRoomListener((params) => {
        const v = params?.[INVITE_PARAM];
        if (typeof v === 'string' && v) fn(v.toUpperCase().replace(/[^A-Z0-9]/g, ''));
      }),
    );
  }

  // ---------------------------------------------------------------- user
  /** Logged-in CrazyGames username, or null. */
  async username() {
    if (!sdk) return null;
    try {
      if (sdk.user?.isUserAccountAvailable === false) return null;
      const u = await Promise.race([sdk.user.getUser(), timeout(4000)]);
      return u?.username || null;
    } catch {
      return null;
    }
  }
}

export const platform = new Platform();
