import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { checkMacBundle } from '../scripts/check-bundle-mac.mjs';

function fixture(arch, options = {}) {
  const cpu = options.packages || arch;
  const pty = '@lydell/node-pty-darwin-' + cpu;
  const sharp = '@img/sharp-darwin-' + cpu;
  const vips = '@img/sharp-libvips-darwin-' + cpu;
  const entries = [
    ...['@lydell/node-pty', pty, sharp, vips, 'onnxruntime-node', 'sharp'].map(p => p + '/package.json'),
    ...['pty.node', 'spawn-helper'].map(f => pty + '/prebuilds/darwin-' + cpu + '/' + f),
    sharp + '/lib/sharp-darwin-' + cpu + '-0.35.4.node',
    vips + '/lib/libvips-cpp.8.18.6.dylib',
    ...['onnxruntime_binding.node', 'libonnxruntime.1.21.0.dylib'].map(f => 'onnxruntime-node/bin/napi-v3/darwin/' + arch + '/' + f),
  ].filter(p => !options.omit || !p.includes(options.omit));
  checkMacBundle({
    file: path.resolve('Nami.app/Contents/Resources/app.asar'), arch,
    entries: entries.map(e => 'node_modules/' + e),
    inspect(file, executable) {
      if (executable && options.noExec && file.endsWith('spawn-helper')) throw Error('not executable');
      return options.wrong && file.includes(options.wrong) ? ['arm64'] : options.slices || [arch === 'x64' ? 'x86_64' : 'arm64'];
    },
  });
}

test('matching and universal Mac binaries pass', () => {
  fixture('arm64');
  fixture('x64');
  fixture('x64', { slices: ['arm64', 'x86_64'] });
});
test('Intel installer with ARM-only optional packages fails even when ONNX is Intel', () => {
  assert.throws(() => fixture('x64', { packages: 'arm64' }), /node-pty-darwin-x64/);
});
test('check native slices, package manifests and executable permissions', () => {
  for (const wrong of ['Electron Framework', 'pty.node', 'spawn-helper', 'libvips', 'onnxruntime_binding', 'libonnxruntime', 'sharp-darwin']) {
    assert.throws(() => fixture('x64', { wrong }), /x86_64/);
  }
  assert.throws(() => fixture('arm64', { noExec: true }), /executable/);
  assert.throws(() => fixture('arm64', { omit: 'sharp-darwin-arm64/package.json' }), /sharp-darwin-arm64/);
  assert.throws(() => fixture('arm64', { omit: 'libvips-cpp' }), /libvips/);
});
