// Profile + settings persistence (guarded: storage may be unavailable).
// On CrazyGames, profile and settings go to the SDK Data module (synced to the player's CrazyGames
// account across devices when logged in; local storage for guests). Ghost replays stay in this
// browser's localStorage: they are large, and the Data module has a 1 MB limit for the whole game.
import { XP } from '@shared/constants.js';
import { platform } from './platform.js';

const KEY_PROFILE = 'velorush.profile.v1';
const KEY_SETTINGS = 'velorush.settings.v1';
const SYNCED = [KEY_PROFILE, KEY_SETTINGS];

function local() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
const store = (key) => (SYNCED.includes(key) && platform.storage) || local();

function load(key) {
  try {
    const raw = store(key)?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function save(key, v) {
  try {
    store(key)?.setItem(key, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

/**
 * First run with the CrazyGames Data module: bring over progress this browser already has in
 * localStorage (players from before the SDK, or the web build on the same origin). Never
 * overwrites data the Data module already holds (e.g. synced from another device).
 */
export function migrateToPlatformStorage() {
  const remote = platform.storage;
  const ls = local();
  if (!remote || !ls) return;
  for (const key of SYNCED) {
    try {
      if (remote.getItem(key) != null) continue;
      const v = ls.getItem(key);
      if (v != null) remote.setItem(key, v);
    } catch {
      /* ignore */
    }
  }
}

import { isMobile } from './device.js';
import { initialQuality } from './autoQuality.js';

function defaultServer() {
  const env = import.meta.env?.VITE_SERVER_URL;
  if (env) return env;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  // dev: Vite on 5173, game server on 8080. prod: served by the game server itself.
  if (location.port === '5173' || location.port === '4173') return `${proto}://${location.hostname}:8080`;
  return `${proto}://${location.host}`;
}

export function loadSettings() {
  const d = {
    // first visit: phones and smaller PCs start at Medium, the rest at High; then the frame-rate
    // watcher (autoQuality.js) steps down while play stays choppy, until the player picks one
    quality: initialQuality(),
    qualityAuto: true,
    fps: 60, // 30 = Battery saver (races drawn at 30 fps)
    speedFx: true,
    showFps: false,
    cam: 1,
    shake: true,
    master: 0.8,
    sfx: 0.9,
    music: 0.45,
    assist: true,
    touch: 'auto',
    server: defaultServer(),
  };
  const s = { ...d, ...(load(KEY_SETTINGS) || {}) };
  // only a server address the player typed in themselves is remembered
  if (!s.serverCustom || !s.server) s.server = d.server;
  return s;
}
export const saveSettings = (s) => save(KEY_SETTINGS, s);

const SKINS = ['#f1c7a6', '#e0ac8a', '#c68863', '#8d5a3b', '#5b3a26'];
export function loadProfile() {
  const d = {
    name: 'Rider' + Math.floor(100 + Math.random() * 900),
    bikeId: 'allround',
    frame: '#e63946',
    jersey: '#3a86ff',
    accent: '#f1faee',
    outfit: 'stripe',
    skin: SKINS[Math.floor(Math.random() * SKINS.length)],
    xp: 0,
    level: 1,
    races: 0,
    wins: 0,
    best: {},
  };
  const p = { ...d, ...(load(KEY_PROFILE) || {}) };
  save(KEY_PROFILE, p);
  return p;
}
export const saveProfile = (p) => save(KEY_PROFILE, p);

/** Adds XP, handles level ups. Returns {gained, levelsUp, before, after}. */
export function addXp(profile, amount) {
  const before = { level: profile.level, xp: profile.xp };
  profile.xp += amount;
  let levels = 0;
  while (profile.xp >= XP.perLevel(profile.level)) {
    profile.xp -= XP.perLevel(profile.level);
    profile.level++;
    levels++;
  }
  saveProfile(profile);
  return { gained: amount, levelsUp: levels, before, after: { level: profile.level, xp: profile.xp } };
}

export function loadGhost(key) {
  return load('velorush.ghost.' + key);
}
export function saveGhost(key, g) {
  save('velorush.ghost.' + key, g);
}
