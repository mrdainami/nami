// In the locked Windows driver, kill() queues behind the first output byte.
// A silent process can own a directory forever. Its ConPTY agent can already
// close it once the pipe connects, when the driver assigns the child PID.
function driverVersion() {
  try {
    const path = require('node:path');
    const entry = require.resolve('@lydell/node-pty-win32-' + process.arch);
    return require(path.resolve(path.dirname(entry), '../package.json')).version;
  } catch (_) { return null; }
}

function stopTerminal(pty, platform = process.platform, version = platform === 'win32' && driverVersion()) {
  if (platform !== 'win32' || version !== '1.2.0-beta.14' ||
      pty._isReady !== false || typeof pty._agent?.kill !== 'function') {
    pty.kill();
    return;
  }
  const stopConnected = () => {
    try {
      if (pty._agent.exitCode === undefined) pty._agent.kill();
    } catch (_) { console.error('Could not stop the Windows terminal.'); }
  };
  if (pty.pid > 0) return stopConnected();
  pty.once('ready_datapipe', stopConnected);
  pty.onExit(() => pty.removeListener('ready_datapipe', stopConnected));
}

module.exports = { stopTerminal };
