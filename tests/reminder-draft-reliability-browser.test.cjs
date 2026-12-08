// Actual reminder panel, index worker bootstrap and service worker, with only
// localhost assets and synthetic RPCs. No hosted accounts or records are used.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { chromium } = require('playwright');

function installFixture() {
  sessionStorage.fixtureLoads = String(Number(sessionStorage.fixtureLoads || 0) + 1);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    sessionStorage.fixtureControllerChanges = String(Number(sessionStorage.fixtureControllerChanges || 0) + 1);
  });
  window.fixtureWrites = [];
  window.fixtureHoldSave = false;
  const client = {
    async rpc(name, args) {
      const entry = { name, args: structuredClone(args) };
      fixtureWrites.push(entry);
      if (fixtureHoldSave) await new Promise(resolve => { window.fixtureReleaseSave = resolve; });
      return { data: 'b1111111-1111-4111-8111-111111111111', error: null };
    },
    from() { throw Error('Unexpected table access in the new-reminder fixture'); }
  };
  window.fixturePanel = AkatsukiBroadcastPanel(client, {
    app: 'akatsuki', owner: 'fixture-owner', reminderWorkspace: true,
    hideLauncher: true, isCurrent: () => true
  }).mount(false);
  document.getElementById('new').onclick = () => fixturePanel.openNew();
}

test('worker replacement preserves an open reminder draft and an in-flight save until user navigation', { timeout: 90000 }, async () => {
  const root = path.join(__dirname, '..');
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const bootstrap = index.match(/<script>\s*(if \('serviceWorker' in navigator[\s\S]*?)<\/script>/)[1];
  const worker = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const panel = fs.readFileSync(path.join(root, 'js/akatsuki-broadcast-panel.js'), 'utf8');
  let revision = 1;
  const scope = '/Akatsuki/';
  const html = '<!doctype html><html><head><meta charset="utf-8">' +
    '<script src="./js/config.js"></script><script>' + bootstrap + '</script>' +
    '<script src="./js/akatsuki-broadcast-panel.js"></script></head><body>' +
    '<h1>Local reminder fixture</h1><button id="new">New fixture reminder</button>' +
    '<script>(' + installFixture.toString() + ')();</script></body></html>';
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost');
    res.setHeader('Cache-Control', 'no-store');
    if (u.pathname === scope + 'sw.js') {
      res.setHeader('Content-Type', 'application/javascript');
      // A comment changes only the fixture worker's revision, not its behavior.
      return res.end(worker + '\n// Fixture revision ' + revision + '\n');
    }
    if (u.pathname === scope + 'js/config.js') {
      res.setHeader('Content-Type', 'application/javascript');
      return res.end('window.AKATSUKI_BUILD="reminder-fixture-' + revision + '";');
    }
    if (u.pathname === scope + 'js/akatsuki-broadcast-panel.js') {
      res.setHeader('Content-Type', 'application/javascript');
      return res.end(panel);
    }
    if (u.pathname === scope || u.pathname === scope + 'index.html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end(html);
    }
    res.statusCode = 404;
    res.end('Optional fixture asset unavailable');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
    const context = await browser.newContext({ serviceWorkers: 'allow', timezoneId: 'Asia/Tokyo' });
    const page = await context.newPage(), errors = [], external = [];
    page.setDefaultTimeout(10000);
    context.on('request', request => { if (!request.url().startsWith(origin + '/')) external.push(request.url()); });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + scope);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, {}, { timeout: 25000 });
    // Exercise an already controlled document, where the previous bootstrap
    // used to reload automatically on the next worker replacement.
    await page.reload();
    const loads = await page.evaluate(() => Number(sessionStorage.fixtureLoads));
    const sheet = page.locator('[data-akatsuki-broadcast-panel] .sheet');
    const title = sheet.getByLabel('Title', { exact: true });
    const save = sheet.getByRole('button', { name: 'Save reminder', exact: true });
    await page.getByRole('button', { name: 'New fixture reminder', exact: true }).click();
    await title.fill('Retain this reminder draft');
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await save.click();
    await sheet.getByText('Offline — reconnect before saving. Your reminder draft is retained.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => fixtureWrites.length), 0);
    await context.setOffline(false);
    await page.waitForFunction(() => navigator.onLine);
    assert.equal(await title.inputValue(), 'Retain this reminder draft');
    assert.equal(await page.evaluate(() => fixtureWrites.length), 0, 'reconnection does not send a save');

    async function replaceWorker() {
      const before = await page.evaluate(() => Number(sessionStorage.fixtureControllerChanges || 0));
      revision++;
      await page.evaluate(async () => { const registration = await navigator.serviceWorker.getRegistration(); await registration.update(); });
      await page.waitForFunction(value => Number(sessionStorage.fixtureControllerChanges || 0) > value, before, { timeout: 25000 });
      // Let page listeners and the next paint run before checking continuity.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.evaluate(() => Number(sessionStorage.fixtureLoads)), loads, 'worker activation must not navigate the active document');
      assert.equal(await page.evaluate(() => AKATSUKI_BUILD), 'reminder-fixture-1', 'the open document keeps its loaded application code');
    }

    await replaceWorker();
    assert.equal(await title.inputValue(), 'Retain this reminder draft');
    assert.equal(await save.isEnabled(), true);
    assert.equal(await page.evaluate(() => fixtureWrites.length), 0);
    await page.evaluate(() => { fixtureHoldSave = true; });
    await save.click();
    await page.waitForFunction(() => fixtureWrites.length === 1 && typeof fixtureReleaseSave === 'function');
    const submitted = await page.evaluate(() => fixtureWrites[0]);
    assert.equal(submitted.name, 'akatsuki_broadcast_create');
    assert.equal(submitted.args.p_title, 'Retain this reminder draft');
    assert.match(submitted.args.p_request_id, /^[0-9a-f-]{36}$/i);
    assert.equal(await title.isDisabled(), true);
    await replaceWorker();
    assert.equal(await title.inputValue(), 'Retain this reminder draft');
    assert.equal(await title.isDisabled(), true);
    assert.deepEqual(await page.evaluate(() => fixtureWrites), [submitted], 'worker replacement cannot replay or replace a pending request');
    await page.evaluate(() => fixtureReleaseSave());
    await sheet.getByRole('heading', { name: 'Reminder saved', exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => fixtureWrites), [submitted]);
    await sheet.getByRole('button', { name: 'Close', exact: true }).click();
    await page.reload();
    assert.equal(await page.evaluate(() => Number(sessionStorage.fixtureLoads)), loads + 1);
    assert.equal(await page.evaluate(() => AKATSUKI_BUILD), 'reminder-fixture-3', 'explicit navigation adopts the current application build');
    assert.equal(await sheet.count(), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
