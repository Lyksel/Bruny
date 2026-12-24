// The phone's Settings is a page like Chats or Workspace: nothing lies over or under it.
// MRMAK_TEST_UI names another build than dist.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { copyFile, cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createService } from '../server.mjs';
import { launchBrowser } from './browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/mobile-settings-ui-'));
await cp(path.resolve(root, process.env.MRMAK_TEST_UI || 'dist'), path.join(repo, 'ui'), { recursive: true });
for (const name of ['bruny.svg', 'bruny-mobile-192.png', 'bruny-mobile-512.png']) await copyFile(path.join(root, 'public/assets', name), path.join(repo, 'ui/assets', name));
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [] }));
const transport = { probe: async () => ({ ready: true, installed: true }), enable: async origin => ({ origin }), disable: async () => {} };
const service = await createService({ repo, uiDir: path.join(repo, 'ui'), mobileOptions: { transport }, mcpOptions: { home: repo, env: {} } });
service.sessions.beginDiscovery = () => {};
const id = randomUUID(), now = new Date().toISOString();
const session = service.sessions.make({ id, name: 'Boss Fight', agent: 'claude', status: 'running', open: true, cols: 100, rows: 28, createdAt: now, updatedAt: now });
session.process = { write() {}, resize() {}, onExit: () => ({ dispose() {} }), kill() {} };
service.sessions.items.set(id, session); await service.sessions.hydrate(session);
service.mobile.transcripts.read = async () => ({ supported: true, messages: [] });
service.mobile.accounts.overview = async () => ['Private', 'Work'].map((name, index) => ({ id: name, agent: 'claude', name, main: !index, state: 'ready', limits: [{ label: '5 hours', used: 42, resetsAt: '2100-01-01T00:00:00Z' }, { label: 'Week', used: 93, resetsAt: null }] }));
let browser, phone;
try {
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  phone = await context.newPage(); phone.setDefaultTimeout(12000); expect.configure({ timeout: 12000 });
  const errors = []; phone.on('pageerror', error => errors.push(error.message));
  await service.mobile.enable();
  await phone.goto((await service.mobile.newPairing()).url);
  await phone.getByRole('button', { name: 'Request connection' }).tap();
  await expect.poll(() => service.mobile.pending.size).toBe(1);
  await service.mobile.approve([...service.mobile.pending.keys()][0]);

  const page = phone.getByRole('main', { name: 'Phone settings' }), gear = phone.getByRole('button', { name: 'Phone settings' });
  const heading = name => phone.getByRole('heading', { name, exact: true }), chats = phone.locator('.mobile-chat-list'), nav = phone.locator('.mobile-main-nav');
  const activeTabs = () => nav.locator('button.active').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')));
  // It fills everything between the header and the sections, and no other page shows.
  const alone = async () => {
    await expect(page).toBeVisible(); await expect(heading('Settings')).toBeVisible(); await expect(chats).toHaveCount(0);
    assert.deepEqual(await activeTabs(), ['Phone settings']);
    const [box, header, tabs] = await Promise.all([page, phone.locator('.mobile-header'), nav].map(item => item.boundingBox()));
    assert.ok(Math.abs(box.y - header.y - header.height) <= 1 && Math.abs(box.y + box.height - tabs.y) <= 1, 'Settings fills the page');
    assert.equal(await phone.evaluate(() => [...document.querySelectorAll('.mobile-persistent-view')].every(view => getComputedStyle(view).visibility === 'hidden')), true);
    assert.equal(await phone.evaluate(() => [...document.querySelectorAll('.mobile-settings, .mobile-settings *')].every(node => node.getBoundingClientRect().right <= innerWidth + 1)), true, 'Nothing is wider than the phone');
  };

  await expect(chats).toBeVisible(); await gear.tap(); await alone();
  await expect(phone.getByRole('meter', { name: 'Week used' })).toHaveCount(2);
  await phone.screenshot({ path: path.join(repo, 'settings.png') });
  await page.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(phone.getByRole('button', { name: 'Disconnect this phone' })).toBeInViewport({ ratio: 1 });
  await phone.screenshot({ path: path.join(repo, 'settings-end.png') });
  // Every section leaves it, a second tap returns, and so does the back gesture (Esc here).
  await phone.getByRole('button', { name: 'Results', exact: true }).tap(); await expect(page).toHaveCount(0); await expect(heading('Settings')).toHaveCount(0);
  await phone.getByRole('button', { name: 'History', exact: true }).tap(); await expect(heading('History')).toBeVisible();
  await gear.tap(); await alone(); await gear.tap(); await expect(heading('History')).toBeVisible();
  await phone.getByRole('button', { name: 'Chats', exact: true }).tap(); await expect(heading('Chats')).toBeVisible();
  await phone.locator('.mobile-limits-strip').tap(); await alone();
  await phone.keyboard.press('Escape'); await expect(heading('Chats')).toBeVisible();

  // From a chat, back leads to that chat with its draft, also after a reload.
  await phone.getByRole('button', { name: /Boss Fight/ }).tap();
  const draft = phone.locator('.mobile-composer textarea'); await draft.fill('A thought to keep');
  await gear.tap(); await alone(); await phone.screenshot({ path: path.join(repo, 'settings-from-chat.png') });
  await phone.keyboard.press('Escape'); await expect(heading('Boss Fight')).toBeVisible(); await expect(draft).toHaveValue('A thought to keep');
  await gear.tap(); await phone.reload(); await alone();
  await phone.getByRole('button', { name: 'Leave settings' }).tap(); await expect(heading('Boss Fight')).toBeVisible(); await expect(draft).toHaveValue('A thought to keep');
  // A small phone.
  await phone.setViewportSize({ width: 320, height: 568 }); await gear.tap(); await alone(); await phone.screenshot({ path: path.join(repo, 'settings-small.png') });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, fixture: repo }));
} catch (error) { if (phone) await phone.screenshot({ path: path.join(repo, 'failure.png') }).catch(() => {}); console.error(`Fixture: ${repo}`); throw error; }
finally { await browser?.close(); await service.close(); }
