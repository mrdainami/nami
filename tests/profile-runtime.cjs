// Use ordinary user-mode IPC against disposable files. Review mode skips saves.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const load = createRequire(path.join(process.env.NAMI_TEST_APP_ROOT || path.resolve(__dirname, '..'), 'package.json'));
const { root, finish } = require('./run-runtime.cjs')('nami-profile-');
const desk = path.join(root, 'state.json'), prefs = path.join(root, 'settings.json');
const damaged = '{"panelsByFolder":{"saved":[]},';
const saved = { envKeys: { KEEP: 'dummy-key' }, openaiKey: 'dummy-voice', theme: 'paper' };
fs.writeFileSync(desk, damaged);
fs.writeFileSync(prefs, JSON.stringify(saved));
process.argv.push('--user-data', root);
load('./src/main/stt-local').warm = () => {};
load('./src/main/browser-profiles').detectChromiumProfiles = () => [];
load('./src/main/agents-detect').detectAgents = async () => [];
load('./src/main/ping').sendPing = async () => ({ sent: false });
load('./src/main/main');
assert.equal(app.getPath('userData'), root);
app.whenReady().then(async () => {
  try {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    if (wc.isLoading()) await new Promise(resolve => wc.once('did-finish-load', resolve));
    const run = expr => wc.executeJavaScript('dainami.' + expr);
    await new Promise(resolve => setTimeout(resolve, 900));
    assert.equal(fs.readFileSync(desk, 'utf8'), damaged, 'automatic workspace save');
    assert.match(await wc.executeJavaScript('document.querySelector(".toast")?.innerText || ""'), /workspace/i);
    for (const expr of ['themeSet("glass")', 'viewSet("split")', 'keysSet("NEW", "temporary")', 'keysDelete("NEW")']) {
      assert.deepEqual(await run(expr), { ok: true });
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(prefs)), { ...saved, theme: 'glass', view: 'split' });
    assert.equal((await run('keysReveal("KEEP")')).value, 'dummy-key');
    fs.writeFileSync(prefs, damaged);
    for (const expr of ['keysDelete("KEEP")', 'keysSet("NEW","value")', 'themeSet("paper")', 'viewSet("desk")']) {
      assert.equal((await run(expr)).ok, false);
      assert.equal(fs.readFileSync(prefs, 'utf8'), damaged);
    }
    fs.writeFileSync(prefs, JSON.stringify(saved));
    assert.equal((await run('viewSet("split")')).ok, true);
    app.once('will-quit', e => {
      try {
        assert.equal(fs.readFileSync(desk, 'utf8'), damaged, 'quit-time workspace save');
        console.log('PASS: damaged files preserved, repaired settings writable, private preference replies.');
      } catch (error) { console.error(error); e.preventDefault(); app.exit(1); }
    });
    app.quit();
  } catch (e) { console.error(e); process.exitCode = 1; finish(app); }
});
