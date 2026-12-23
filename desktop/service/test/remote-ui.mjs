// Run after npm run build. New chat offers the other computer, asks about open
// changes and about the same project running on both, and shows the sync state.
// The other computer is a stand-in; no network or account is used.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { expect } from 'playwright/test';
import { launchBrowser } from './browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/remote-ui-')), plain = await mkdtemp(path.join(process.env.TEMP || '/tmp', 'mrmak-plain-'));
await mkdir(path.join(repo, 'workspace')); await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}'); await writeFile(path.join(repo, '.gitignore'), '.mrmak/\n*.png\n');
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.com'); git('add', '-A'); git('commit', '-qm', 'first');
await writeFile(path.join(repo, 'boss.txt'), 'dragon\n'); await writeFile(path.join(repo, '.env'), 'SECRET=1\n');

const service = await createService({ repo, uiDir: path.join(root, 'dist'), mcpOptions: { home: repo, env: {} } });
const { remote, sessions } = service, created = [];
remote.test = async place => ({ host: place.host, user: place.user, system: 'posix', os: 'Linux', git: 'git version 2.47.0', agents: [{ id: 'claude', label: 'Claude Code', version: '2.1.356', signedIn: false }], tmux: 'tmux 3.6', memory: 3900, free: 2100, cores: 4 });
let reachable = true;
remote.status = async place => ({ ...place, reachable, continues: true, agents: reachable ? ['claude'] : [], error: reachable ? null : 'miniserver is not reachable. Check that it is on and connected.' });
remote.sync = async () => ({ state: 'synced', root: '/home/owner/mrmak/game', message: null });
remote.syncSession = async session => remote.mark(session, { state: 'synced', message: null });
sessions.create = async options => {
  created.push(options);
  const session = sessions.make({ id: `chat${created.length}`, name: options.name || 'Chat', agent: options.agent, cwd: options.cwd, group: 'Game', remote: options.remote, sync: options.sync, status: 'running', open: true, pinned: false, hasConversation: false, tabOrder: created.length, createdAt: new Date().toISOString(), cols: 90, rows: 30 });
  sessions.items.set(session.id, session); await sessions.hydrate(session);
  session.process = { write() {}, resize() {}, kill() {}, onExit: callback => { queueMicrotask(() => callback({ exitCode: 0 })); return { dispose() {} }; } };
  sessions.changed(session); return sessions.list().find(item => item.id === session.id);
};
let browser;
try {
  browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 900, height: 760 } });
  page.setDefaultTimeout(8000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const shot = name => page.screenshot({ path: path.join(repo, `${name}.png`) });

  // Set up once in Settings.
  await page.goto(service.urls.workspace);
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.locator('.settings-dialog nav').getByRole('button', { name: 'Computers' }).click();
  const settings = page.locator('.settings-computers'); await settings.scrollIntoViewIfNeeded();
  await settings.getByLabel('Name').fill('Mini server'); await settings.getByLabel('Address').fill('miniserver'); await settings.getByLabel('User there').fill('owner');
  await settings.getByRole('button', { name: 'Test & save' }).click();
  await settings.getByText('Claude is not signed in there.').waitFor();
  assert.match(await settings.locator('.computer-checks').textContent(), /3\.8 GB memory · 4 cores/);
  const card = settings.getByRole('article', { name: 'Mini server' }); await card.getByText('Connected', { exact: true }).waitFor();
  assert.deepEqual(await card.locator('.computer-agents > span:not(.missing)').allTextContents(), ['Claude Code']); await shot('settings');

  // Settings decide the agent of every new chat; choosing another one once does not change that.
  await fetch(`${service.origin}/api/settings`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ defaultAgent: 'claude' }) });
  // Preselected when reachable; uncommitted files are asked about first.
  await page.goto(service.urls.chats);
  const add = page.getByRole('button', { name: 'New chat', exact: true }), dialog = page.locator('.new-chat-dialog');
  const agent = async name => { await dialog.locator('.agent-select').click(); await page.locator('.agent-option', { hasText: name }).click(); };
  await add.click(); await agent('Claude Code');
  const mini = dialog.getByRole('radio', { name: /Mini server/ }), here = dialog.getByRole('radio', { name: /This computer/ }), chosen = item => item.getAttribute('aria-checked');
  await dialog.getByText('Keeps running while this computer is off. Work comes back by itself.').waitFor();
  assert.equal(await chosen(mini), 'true'); await shot('new-chat');
  await dialog.locator('.new-chat-name').fill('Boss fight'); await dialog.getByRole('button', { name: 'Open chat' }).click();
  await dialog.getByText('1 file is not committed yet.').waitFor();
  assert.match(await dialog.locator('.open-question').textContent(), /boss\.txt.*Never committed automatically: \.env/); await shot('commit-question');
  await dialog.getByRole('button', { name: 'Cancel' }).click(); assert.equal(created.length, 0); assert.equal(git('rev-list', '--count', 'HEAD').trim(), '1');
  await dialog.getByRole('button', { name: 'Open chat' }).click(); await dialog.getByRole('checkbox', { name: /Always commit automatically/ }).check();
  await dialog.getByRole('button', { name: 'Commit & start' }).click(); await dialog.waitFor({ state: 'detached' });
  assert.equal(created[0].remote.host, 'miniserver'); assert.equal(git('rev-list', '--count', 'HEAD').trim(), '2');
  await page.locator('.tab-remote', { hasText: 'Mini server' }).waitFor(); await page.locator('.chat-sync', { hasText: 'Mini server · Synced' }).waitFor();

  // The same project here: a warning, not a silent second editor.
  await add.click(); await here.click(); await dialog.getByRole('button', { name: 'Open chat' }).click();
  await dialog.getByText('“Boss fight” is already running on miniserver.').waitFor(); await shot('parallel-warning');
  await dialog.getByRole('button', { name: 'Open that chat' }).click(); await dialog.waitFor({ state: 'detached' }); assert.equal(created.length, 1);
  await add.click(); await here.click(); await dialog.getByRole('button', { name: 'Open chat' }).click();
  await dialog.getByRole('button', { name: 'Start anyway' }).click(); await dialog.waitFor({ state: 'detached' });
  assert.equal(created.length, 2); assert.equal(created[1].remote, undefined);

  // A conflict stays visible until it is dealt with.
  remote.mark(sessions.get('chat1'), { state: 'conflict', message: '1 new commit from mrmak/main conflict with yours. Both versions are kept: merge mrmak/main when you are ready.' });
  await page.locator('.chat-tab-name', { hasText: 'Boss fight' }).click(); await page.locator('.sync-notice').waitFor(); await shot('conflict');

  // Offline, or without Git: the box is off and says why.
  reachable = false; await add.click(); await dialog.getByText(/miniserver is not reachable/).waitFor();
  assert.equal(await mini.isDisabled(), true); assert.equal(await chosen(here), 'true'); await shot('offline');
  reachable = true; await dialog.locator('.new-chat-project > summary').click(); await dialog.getByLabel('Working folder').fill(plain);
  await expect.poll(() => mini.isEnabled()).toBe(true); assert.equal(await chosen(here), 'true');
  // Without Git: size and large data are shown, and nothing is set up before the answer.
  await writeFile(path.join(plain, 'recording.bin'), Buffer.alloc(24 * 1024 * 1024)); await writeFile(path.join(plain, 'app.py'), 'print(1)\n');
  await mini.click(); await dialog.getByText(/This folder has no Git yet/).waitFor(); await dialog.getByRole('button', { name: 'Open chat' }).click();
  await dialog.getByText('This folder is not in Git yet.').waitFor(); await dialog.getByText('2 files · 24 MB').waitFor(); assert.equal(existsSync(path.join(plain, '.git')), false);
  await dialog.getByRole('checkbox', { name: /recording\.bin/ }).uncheck(); await shot('setup'); const before = created.length;
  await dialog.getByRole('button', { name: 'Set up sync & start' }).click(); await dialog.waitFor({ state: 'detached' });
  assert.equal(created.length, before + 1); assert.equal(execFileSync('git', ['-C', plain, 'ls-files'], { encoding: 'utf8' }).trim().split('\n').join(), '.gitignore,app.py');

  // A chat here first asks the other computer; each answer is sent with the next try.
  const files = ['levels/boss.tscn'], details = { kind: 'overlap', host: 'miniserver', total: 1, files, prompt: 'Combine both versions.' };
  let answer = { state: 'offline', message: 'miniserver is not reachable. Check that it is on and connected.' };
  const collected = [];
  const game = remote.key({ host: 'miniserver', user: 'owner', dir: 'mrmak/game', top: repo });
  remote.projects.set(game, { top: repo, host: 'miniserver', user: 'owner', dir: 'mrmak/game', lastAt: new Date().toISOString(), live: ['x'], state: 'synced' });
  remote.entries = () => [remote.projects.get(game)]; remote.collect = async (_, given) => { collected.push(given); return given?.combine ? { state: 'synced', message: '1 commit from miniserver.' } : { ...answer, entry: remote.projects.get(game) }; };
  const startHere = async () => { await add.click(); await here.click(); await dialog.getByRole('button', { name: 'Open chat' }).click(); await dialog.getByRole('button', { name: 'Start anyway' }).click(); };
  await startHere(); await dialog.getByText('The latest work from miniserver could not be collected.').waitFor(); await dialog.getByText(/A chat was still running there, so newer work is likely/).waitFor(); await shot('stale');
  answer = { state: 'blocked', message: '1 new commit changes files you have not committed yet.', details };
  await dialog.getByRole('button', { name: 'Try again' }).click(); await dialog.getByText('miniserver changed files you have not committed yet.').waitFor(); await shot('overlap');
  await dialog.getByRole('button', { name: 'Commit mine & combine' }).click(); await dialog.waitFor({ state: 'detached' }); assert.equal(collected.at(-1).combine, true); assert.match(created.at(-1).sync.message, /1 commit from miniserver/);
  answer = { state: 'conflict', message: '1 new commit conflicts with yours.', details: { ...details, kind: 'conflict' } };
  await startHere(); await dialog.getByText('You and miniserver changed the same lines.').waitFor(); await shot('combine');
  await dialog.getByRole('button', { name: 'Let Claude combine them' }).click(); await dialog.waitFor({ state: 'detached' }); assert.equal(created.at(-1).initialPrompt, 'Combine both versions.'); assert.equal(created.at(-1).agent, 'claude');

  // What was collected in the background is shown for a moment; a conflict stays.
  remote.note(remote.projects.get(game), { news: { text: '3 commits and 2 files from miniserver.', at: new Date().toISOString() } });
  await page.locator('.sync-notice.news', { hasText: '3 commits and 2 files from miniserver.' }).waitFor(); await shot('news');
  await page.goto(service.urls.workspace); await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.locator('.settings-dialog nav').getByRole('button', { name: 'Computers' }).click();
  await card.getByText('Connected · 1 chat running').waitFor(); await card.locator('summary').click();
  assert.match(await card.locator('.computer-projects li').textContent(), /running.*Synced/); await card.scrollIntoViewIfNeeded(); await shot('projects');
  // The plus of a project asks only where to run. The usual computer is chosen, Enter starts.
  await page.goto(service.urls.chats); answer = { state: 'synced', message: null }; const plus = page.locator('.chat-group-add').first(), where = page.getByRole('dialog', { name: 'Where should it run?' });
  await plus.click(); await expect(where.getByRole('radio', { name: /Mini server/ })).toHaveAttribute('aria-checked', 'true'); await shot('where');
  await page.keyboard.press('Escape'); await where.waitFor({ state: 'detached' });
  let count = created.length; await plus.click(); await expect(where.getByRole('button', { name: /^Start / })).toBeFocused(); await page.keyboard.press('Enter');
  const further = async () => { const ask = page.locator('.open-question'), proceed = ask.getByRole('button', { name: 'Start anyway' }); await expect.poll(async () => created.length > count || await proceed.isVisible()).toBe(true); if (created.length === count) await proceed.click(); await expect.poll(() => created.length).toBe(count + 1); };
  await further(); assert.equal(created.at(-1).remote.host, 'miniserver');
  count = created.length; await plus.click(); await where.getByRole('radio', { name: /This computer/ }).click(); await page.keyboard.press('Enter'); await further(); assert.equal(created.at(-1).remote, undefined);
  // Chats shows the state of the computers, and every setting is one click away.
  await page.goto(service.urls.chats); reachable = false; remote.reach.set([...remote.reach.keys()][0], false); remote.note(remote.projects.get(game), {});
  await page.getByRole('button', { name: 'Computers: Offline' }).click(); await page.locator('.settings-dialog').getByRole('article', { name: 'Mini server' }).getByText(/not reachable/).waitFor(); await shot('chats-settings');
  await page.locator('.settings-dialog').getByRole('button', { name: 'Remove' }).click(); await page.getByRole('alertdialog', { name: 'Remove Mini server' }).getByRole('button', { name: 'Remove' }).click();
  await page.locator('.settings-dialog').getByText('Add a computer').waitFor(); await page.getByRole('button', { name: 'Computers: Computers' }).waitFor();
  // Bruny on a computer that stays on, with its own phones. The setup itself is in shared-chats.test.mjs.
  reachable = true; const server = await page.evaluate(async token => (await fetch('/api/computers', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Mini server', host: 'miniserver', user: 'owner' }) })).json(), service.token);
  remote.seen.set('owner@miniserver', { closed: [], chats: [{ id: 'x', dir: 'mrmak/other', name: 'Level idea', project: 'Other game', agent: 'claude' }] });
  const phones = { enabled: true, origin: 'https://mini.tail1234.ts.net:8443', error: '', devices: [], pending: [] }, asked = []; let installed = false;
  const state = () => ({ computer: server.id, name: 'Mini server', step: null, installed, ...(installed && { running: true, update: false, mobile: structuredClone(phones) }) });
  Object.assign(service.alwaysOn, { status: async () => state(), install: async id => { asked.push(id); service.alwaysOn.changed({ step: 'Copying Bruny…' }); await new Promise(resolve => setTimeout(resolve, 900)); installed = true; service.alwaysOn.changed({ step: null }); return state(); },
    mobile: async action => { if (action === 'pair') { setTimeout(() => phones.pending.push({ id: 'p', name: 'My phone', code: '123456', expires: Date.now() + 60000 }), 500); return { url: `${phones.origin}/mobile/#pair=x`, code: '12345678', expires: Date.now() + 300000, qr: 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=' }; } if (action === 'approve') { phones.pending = []; phones.devices = [{ id: 'd', name: 'My phone', connected: true, lastSeen: null }]; } return structuredClone(phones); } });
  await page.goto(service.urls.chats); await page.getByRole('button', { name: /^Settings/ }).first().click(); await page.locator('.settings-dialog nav').getByRole('button', { name: 'Computers' }).click();
  await page.locator('.settings-dialog').getByText('Level idea').waitFor(); await shot('others');
  await page.locator('.settings-dialog nav').getByRole('button', { name: 'Phone' }).click(); const stays = page.getByRole('region', { name: 'When this computer is off' });
  await stays.scrollIntoViewIfNeeded(); await shot('always-on-before'); await stays.getByRole('button', { name: 'Set up on Mini server' }).click(); await stays.getByText('Copying Bruny…').waitFor();
  await stays.getByRole('button', { name: 'Connect another phone' }).click(); assert.deepEqual(asked, [server.id]); await stays.getByText('My phone wants to connect').waitFor(); await stays.getByText('123456').waitFor(); await shot('always-on-confirm');
  await stays.getByRole('button', { name: 'Connect phone', exact: true }).click(); await stays.getByText('Connected now').waitFor(); await stays.scrollIntoViewIfNeeded(); await shot('always-on');
  await stays.getByRole('button', { name: 'Remove Bruny from Mini server' }).click(); await stays.getByRole('alertdialog').getByRole('button', { name: 'Keep' }).click();
  assert.deepEqual(errors, []);
  console.log(`Remote chat UI passed. Screenshots: ${repo}`);
} finally { await browser?.close(); await service.close(); }
