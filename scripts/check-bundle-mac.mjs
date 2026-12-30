import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function inspectMachO(file, executable) {
  fs.accessSync(file, executable ? fs.constants.X_OK : fs.constants.R_OK);
  return execFileSync('lipo', ['-archs', file], { encoding: 'utf8' }).trim().split(/\s+/);
}

// Require both the package Electron resolves and the native file the OS loads.
// A valid signature alone says nothing about the CPU a library can run on.
export function checkMacBundle({ file, arch, entries, inspect = inspectMachO }) {
  if (!['arm64', 'x64'].includes(arch)) throw Error('Unknown Mac architecture ' + arch);
  const cpu = arch === 'x64' ? 'x86_64' : arch;
  function check(binary, executable = false) {
    if (!inspect(binary, executable).includes(cpu)) throw Error(binary + ' is missing ' + cpu);
  }
  const contents = path.resolve(file, '../..');
  check(path.join(contents, 'MacOS', path.basename(path.dirname(contents), '.app')), true);
  check(path.join(contents, 'Frameworks/Electron Framework.framework/Versions/A/Electron Framework'));
  const pty = '@lydell/node-pty-darwin-' + arch;
  const sharp = '@img/sharp-darwin-' + arch;
  const vips = '@img/sharp-libvips-darwin-' + arch;
  for (const pkg of ['@lydell/node-pty', pty, 'sharp', sharp, vips, 'onnxruntime-node']) {
    if (!entries.includes('node_modules/' + pkg + '/package.json')) throw Error('Missing ' + pkg);
  }
  function native(dir, pattern, executable) {
    const prefix = 'node_modules/' + dir + '/';
    const hits = entries.filter(e => e.startsWith(prefix) && pattern.test(e.slice(prefix.length)));
    if (hits.length !== 1) throw Error('Expected one ' + pattern + ' in ' + dir);
    check(path.join(file + '.unpacked', hits[0]), executable);
  }
  const prebuild = pty + '/prebuilds/darwin-' + arch;
  native(prebuild, /^pty\.node$/);
  native(prebuild, /^spawn-helper$/, true);
  native(sharp + '/lib', /^sharp-darwin-[^/]+\.node$/);
  native(vips + '/lib', /^libvips-cpp\.[\d.]+\.dylib$/);
  const ort = 'onnxruntime-node/bin/napi-v6/darwin/' + arch;
  native(ort, /^onnxruntime_binding\.node$/);
  native(ort, /^libonnxruntime\.[\d.]+\.dylib$/);
}
