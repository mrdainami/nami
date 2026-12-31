// One JSON file holds everything the app remembers about *how it behaves* —
// theme, the any-model config, transcription provider + keys. Several writers
// touch it (theme:set, ai:config:set, settings:set) and more than one window can
// be open, so every write is read-merge-rename: never clobber a sibling key, and
// never leave a half-written file behind if we die mid-save.
// The path is passed in rather than imported from electron so tests can load this.
const fs = require('fs');
const { writePrivateConfig } = require('./private-config');

const fsIo = {
  read: (f) => fs.readFileSync(f, 'utf8'),
  exists: (f) => !!fs.lstatSync(f, { throwIfNoEntry: false }),
  write: writePrivateConfig,
};

// Only an absent file means a fresh profile. A failed read (including a
// dangling link) must never authorize replacement with default settings.
function readProfileObject(file, io = fsIo) {
  if (!io.exists(file)) return {};
  const doc = JSON.parse(io.read(file));
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw Error('Invalid profile');
  return doc;
}

function readSettings({ file, io = fsIo }) {
  try { return readProfileObject(file, io); }
  catch (_) { return {}; }
}

// Keep the read and the edit synchronous. A callback derives nested changes
// from this same read, so an earlier failed lookup cannot erase sibling keys.
function writeSettings({ file, patch, io = fsIo }) {
  let doc;
  try {
    doc = readProfileObject(file, io);
    if ('envKeys' in doc && (!doc.envKeys || typeof doc.envKeys !== 'object' || Array.isArray(doc.envKeys))) {
      throw Error('Invalid key list');
    }
  } catch (_) {
    return { ok: false, error: 'Settings could not be read. Check settings.json and try again.' };
  }
  try {
    const changes = typeof patch === 'function' ? patch(doc) : patch;
    for (const [k, v] of Object.entries(changes || {})) {
      if (v === null) delete doc[k]; else doc[k] = v;
    }
    io.write(file, JSON.stringify(doc, null, 2) + '\n');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.code === 'ENOSPC' ? 'Settings not saved (disk full).' : 'Could not save settings.' };
  }
}

// The themes the app ships; anything else falls back to the default, so a
// stale or hand-edited settings.json can never paint the window an unknown
// color.
const THEMES = ['paper', 'operator', 'glass', 'graphite', 'soft', 'dusk'];
// What a new install opens on. Paper is the design language and still the base
// stylesheet everything else is layered over — this is only which desk you are
// handed first, and glass is the one that reads as a current Mac app to
// somebody who has never seen Nami before. Anyone who has chosen a theme keeps
// it: this is consulted only when nothing has been chosen.
const DEFAULT_THEME = 'glass';
// First-paint window background per theme (renderer CSS takes over on load).
const THEME_BG = { paper: '#cfc3ac', operator: '#121212', glass: '#e8e9ee', graphite: '#26272c', soft: '#e5e5e5', dusk: '#262a31' };
function normalizeTheme(name) { return THEMES.includes(name) ? name : DEFAULT_THEME; }
// Desk or Split (specs/2026-09-08-split-view.md): anything else is the desk.
const VIEWS = ['desk', 'split'];
function normalizeView(name) { return VIEWS.includes(name) ? name : 'desk'; }
function themeBackground(name) { return THEME_BG[normalizeTheme(name)]; }

module.exports = { readProfileObject, readSettings, writeSettings, fsIo, normalizeTheme, themeBackground, THEMES, DEFAULT_THEME, normalizeView, VIEWS };
