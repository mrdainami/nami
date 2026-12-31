import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import yaml from 'js-yaml';
import { mergeMacFeeds, verifyMacFeed } from '../scripts/mac-feed.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-feed-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const arch of ['x64', 'arm64']) {
    const dir = path.join(root, arch);
    fs.mkdirSync(dir);
    const files = ['zip', 'dmg'].map(ext => {
      const url = 'Nami-' + arch + '.' + ext;
      fs.writeFileSync(path.join(dir, url), url);
      fs.writeFileSync(path.join(dir, url + '.blockmap'), 'map');
      return { url, size: url.length, sha512: createHash('sha512').update(url).digest('base64') };
    });
    fs.writeFileSync(path.join(dir, 'latest-mac.yml'), yaml.dump({
      version: '1.2.3', files, path: files[0].url, sha512: files[0].sha512, releaseDate: '2026-09-22T00:00:00Z',
    }));
  }
  return root;
}
test('assemble exactly one complete update feed using final bytes', t => {
  const root = fixture(t);
  const out = path.join(root, 'out');
  mergeMacFeeds(root, out, '1.2.3');
  const doc = verifyMacFeed(out, '1.2.3');
  assert.equal(doc.path, 'Nami-x64.zip');
  assert.deepEqual(doc.files.map(f => f.url), ['Nami-x64.zip', 'Nami-arm64.zip', 'Nami-x64.dmg', 'Nami-arm64.dmg']);
  const { parseUpdateInfo, resolveFiles } = createRequire(import.meta.url)('electron-updater/out/providers/Provider');
  const base = new URL('https://updates.example.test/latest-mac.yml');
  const info = parseUpdateInfo(fs.readFileSync(path.join(out, 'latest-mac.yml'), 'utf8'), 'latest-mac.yml', base);
  assert.deepEqual(resolveFiles(info, base).map(f => f.url.pathname), doc.files.map(f => '/' + f.url));
  fs.appendFileSync(path.join(out, doc.path), 'bad');
  assert.throws(() => verifyMacFeed(out, '1.2.3'));
});
for (const [problem, change] of Object.entries({
  version: d => d.version = '1.2.4',
  duplicate: d => d.files[1] = d.files[0],
  missing: d => d.files.pop(),
  extra: d => d.files.push({ ...d.files[0], url: '../other.zip' }),
  checksum: d => d.files[1].sha512 = 'stale',
  top: d => d.path = d.files[1].url,
  blockmap: (_, dir) => fs.unlinkSync(path.join(dir, 'Nami-arm64.zip.blockmap')),
  size: d => d.files[0].size++,
})) test('refuse Mac feed with wrong ' + problem, t => {
  const root = fixture(t);
  const dir = path.join(root, 'arm64');
  const file = path.join(dir, 'latest-mac.yml');
  const doc = yaml.load(fs.readFileSync(file, 'utf8'));
  change(doc, dir);
  fs.writeFileSync(file, yaml.dump(doc));
  assert.throws(() => mergeMacFeeds(root, path.join(root, 'out'), '1.2.3'));
  assert.equal(fs.existsSync(path.join(root, 'out/latest-mac.yml')), false);
});
