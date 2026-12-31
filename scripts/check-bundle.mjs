// Look inside the app that was actually built, not at the config that was
// meant to produce it.
//
// tests/repo-shape.test.mjs checks the rule: electron-builder.yml still says
// only src and package.json. This checks the result. They are not the same
// claim — a glob can behave differently from how it reads, a future
// electron-builder can change what a pattern means, and an extraResources or
// afterPack step can put a file in the bundle without going near files: at all.
//
// Run after packaging:  node scripts/check-bundle.mjs
// The release workflow runs it before publishing, so nothing a user can
// download has ever gone unexamined.
//
// On Windows, or anywhere with --win, it looks at release/win*-unpacked
// instead. The asar is held to the same two boundaries, and then to the rules
// in check-bundle-win.mjs, which are about the thing a Windows build gets wrong
// without noticing: a native module, or a DLL it needs, that is not there.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { checkMacBundle } from './check-bundle-mac.mjs';
import { checkWinBundle, archOfUnpacked } from './check-bundle-win.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));

// Everything the app needs to run, and nothing that merely helped build it.
const ALLOWED_TOP = new Set(['src', 'package.json', 'node_modules']);
// Named rather than inferred: these are the ones that would actually hurt or
// embarrass, so a failure can say which and why.
const MUST_NOT_SHIP = ['docs', 'tests', 'scripts', '.claude', '.opencode', '.github', 'assets', 'build'];
// A bundle can be wrong by being empty as easily as by being fat.
const MUST_SHIP = [
  'src/main/main.js', 'src/renderer/index.html', 'src/LICENSE', 'package.json',
];

function bundles() {
  if (process.env.NAMI_TEST_APP_ROOT) return [path.resolve(process.env.NAMI_TEST_APP_ROOT)];
  return [['release', 'Nami.app'], ['release-review', 'Nami Review.app']].flatMap(([directory, name]) => {
    const rel = path.join(ROOT, directory);
    if (!fs.existsSync(rel)) return [];
    return fs.readdirSync(rel)
    .filter((d) => d.startsWith('mac'))
    .map((d) => path.join(rel, d, name, 'Contents', 'Resources', 'app.asar'))
    .filter((p) => fs.existsSync(p));
  });
}

function winBundles() {
  const rel = path.join(ROOT, 'release');
  if (!fs.existsSync(rel)) return [];
  return fs.readdirSync(rel)
    .filter((d) => archOfUnpacked(d) && fs.existsSync(path.join(rel, d, 'resources', 'app.asar')))
    .map((d) => path.join(rel, d));
}

const WIN = process.platform === 'win32' || process.argv.includes('--win');
const found = WIN ? winBundles() : bundles();
if (!found.length) {
  console.error(WIN
    ? 'No unpacked Windows app under release/. Run `npm run dist:win -- --x64` (or --arm64) first.'
    : 'No packaged app under release/. Run `npm run pack` first.');
  process.exit(1);
}

let asar;
try { asar = require('@electron/asar'); } catch (_) {
  console.error('@electron/asar is not installed. It ships with electron-builder; run `npm ci`.');
  process.exit(1);
}

let bad = 0;
for (const file of WIN ? [] : found) {
  const arch = process.env.NAMI_TARGET_ARCH || (file.split(path.sep).at(-5) === 'mac-arm64' ? 'arm64' : 'x64');
  console.log(`\n== ${arch}`);
  const frameworkInfo = path.join(path.dirname(file), '..', 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Resources', 'Info.plist');
  const engine = require('plist').parse(fs.readFileSync(frameworkInfo, 'utf8')).CFBundleVersion;
  if (engine !== lock.packages['node_modules/electron'].version) { console.error(`   FAIL  stale Electron framework: ${engine}`); bad++; }
  else console.log(`   ok    Electron framework ${engine}`);
  checkMacBundle({ file, arch, entries: checkAsar(file) });
  console.log('   ok    Mac executable, terminal, images and voice for ' + arch);
}

for (const dir of WIN ? found : []) {
  const arch = archOfUnpacked(path.basename(dir));
  console.log(`\n== ${path.basename(dir)} (${arch})`);
  const file = path.join(dir, 'resources', 'app.asar');
  const entries = checkAsar(file);
  const productName = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).productName;
  const result = checkWinBundle({ dir, arch, exe: productName + '.exe', asarEntries: entries });
  for (const line of result.ok) console.log(`   ok    ${line}`);
  for (const line of result.problems) { console.error(`   FAIL  ${line}`); bad++; }
}

// The two boundaries, the same on every platform: nothing in the asar that is
// not the app, and the app that is in it is the source in this checkout.
function checkAsar(file) {
  // listPackage returns every path inside, each leading with a separator. The
  // separator is the build machine's, so it is made a slash before anything
  // compares an entry with a name written in this file.
  const entries = asar.listPackage(file).map((e) => e.replace(/^[/\\]/, '').split('\\').join('/'));
  // ...and made the machine's again on the way back in, which is the only
  // spelling @electron/asar will look up. On a Mac this changes nothing.
  const inside = (entry) => entry.split('/').join(path.sep);
  const top = [...new Set(entries.map((e) => e.split(/[/\\]/)[0]))].sort();
  console.log(`   ${entries.length} entries, top level: ${top.join(', ')}`);

  const strays = top.filter((t) => !ALLOWED_TOP.has(t));
  if (strays.length) { console.error(`   FAIL  should not be in the app: ${strays.join(', ')}`); bad++; }

  const named = MUST_NOT_SHIP.filter((d) => top.includes(d));
  if (named.length) { console.error(`   FAIL  private or build-only, now shipping: ${named.join(', ')}`); bad++; }

  const missing = MUST_SHIP.filter((f) => !entries.includes(f));
  if (missing.length) { console.error(`   FAIL  the app cannot run without: ${missing.join(', ')}`); bad++; }

  if (!strays.length && !named.length && !missing.length) console.log('   ok    only what it needs to run');

  // Inspect every copy, including nested dependencies. A patched lockfile is
  // insufficient if an older library was left inside the packaged app.
  for (const name of ['js-yaml', 'sharp']) {
    const expected = lock.packages['node_modules/' + name]?.version;
    const copies = entries.filter(e => e.endsWith('node_modules/' + name + '/package.json'));
    if (!expected || !copies.length) { console.error(`   FAIL  missing ${name}`); bad++; }
    for (const entry of copies) {
      const actual = JSON.parse(asar.extractFile(file, inside(entry))).version;
      if (actual !== expected) { console.error(`   FAIL  ${entry}: ${actual}, expected ${expected}`); bad++; }
      else console.log(`   ok    ${name} ${actual}`);
    }
  }
  // Refuse a stale review/release build, and catch extra first-party files.
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  const checkIncluded = directory => {
    for (const item of fs.readdirSync(path.join(ROOT, directory), { withFileTypes: true })) {
      const entry = directory + '/' + item.name;
      if (item.isDirectory()) checkIncluded(entry);
      else if (!entry.endsWith('.map') && !entries.includes(entry)) {
        console.error(`   FAIL  missing packaged source: ${entry}`); bad++;
      }
    }
  };
  checkIncluded('src');
  for (const entry of entries.filter(e => e.startsWith('src/') && !asar.statFile(file, inside(e)).files)) {
    const source = path.join(ROOT, entry);
    if (!fs.existsSync(source) || digest(fs.readFileSync(source)) !== digest(asar.extractFile(file, inside(entry)))) {
      console.error(`   FAIL  packaged source differs: ${entry}`); bad++;
    }
  }
  return entries;
}

if (bad) {
  console.error(`\n${bad} problem${bad > 1 ? 's' : ''}. Not fit to publish.`);
  process.exit(1);
}
console.log(`\n${found.length} bundle${found.length > 1 ? 's' : ''} checked, both boundaries hold.`);
