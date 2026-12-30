import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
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
      const file = `node_modules/onnxruntime-node/bin/napi-v3/${os}/${cpu}/onnxruntime_binding.node`;
      assert.equal(includes(file), os === platform && cpu === arch, file);
    }
  });
}
