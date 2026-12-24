// King on a small touch screen, against the real service with a stub in place of King's agent.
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
const repo = await mkdtemp(path.join(root, '.cache/mobile-king-ui-'));
await cp(path.resolve(root, process.env.MRMAK_TEST_UI || 'dist'), path.join(repo, 'ui'), { recursive: true });
for (const name of ['bruny.svg', 'bruny-mobile-192.png', 'bruny-mobile-512.png']) await copyFile(path.join(root, 'public/assets', name), path.join(repo, 'ui/assets', name));
await mkdir(path.join(repo, 'workspace/report'), { recursive: true });
await writeFile(path.join(repo, 'workspace/report/plan.md'), '# Boss plan\n\nThree phases.\n');
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'boss-card', title: 'Boss Ideas', folder: 'report', category: 'dev', created: '2026-12-01', steps: [{ name: 'Plan', path: 'plan.md' }] }] }));
const transport = { probe: async () => ({ ready: true, installed: true }), enable: async origin => ({ origin }), disable: async () => {} };
const service = await createService({ repo, uiDir: path.join(repo, 'ui'), mobileOptions: { transport }, mcpOptions: { home: repo, env: {} } });
service.sessions.beginDiscovery = () => {};
const id = randomUUID(), session = service.sessions.make({ id, name: 'Boss Fight with a rather long descriptive name', agent: 'claude', status: 'running', open: true, cols: 100, rows: 28, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), cwd: repo });
session.process = { write() {}, resize() {}, onExit: () => ({ dispose() {} }), kill() {} };
service.sessions.items.set(id, session); await service.sessions.hydrate(session);
service.mobile.transcripts.read = async () => ({ supported: true, messages: [] });

// King's agent: every turn waits until the test releases it.
const { coordinator } = service, turns = [];
coordinator.start = async () => { coordinator.stream ||= { close() {}, turn: prompt => new Promise(resolve => turns.push({ prompt, resolve })) }; };
const turn = async count => { await expect.poll(() => turns.length).toBe(count); return turns[count - 1]; };
let browser, phone;
try {
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true });
  phone = await context.newPage(); phone.setDefaultTimeout(12000); expect.configure({ timeout: 12000 });
  const errors = []; phone.on('pageerror', error => errors.push(error.message));
  const shot = name => phone.screenshot({ path: path.join(repo, `${name}.png`) });
  const fits = async () => assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.mobile-king, .mobile-king *, .mobile-king-card')].every(node => node.getBoundingClientRect().right <= innerWidth + 1)), true, 'nothing leaves the screen sideways');
  await service.mobile.enable();
  await phone.goto((await service.mobile.newPairing()).url);
  await phone.getByRole('button', { name: 'Request connection' }).tap();
  await expect.poll(() => service.mobile.pending.size).toBe(1);
  await service.mobile.approve([...service.mobile.pending.keys()][0]);

  const card = phone.locator('.mobile-king-card'), field = phone.getByLabel('Message King'), send = phone.getByRole('button', { name: 'Send to King' }), state = phone.locator('.mobile-king-state');
  await expect(card).toContainText('Ready'); await fits(); await shot('list'); await card.tap();
  await expect(phone.getByRole('heading', { name: 'King', exact: true })).toBeVisible(); await expect(phone.locator('.mobile-main-nav')).toHaveCount(0);
  await expect(send).toBeDisabled(); await fits(); await shot('empty');
  await phone.getByRole('button', { name: 'Start a chat for' }).tap(); await expect(field).toHaveValue('Start a chat for '); await expect(field).toBeFocused();
  for (const box of await Promise.all([send, phone.getByRole('button', { name: 'Attach images' }), phone.getByRole('button', { name: 'Dictate a message' })].map(item => item.boundingBox()))) assert.ok(box.width >= 40 && box.height >= 40, 'thumb-sized buttons');

  // A message, the running state, and an answer with a button for its chat.
  await field.fill('What is the state of the boss fight?'); await send.tap();
  await expect(field).toHaveValue(''); await expect(state).toContainText('Working'); await expect(phone.locator('.mobile-king .mobile-agent-working')).toBeVisible(); await shot('working');
  const first = await turn(1); assert.match(first.prompt, /comes from the user's phone/);
  await phone.getByRole('button', { name: 'Back to chats' }).tap(); await expect(card).toContainText('Working');
  assert.equal((await coordinator.call('focus_chat', { id })).success, true);
  first.resolve('**The boss fight is ready for you.**\n\n- Phase one is tuned\n- [Notes](/home/someone/notes.md) and [docs](https://example.com)\n\n`a-very-long-file-name-without-any-break-' + 'x'.repeat(80) + '`');
  await expect(card).toContainText('New answer'); await expect(card.locator('p')).toContainText('The boss fight is ready for you. Phase one is tuned'); await shot('new-answer'); await card.tap();
  await expect(phone.locator('.mobile-king strong')).toHaveText('The boss fight is ready for you.'); await expect(state).toContainText('Ready');
  await expect(phone.locator('.mobile-king a')).toHaveCount(1); await fits(); await shot('answer');
  const link = phone.locator('.mobile-king-links button'); assert.ok((await link.boundingBox()).height >= 44); await link.tap();
  await expect(phone.getByRole('heading', { name: /^Boss Fight/ })).toBeVisible(); await phone.getByRole('button', { name: 'Back to chats' }).tap();
  await expect(card).toContainText('Ready'); await card.tap(); await expect(phone.locator('.mobile-king-composer')).toContainText('means Boss Fight');

  // A lost confirmation: the message arrived, is shown once and leaves the field.
  await phone.route('**/mobile/api/king', async route => { if (route.request().method() === 'POST') { await route.fetch(); await route.abort('failed'); } else await route.continue(); });
  await field.fill('Second question'); await send.tap(); await expect(field).toHaveValue('');
  await phone.unroute('**/mobile/api/king'); const second = await turn(2);
  await expect(phone.locator('.mobile-king-asked', { hasText: 'Second question' })).toHaveCount(1);
  // Never arrived: Retry sends the same message.
  await phone.route('**/mobile/api/king', route => route.request().method() === 'POST' ? route.abort('failed') : route.continue());
  await field.fill('Third question'); await send.tap(); await expect(phone.locator('.mobile-king-composer')).toContainText('Retry is safe'); await expect(field).toHaveValue('Third question');
  await phone.unroute('**/mobile/api/king'); await phone.getByRole('button', { name: 'Retry' }).tap(); await expect(field).toHaveValue('');
  await expect(phone.locator('.mobile-king')).toContainText('Waiting for its turn');
  second.resolve('Paragraph.\n\n'.repeat(40) + 'End of the second answer.'); (await turn(3)).resolve('Third answer.');
  await expect(phone.locator('.mobile-king')).toContainText('Third answer.');
  assert.equal([...coordinator.operations.values()].length, 3);

  // The keyboard takes half of the screen: the newest answer and the field stay visible.
  await phone.setViewportSize({ width: 360, height: 330 }); await field.focus();
  await expect(phone.getByText('Third answer.')).toBeInViewport(); await expect(field).toBeInViewport(); await expect(send).toBeInViewport(); await shot('keyboard');
  await phone.setViewportSize({ width: 360, height: 640 });
  await field.fill(Array.from({ length: 30 }, (_, line) => `Line ${line}`).join('\n')); assert.ok((await field.boundingBox()).height <= 640 / 3 + 2); await shot('long-draft');
  await phone.locator('.mobile-king .mobile-messages').evaluate(box => { box.scrollTop = 0; }); await phone.getByRole('button', { name: 'Jump to latest' }).tap(); await expect(phone.getByText('Third answer.')).toBeInViewport();

  // Reopening shows King again with the draft; without a connection it waits.
  await field.fill('A thought for later'); await phone.reload(); await expect(field).toHaveValue('A thought for later'); await expect(phone.getByText('Third answer.')).toBeInViewport();
  await context.setOffline(true); await expect(phone.locator('.mobile-king-composer')).toContainText('Offline'); await expect(send).toBeDisabled(); await expect(state).toContainText('Reconnecting');
  await context.setOffline(false); await expect(send).toBeEnabled();
  await phone.setViewportSize({ width: 320, height: 568 }); await fits(); await shot('narrow');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, fixture: repo }));
} catch (error) { await phone?.screenshot({ path: path.join(repo, 'failure.png') }).catch(() => {}); console.error(`Fixture: ${repo}`); throw error; }
finally { await browser?.close(); session.process = null; await service.close(); }
