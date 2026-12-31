// Exercise a real failed tile without launching an agent or using the system clipboard.
const { app, BrowserWindow, clipboard } = require('electron');
const fs = require('node:fs'), path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const load = createRequire(path.join(process.env.NAMI_TEST_APP_ROOT || path.resolve(__dirname, '..'), 'package.json'));
const { root, finish } = require('./run-runtime.cjs')('nami-start-');
const profile = path.join(root, 'profile'), cwd = path.join(root, 'project');
fs.mkdirSync(profile); fs.mkdirSync(cwd);
const shots = process.env.NAMI_RECOVERY_SHOTS;
const native = process.argv.includes('--missing-native');
const sessionDir = path.join(cwd, 'session');
fs.mkdirSync(sessionDir);
// Report readiness without writing to the terminal. A silent child exposes
// Windows drivers that defer shutdown until output arrives.
const script = path.join(root, 'child.cjs');
fs.writeFileSync(script, `
  const fs = require('node:fs');
  if (process.argv[2] === 'talk') console.log('ready');
  fs.writeFileSync('child.pid', String(process.pid));
  process.stdin.on('data', () => fs.writeFileSync('received', 'yes'));
  setTimeout(() => process.exit(2), 45000).unref();
`);
const panel = { kind: 'harness', title: 'Terminal', cwd: sessionDir, program: process.env.npm_node_execpath || 'node',
  args: [script, 'talk'] };
const other = path.join(root, 'second');
fs.mkdirSync(other);
const restored = native
  ? { kind: 'run', oneShot: true, command: 'echo old-installer', cwd: other }
  : { ...panel, cwd: other, args: [script] };
fs.writeFileSync(path.join(profile, 'state.json'), JSON.stringify({
  currentFolder: cwd, windows: [{ folder: cwd }], panelsByFolder: { [cwd]: [panel], [other]: [restored] },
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
async function ready(dir) {
  const file = path.join(dir, 'child.pid');
  await until(() => fs.existsSync(file) && Number(fs.readFileSync(file, 'utf8')) > 0);
  return Number(fs.readFileSync(file, 'utf8'));
}
async function gone(pid, dir) {
  await until(() => {
    try { process.kill(pid, 0); return false; }
    catch (error) { if (error.code !== 'ESRCH') throw error; return true; }
  });
  // A Windows working-directory handle prevents renaming the folder.
  fs.renameSync(dir, dir + '-closed');
  fs.renameSync(dir + '-closed', dir);
}
load('./src/main/main');
const timeout = setTimeout(() => app.exit(1), 90000);
app.whenReady().then(async () => {
  let win, quitting = false;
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
    // The second folder comes from an existing profile. Restoring and closing
    // it must never take over the first folder's session.
    await run(`dainami.newWindow(${JSON.stringify(other)})`);
    const second = BrowserWindow.getAllWindows().find(w => w !== win);
    const runSecond = code => second.webContents.executeJavaScript(code);
    await until(() => !second.webContents.isLoading() && second.webContents.getURL().startsWith('file:'));
    await until(async () => (await runSecond('document.querySelector(".t-status .lbl")?.textContent')) === (native ? 'failed' : 'live'));
    const tileId = 'document.querySelector(".tile").dataset.id';
    const secondId = await runSecond(tileId);
    const status = id => `dainami.termStatus({id:${JSON.stringify(id)}})`;
    const firstStatus = status(await run(tileId));
    if (native) {
      await until(async () => (await runSecond(`dainami.loadPanels(${JSON.stringify(other)})`))[0]?.kind === 'shell');
    } else {
      assert.equal(await runSecond(status(secondId)), 'live');
      assert.equal(await run(status(secondId)), 'unknown');
      assert.equal(await run(firstStatus), 'live');
    }
    const [original] = await run(`dainami.loadPanels(${JSON.stringify(cwd)})`);
    for (const key of ['kind', 'cwd', 'program', 'args']) assert.deepEqual(original[key], panel[key]);
    const firstPid = !native && await ready(sessionDir);
    const secondPid = !native && await ready(other);
    second.destroy();
    await until(async () => (await run(status(secondId))) === 'missing');
    assert.equal(await run(firstStatus), native ? 'missing' : 'live');
    if (!native) {
      await gone(secondPid, other);
      await run(`dainami.termWrite({id:${tileId},data:'check\\r'})`);
      await until(() => fs.existsSync(path.join(sessionDir, 'received')));
    }
    console.log('PASS: ' + (native ? 'saved installer restores as a plain terminal.' : 'closing another project leaves this terminal live.'));
    await run('document.querySelector(".t-close").click()');
    await until(() => run('!document.querySelector(".tile")'));
    if (!native) {
      await until(async () => (await run(firstStatus)) === 'missing');
      await gone(firstPid, sessionDir);
      for (const mode of ['immediate', 'silent', 'silent-again']) {
        const dir = path.join(root, mode);
        fs.mkdirSync(dir);
        const request = { ...panel, args: [script], id: mode, cwd: dir };
        assert.equal((await run(`dainami.termCreate(${JSON.stringify(request)})`)).ok, true);
        if (mode !== 'immediate') await ready(dir);
        await run(`dainami.termKill({id:${JSON.stringify(mode)}})`);
        await until(async () => (await run(status(mode))) === 'missing');
        if (fs.existsSync(path.join(dir, 'child.pid'))) await gone(await ready(dir), dir);
        console.log('PASS: terminal shutdown', mode);
      }
    }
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
    const saved = JSON.parse(fs.readFileSync(path.join(profile, 'settings.json')));
    assert.deepEqual(saved.envKeys, JSON.parse(prefs).envKeys);
    assert.equal(saved.theme, 'glass');
    console.log('PASS: failed tile, live count, safe diagnostics, ' + (native ? 'missing native guidance' : 'keyboard retry') + ' and close.');
    if (!native && process.platform === 'win32') {
      const dir = path.join(root, 'quit');
      fs.mkdirSync(dir);
      const request = { ...panel, args: [script], id: 'quit', cwd: dir };
      assert.equal((await run(`dainami.termCreate(${JSON.stringify(request)})`)).ok, true);
      const pid = await ready(dir);
      app.once('will-quit', event => {
        try {
          assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
          console.log('PASS: silent child exited before Windows quit.');
        } catch (err) { console.error(err); event.preventDefault(); app.exit(1); }
      });
      quitting = true;
      app.quit();
    }
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally {
    if (quitting) return;
    clearTimeout(timeout);
    try { for (const window of BrowserWindow.getAllWindows()) window.destroy(); }
    finally { finish(app); }
  }
});
