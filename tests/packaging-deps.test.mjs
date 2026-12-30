import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import yaml from 'js-yaml';

const require = createRequire(import.meta.url);
const { FileMatcher } = require('app-builder-lib/out/fileMatcher');
const config = yaml.load(fs.readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8'));

// Exercise the builder's matcher, including its handling of negated extglobs
// and partial directory matches. Native dependency files start included.
for (const platform of ['darwin', 'win32']) for (const arch of ['x64', 'arm64']) {
  test(`packaging selects only the ${platform} ${arch} native voice runtime`, () => {
    const root = process.cwd();
    const expand = s => s.replaceAll('${platform}', platform).replaceAll('${arch}', arch);
    const matcher = new FileMatcher(root, root, expand, ['node_modules/**/*', ...config.files]);
    const filter = matcher.createFilter();
    const includes = (file, dir = false) => filter(path.join(root, file), { isDirectory: () => dir });
    assert.ok(includes('src/main', true));
    assert.ok(includes('src/main/main.js'));
    assert.ok(!includes('tests/repo-shape.test.mjs'));
    assert.ok(!includes('src/renderer/vendor/index.js.map'));
    assert.ok(includes('node_modules/@huggingface/transformers/dist/transformers.node.mjs'));
    assert.ok(!includes('node_modules/onnxruntime-web/dist/ort.js'));
    for (const os of ['darwin', 'win32', 'linux']) for (const cpu of ['x64', 'arm64']) {
      const file = `node_modules/onnxruntime-node/bin/napi-v6/${os}/${cpu}/onnxruntime_binding.node`;
      assert.equal(includes(file), os === platform && cpu === arch, file);
    }
  });
}

// Resolve the archive libraries the same way as their callers. The builder
// passes a filename, while node-gyp streams the downloaded headers into tar.
test('the builder and node-gyp can extract files and streamed headers', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nami-archive-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const builder = createRequire(require.resolve('app-builder-lib'))('tar');
  const gyp = createRequire(require.resolve('node-gyp'))('tar');
  const file = path.join(dir, 'fixture.tar.gz');
  fs.writeFileSync(path.join(dir, 'node.h'), 'fixture');
  fs.writeFileSync(path.join(dir, 'other.txt'), 'ignore');
  await builder.create({ cwd: dir, file, gzip: true, portable: true, prefix: 'include' }, ['node.h', 'other.txt']);
  const unpack = path.join(dir, 'unpack');
  fs.mkdirSync(unpack);
  await builder.extract({ file, cwd: unpack, strip: 1 });
  assert.equal(fs.readFileSync(path.join(unpack, 'node.h'), 'utf8'), 'fixture');
  const headers = path.join(dir, 'headers');
  fs.mkdirSync(headers);
  await gyp.extract({ input: fs.createReadStream(file), cwd: headers, strip: 1, filter: name => name.endsWith('.h') });
  assert.deepEqual(fs.readdirSync(headers), ['node.h']);
});

test('the voice installer can extract one native library from a ZIP', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nami-zip-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const Zip = createRequire(require.resolve('onnxruntime-node'))('adm-zip');
  const archive = new Zip();
  archive.addFile('lib/example.dll', Buffer.from('fixture'));
  const zip = new Zip(archive.toBuffer());
  zip.extractEntryTo(zip.getEntry('lib/example.dll'), dir, false, true);
  assert.equal(fs.readFileSync(path.join(dir, 'example.dll'), 'utf8'), 'fixture');
});
