// Exercise a real failed tile without launching an agent or using the system clipboard.
const { app, BrowserWindow, clipboard } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const load = createRequire(path.join(process.env.NAMI_TEST_APP_ROOT || path.resolve(__dirname, '..'), 'package.json'));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nami-start-'));
const profile = path.join(root, 'profile'), cwd = path.join(root, 'project');
fs.mkdirSync(profile); fs.mkdirSync(cwd);
const shots = process.env.NAMI_RECOVERY_SHOTS;
const native = process.argv.includes('--missing-native');
const sessionDir = path.join(cwd, 'session');
fs.mkdirSync(sessionDir);
const panel = { kind: 'harness', title: 'Terminal', cwd: sessionDir, program: process.env.npm_node_execpath || 'node',
  args: ['-e', 'process.stdin.resume()'] };
fs.writeFileSync(path.join(profile, 'state.json'), JSON.stringify({
  currentFolder: cwd, windows: [{ folder: cwd }], panelsByFolder: { [cwd]: [panel] },
}));
const prefs = JSON.stringify({ envKeys: { TEST_KEY: 'fixture-only' }, theme: 'glass' });
fs.writeFileSync(path.join(profile, 'settings.json'), prefs);
process.argv.push('--review', '--user-data', profile);
app.getVersion = () => load('./package.json').version;
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
load('./src/main/stt-local').warm = () => {};
load('./src/main/browser-profiles').detectChromiumProfiles = () => [];
let copied, attempts = 0;
clipboard.writeText = value => { copied = value; };
load('./src/main/agents-detect').detectAgents = async () => [
  { id: 'opencode', name: 'OpenCode', found: false, sub: 'Fixture', install: 'echo fixture' },
];
const pty = load('@lydell/node-pty');
if (native) require.cache[load.resolve('@lydell/node-pty')].exports = null;
else {
  const spawn = pty.spawn;
  pty.spawn = (...args) => {
    if (++attempts === 1) throw Error('fixture-only ' + root);
    return spawn(...args);
  };
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn) {
  for (let i = 0; i < 150; ++i) { if (await fn()) return; await pause(60); }
  throw Error('Timed out waiting for ' + fn);
}
load('./src/main/main');
const timeout = setTimeout(() => app.exit(1), 90000);
app.whenReady().then(async () => {
  let win;
  try {
    await until(() => (win = BrowserWindow.getAllWindows()[0]) && !win.webContents.isLoading() && win.webContents.getURL().startsWith('file:'));
    const wc = win.webContents;
    const run = code => wc.executeJavaScript(code);
    await until(() => run('document.querySelector(".t-status .lbl")?.textContent === "failed"'));
    assert.equal(await run('getComputedStyle(document.querySelector("#live-badge")).display'), 'none');
    assert.equal(await run('document.querySelector(".nav-card").innerText.toLowerCase().includes("failed")'), true);
    assert.equal(await run('!!document.querySelector(".launch-retry")'), !native);
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      for (const theme of ['glass', 'operator', 'paper', 'graphite', 'soft', 'dusk']) {
        await run(`document.querySelector('#btn-theme').click();document.querySelector('[data-theme-id="${theme}"]').click();document.querySelector('#btn-theme').click()`);
        for (const width of [1280, 840]) for (const zoom of [1, 1.5, 1.75]) {
          win.setSize(width, 780);
          wc.setZoomFactor(zoom);
          await pause(300);
          const box = await run(`(() => {
            const el = document.querySelector('.launch-error');
            const {x,y,width,height} = el.getBoundingClientRect();
            return {x,y,width,height, overflow:el.scrollWidth > el.clientWidth+1, theme:document.body.dataset.theme || 'paper'};
          })()`);
          assert.equal(box.theme, theme);
          assert.equal(box.overflow, false);
          const img = await wc.capturePage();
          fs.writeFileSync(path.join(shots, [theme, width, zoom].join('-') + '.png'), img.toPNG());
        }
      }
      wc.setZoomFactor(1);
    }
    await run('document.querySelector(".launch-copy").click()');
    await until(() => copied);
    assert.equal(copied, ['Nami ' + app.getVersion(), process.platform, process.arch, native ? 'native' : 'spawn'].join(' · '));
    if (!native) {
      // A disconnected disk between attempts must never redirect an agent to home.
      fs.rmdirSync(sessionDir);
      await run('document.querySelector(".launch-retry").click()');
      await until(() => run('["live", "failed"].includes(document.querySelector(".t-status .lbl")?.textContent)'));
      assert.equal(attempts, 1, 'no process should start outside the requested folder');
      fs.mkdirSync(sessionDir);
      win.focus(); wc.focus();
      await run('document.querySelector(".launch-retry").focus()');
      await until(() => run('document.activeElement.matches(".launch-retry")'));
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
      wc.sendInputEvent({ type: 'char', keyCode: '\r' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
      await until(() => run('document.querySelector(".t-status .lbl")?.textContent === "live"'));
      assert.equal(attempts, 2);
      assert.equal(await run('!!document.querySelector(".launch-error")'), false);
    }
    await run('document.querySelector(".t-close").click()');
    await until(() => run('!document.querySelector(".tile")'));
    if (native && process.platform === 'darwin') {
      await run('document.querySelector("#btn-new").click()');
      await until(() => run('!!document.querySelector(".add-card")'));
      await run('document.querySelector(".add-card").click(); document.querySelector("#su-run").click()');
      await until(() => run('!!document.querySelector(".launch-error")'));
      assert.equal(await run('document.querySelector(".t-status .lbl").textContent'), 'failed');
      assert.equal(await run('getComputedStyle(document.querySelector("#live-badge")).display'), 'none');
      assert.match(await run('document.querySelector(".launch-error").innerText'), /latest Nami build/);
      await until(() => {
        const saved = JSON.parse(fs.readFileSync(path.join(profile, 'state.json')));
        return saved.panelsByFolder[cwd]?.[0]?.kind === 'shell' && !JSON.stringify(saved).includes('echo fixture');
      });
      console.log('PASS: unavailable terminal leaves the installer failed and never saves its command.');
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(profile, 'settings.json'))).envKeys, JSON.parse(prefs).envKeys);
    console.log('PASS: failed tile, live count, safe diagnostics, ' + (native ? 'missing native guidance' : 'keyboard retry') + ' and close.');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally {
    clearTimeout(timeout);
    win?.destroy();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    app.exit(process.exitCode || 0);
  }
});
