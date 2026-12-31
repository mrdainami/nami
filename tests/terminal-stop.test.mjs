import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { stopTerminal } = require('../src/main/terminal-stop');

function fake(ready = false) {
  const terminal = new EventEmitter();
  const calls = [];
  const agent = { kill: () => calls.push('agent') };
  Object.assign(terminal, {
    pid: 0, _agent: agent, _isReady: ready,
    kill: () => calls.push('public'),
    onExit(fn) { terminal.once('exit', fn); },
  });
  return { terminal, calls };
}
test('a connected silent Windows terminal stops without output', () => {
  const { terminal, calls } = fake();
  terminal.pid = 51;
  stopTerminal(terminal, 'win32', '1.2.0-beta.14');
  assert.deepEqual(calls, ['agent']);
});
test('close before Windows connection runs once at connection or is discarded on exit', () => {
  for (const exited of [true, false]) {
    const { terminal, calls } = fake();
    stopTerminal(terminal, 'win32', '1.2.0-beta.14');
    assert.deepEqual(calls, []);
    if (exited) terminal.emit('exit');
    terminal.pid = 51;
    terminal.emit('ready_datapipe');
    terminal.emit('ready_datapipe');
    assert.deepEqual(calls, exited ? [] : ['agent']);
  }
});
test('other platforms, drivers and terminals with output use the public shutdown path', () => {
  for (const [platform, version, ready] of [['darwin', '1.2.0-beta.14', false], ['win32', 'other', false], ['win32', '1.2.0-beta.14', true]]) {
    const { terminal, calls } = fake(ready);
    stopTerminal(terminal, platform, version);
    assert.deepEqual(calls, ['public']);
  }
});

test('a stalled runtime fixture reports its timeout even when cleanup also fails', () => {
  const { withCleanup } = require('./run-runtime.cjs');
  const timeout = Object.assign(Error('stalled fixture'), { code: 'ETIMEDOUT' });
  const locked = Object.assign(Error('locked folder'), { code: 'EBUSY' });
  assert.throws(() => withCleanup(() => { throw timeout; }, () => { throw locked; }),
    err => err.errors[0] === timeout && err.errors[1] === locked);
  assert.throws(() => withCleanup(() => {}, () => { throw locked; }), err => err === locked);
});
