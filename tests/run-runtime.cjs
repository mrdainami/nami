// Chromium keeps its profile open until Electron exits on Windows. Let a
// separate Node process own cleanup, even when the fixture fails or hangs.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');

if (require.main === module) {
  const electron = require('electron');
  for (const [file, ...args] of [
    ['basic-app-runtime.cjs'],
    ['profile-runtime.cjs'],
    ['native-runtime.cjs', '--images-only'],
    ['terminal-recovery.cjs'],
    ['terminal-recovery.cjs', '--missing-native'],
  ]) {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'nami-runtime-'));
    try {
      execFileSync(electron, [path.join(__dirname, file), ...args], {
        env: { ...process.env, NAMI_FIXTURE_PARENT: parent },
        stdio: 'inherit', timeout: 120000, killSignal: 'SIGKILL',
      });
    } finally {
      fs.rmSync(parent, { recursive: true, force: true, maxRetries: 8 });
    }
  }
}

// Standalone Electron fixtures still create and clean their own directories.
module.exports = function fixture(prefix) {
  const parent = process.env.NAMI_FIXTURE_PARENT;
  const root = fs.mkdtempSync(path.join(parent || os.tmpdir(), prefix));
  return { root, finish(app) {
    try {
      if (!parent) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    } catch (error) {
      console.error(error);
      process.exitCode = 1;
    } finally {
      app.exit(process.exitCode || 0);
    }
  } };
};
