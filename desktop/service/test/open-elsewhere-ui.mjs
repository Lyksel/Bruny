// Run after npm run build (MRMAK_TEST_DIST names another build). A chat closed in the window
// that another device still has open is named under the header and in New chat, before anything
// is started, and goes from both as soon as it is closed there. Fake terminals only.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { launchBrowser } from './browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/open-elsewhere-ui-'));
await mkdir(path.join(repo, 'workspace')); await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const service = await createService({ repo, uiDir: process.env.MRMAK_TEST_DIST || path.join(root, 'dist'), mcpOptions: { home: repo, env: {} } });
const { sessions, remote } = service;
service.mobile.paired = () => true;
const add = async (id, name, extra = {}) => {
  const session = sessions.make({ id, name, agent: 'claude', cwd: repo, status: 'running', open: true, pinned: false, hasConversation: false, tabOrder: sessions.items.size, createdAt: new Date().toISOString(), cols: 90, rows: 30, ...extra });
  sessions.items.set(id, session); await sessions.hydrate(session);
  if (session.open) {
    const ended = [];
    session.process = { write() {}, resize() {}, onExit(callback) { ended.push(callback); return { dispose() {} }; }, kill() { session.process = null; session.status = 'stopped'; for (const callback of ended) callback({ exitCode: 0 }); } };
  }
  sessions.changed(session); return session;
};
await add('stays', 'Stays open');
const boss = await add('boss', 'Boss fight'), menu = await add('menu', 'Menu music');
let browser;
try {
  browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 900, height: 760 } });
  page.setDefaultTimeout(20000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(service.urls.chats);
  const main = page.locator('.open-elsewhere:not(.in-dialog)'), dialog = page.locator('.new-chat-dialog'), inDialog = dialog.locator('.open-elsewhere');
  const line = (where, name) => where.locator('.open-elsewhere-chat', { hasText: name });
  await page.getByRole('button', { name: 'Close Boss fight', exact: true }).waitFor();
  assert.equal(await main.count(), 0, 'nothing is shown while every chat is open here');

  // Closed on the phone only: the tab is still here, so there is nothing to say.
  sessions.onPhone('menu'); await service.mobile.closeChat('menu', { surface: 'phone' });
  await page.waitForTimeout(300); assert.equal(await main.count(), 0);
  sessions.openOn('menu', 'phone');

  // Closed here, open on the phone: named at once, with the device, while its terminal runs on.
  sessions.onPhone('boss'); sessions.onPhone('menu');
  await page.getByRole('button', { name: 'Close Boss fight', exact: true }).click();
  await line(main, 'Boss fight').waitFor();
  assert.match(await main.textContent(), /Closed here, still open on your phone/); assert.ok(boss.process);
  await page.screenshot({ path: path.join(repo, 'main.png') });

  // New chat says so before a start, and follows what happens while it is open.
  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  await line(inDialog, 'Boss fight').waitFor(); assert.equal(sessions.items.size, 3);
  sessions.closeOn('menu', 'desktop'); await line(inDialog, 'Menu music').waitFor();
  for (const theme of ['light', 'dark']) {
    await fetch(`${service.origin}/api/settings`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ chatTheme: theme }) });
    await page.waitForTimeout(250); await page.screenshot({ path: path.join(repo, `dialog-${theme}.png`) });
  }
  // Closed on the phone: gone from both places without a reload.
  await service.mobile.closeChat('menu', { surface: 'phone' });
  await line(inDialog, 'Menu music').waitFor({ state: 'detached' }); assert.equal(await line(main, 'Menu music').count(), 0); assert.equal(menu.process, null);
  // Close everywhere ends it and leaves the dialog and what was typed alone.
  await dialog.locator('.new-chat-name').fill('Next idea');
  await inDialog.getByRole('button', { name: 'Close Boss fight everywhere' }).click();
  await inDialog.waitFor({ state: 'detached' }); assert.equal(await main.count(), 0);
  assert.equal(boss.open, false);
  // The agent is asked to quit first, so its terminal ends a moment later.
  for (const end = Date.now() + 15000; boss.process && Date.now() < end;) await page.waitForTimeout(50);
  assert.equal(boss.process, null);
  assert.equal(await dialog.locator('.new-chat-name').inputValue(), 'Next idea');
  await page.keyboard.press('Escape');

  // A chat on another computer names the device that has it, also after a reload.
  const far = await add('far', 'Far away', { open: false, status: 'stopped', stillOn: ['tower'], remote: { host: 'mini', user: 'owner', top: repo, dir: 'mrmak/game', prefix: '', tmux: true } });
  await page.goto(service.urls.chats); await line(main, 'Far away').getByText('still open on tower').waitFor();
  far.stillOn = ['tower', 'your phone']; sessions.changed(far); await main.getByText('still open on tower, your phone').waitFor();
  // Its computer cannot be reached: the line says so and offers nothing twice, until it is done.
  let ended = 0; remote.end = async () => { ended++; };
  await main.getByRole('button', { name: 'Close Far away everywhere' }).click();
  await main.getByText('Closes on mini when it is reached').waitFor(); assert.equal(await main.getByRole('button').count(), 0);
  assert.equal(far.endThere, 'everywhere'); assert.equal(ended, 1);
  far.endThere = undefined; far.stillOn = undefined; sessions.changed(far); await main.waitFor({ state: 'detached' });

  // Opened here again, it is a tab and no longer a notice. Many lines scroll inside the notice.
  sessions.onPhone('stays'); sessions.closeOn('stays', 'desktop'); await line(main, 'Stays open').waitFor();
  sessions.openOn('stays', 'desktop'); await main.waitFor({ state: 'detached' });
  for (let i = 0; i < 6; i++) await add(`many${i}`, `Many ${i}`, { open: false, status: 'stopped', stillOn: ['tower'] });
  await line(main, 'Many 5').waitFor(); assert.ok((await main.boundingBox()).height <= 133);
  await page.setViewportSize({ width: 380, height: 700 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'fits a narrow window');
  await page.screenshot({ path: path.join(repo, 'narrow.png') });
  assert.deepEqual(errors, []);
  console.log(`Open elsewhere UI passed: named under the header and in New chat, live, with Close everywhere. Screenshots: ${repo}`);
} finally {
  await browser?.close();
  for (const session of sessions.items.values()) session.process = null;
  await service.close();
}
