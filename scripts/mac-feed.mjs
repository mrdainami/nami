// Each Mac runner produces one installer and one update. Validate each
// manifest against its own directory before combining the signed artifacts.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const arches = ['x64', 'arm64'];
const manifest = 'latest-mac.yml';
export function verifyMacFeed(dir, version, targets = arches) {
  const doc = yaml.load(fs.readFileSync(path.join(dir, manifest), 'utf8'));
  const urls = ['zip', 'dmg'].flatMap(ext => targets.map(arch => 'Nami-' + arch + '.' + ext));
  if (!version || doc?.version !== version || !Array.isArray(doc.files) || doc.files.length !== urls.length) {
    throw Error('Incomplete or wrong-version Mac feed in ' + dir);
  }
  const files = urls.map(url => {
    const entry = doc.files.find(f => f.url === url);
    if (!entry) throw Error('Missing ' + url);
    const file = path.join(dir, url);
    const bytes = fs.readFileSync(file);
    const sha512 = createHash('sha512').update(bytes).digest('base64');
    if (!bytes.length || bytes.length !== entry.size || sha512 !== entry.sha512) throw Error('Stale metadata for ' + url);
    if (!fs.statSync(file + '.blockmap').size) throw Error('Empty blockmap for ' + url);
    return { url, sha512, size: bytes.length };
  });
  if (doc.path !== files[0].url || doc.sha512 !== files[0].sha512) throw Error('Wrong top-level ZIP in ' + dir);
  return { version, files, path: doc.path, sha512: doc.sha512, releaseDate: doc.releaseDate };
}

export function mergeMacFeeds(root, out, version) {
  const docs = arches.map(arch => verifyMacFeed(path.join(root, arch), version, [arch]));
  const files = docs.flatMap(d => d.files).sort((a, b) => Number(a.url.endsWith('.dmg')) - Number(b.url.endsWith('.dmg')));
  fs.mkdirSync(out, { recursive: true });
  for (const [i, doc] of docs.entries()) {
    for (const { url } of doc.files) {
      for (const name of [url, url + '.blockmap']) {
        fs.copyFileSync(path.join(root, arches[i], name), path.join(out, name), fs.constants.COPYFILE_EXCL);
      }
    }
  }
  fs.writeFileSync(path.join(out, manifest), yaml.dump({ ...docs[0], files }, { lineWidth: -1 }), { flag: 'wx' });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)));
  if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== 'v' + version) throw Error('Tag and package version disagree');
  mergeMacFeeds('mac', 'release', version);
}
