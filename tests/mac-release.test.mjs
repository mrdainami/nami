import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import yaml from 'js-yaml';

const read = file => yaml.load(fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
test('each Mac builds only its native architecture and checks the downloaded copies', () => {
  const config = read('electron-builder.yml');
  assert.deepEqual(config.mac.target, [{ target: 'dmg' }, { target: 'zip' }]);
  const scripts = read('package.json').scripts;
  assert.match(scripts.predist, /fetch-model/);
  assert.match(scripts.dist, /electron-builder --mac --publish never$/);
  assert.match(scripts.postdist, /fix-update-metadata/);
  const workflow = read('.github/workflows/mac.yml');
  assert.ok('pull_request' in workflow.on);
  const job = workflow.jobs.build;
  assert.deepEqual(job.strategy.matrix.include, [
    { arch: 'x64', runner: 'macos-15-intel' }, { arch: 'arm64', runner: 'macos-15' },
  ]);
  const run = job.steps.map(s => s.run || '').join('\n');
  const order = ['process.arch', 'npm ci', 'npm test', 'npm run check:security', 'npm run dist', 'ditto -x', 'hdiutil attach'];
  let last = -1;
  for (const word of order) {
    assert.ok(run.indexOf(word) > last, word);
    last = run.indexOf(word);
  }
  for (const step of job.steps.filter(s => JSON.stringify(s).includes('secrets.'))) {
    assert.equal(step.if, 'inputs.require_signing');
  }
  assert.match(run, /check-bundle/);
  assert.match(run, /stapler validate/);
});

test('one draft follows the verified Mac feed and both signed builds', () => {
  const jobs = read('.github/workflows/release.yml').jobs;
  assert.equal(jobs.mac.with.require_signing, true);
  assert.equal(jobs.windows.with.require_signing, true);
  assert.deepEqual(jobs.draft.needs, ['mac', 'windows']);
  const run = jobs.draft.steps.map(s => s.run || '').join('\n');
  assert.ok(run.includes('mac-feed.mjs'));
  assert.ok(run.indexOf('check-update-metadata.mjs') < run.indexOf('gh release create'));
  assert.match(run, /--draft/);
});

test('both platforms exercise packaged Electron after building', () => {
  for (const platform of ['mac', 'windows']) {
    const steps = read('.github/workflows/' + platform + '.yml').jobs.build.steps;
    const runtime = steps.find(s => s.run?.includes('npm run test:runtime'));
    assert.match(runtime?.run || '', /NAMI_TEST_APP_ROOT/);
    assert.ok(steps.indexOf(runtime) > steps.findIndex(s => s.run?.includes('npm run dist')));
  }
});
