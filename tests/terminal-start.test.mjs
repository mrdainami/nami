import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/renderer/app.js', import.meta.url), 'utf8');
function launch(create, status) {
  const p = { id: 't', kind: 'shell', cwd: '/project', status: 'starting' };
  const S = { panels: [p] };
  const calls = [];
  const ctx = {
    S, shouldPushName: () => false, refreshLaunch() {},
    api: { termCreate: async req => { calls.push(req); return create(); }, termStatus: status },
  };
  vm.runInNewContext(source.slice(source.indexOf('async function startProcess('), source.indexOf('function setAttention(')), ctx);
  return { S, p, calls, start: () => ctx.startProcess(p, 80, 24) };
}

test('a delayed launch is never reported live early or duplicated', async () => {
  const pending = Promise.withResolvers();
  const { p, start, calls } = launch(() => pending.promise);
  const first = start();
  await start();
  assert.equal(p.status, 'starting');
  assert.equal(calls.length, 1);
  pending.resolve({ ok: true });
  await first;
  assert.equal(p.status, 'live');
});
test('failed launch becomes retryable only by explicit action in the same folder', async () => {
  const { p, start, calls } = launch(() => calls.length === 1 ? { ok: false, reason: 'spawn' } : { ok: true });
  await start();
  assert.equal(p.status, 'failed');
  assert.equal(p.startError, 'spawn');
  await start();
  assert.equal(calls.length, 1);
  p.started = false;
  await Promise.all([start(), start()]);
  assert.equal(p.status, 'live');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
});
test('a fast process exit or closed tile wins over a delayed creation reply', async () => {
  for (const close of [false, true]) {
    const { S, p, start } = launch(() => ({ ok: true }));
    const pending = start();
    if (close) S.panels = [];
    else { p.exited = true; p.status = 'exited'; }
    await pending;
    assert.notEqual(p.status, 'live');
  }
});
test('a lost reply reconciles an existing terminal without running another command', async () => {
  for (const state of ['live', 'missing', 'unknown']) {
    const { p, start, calls } = launch(() => { throw Error('lost'); }, async () => {
      if (state === 'unknown') throw Error('offline');
      return state;
    });
    await start();
    assert.equal(p.status, state === 'live' ? 'live' : 'failed');
    if (state !== 'live') assert.equal(p.startError, state === 'missing' ? 'spawn' : 'unknown');
    await start();
    assert.equal(calls.length, 1);
  }
});
test('installer snapshots never contain the command, even before a failed launch resolves', () => {
  for (const status of ['starting', 'failed', 'live', 'exited']) {
    const ctx = { S: { panels: [{ status, oneShot: true, kind: 'run', command: 'install' }] },
      isSessionPanel: () => true, DOC_STEPS: [], ownerIndexes: () => ({}) };
    vm.runInNewContext(source.slice(source.indexOf('function panelSnapshot()'), source.indexOf('function savePanels()')), ctx);
    const [saved] = ctx.panelSnapshot();
    assert.equal(saved.kind, 'shell');
    assert.equal(saved.command, undefined);
  }
});
