// Run after npm run build. The Chats window shows Workspace itself: the chat and its
// draft stay, files work with the paths the app shell delivers, and Settings holds
// Workspace, MCP and what is missing. Fake PTYs, transcripts and commands only.
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'playwright/test';
import { createService } from '../server.mjs';
import { ConversationTranscripts } from '../mobile-transcript.mjs';
import { launchBrowser } from './browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/one-window-ui-')), repo = path.join(base, 'bruny'), game = path.join(base, 'game'), outside = path.join(base, 'outside');
for (const folder of [path.join(repo, 'workspace/test'), path.join(repo, 'knowledge'), path.join(repo, 'inbox'), game, outside]) await mkdir(folder, { recursive: true });
await writeFile(path.join(repo, 'workspace/test/one.html'), '<h1>A report</h1>');
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'test', folder: 'test', title: 'Test card', category: 'test', created: new Date().toISOString().slice(0, 10), status: 'active', steps: [{ name: 'Report', path: 'one.html' }] }] }));
await writeFile(path.join(repo, 'knowledge/notes.md'), '# Notes\n'); await writeFile(path.join(outside, 'picture.txt'), 'from outside');
await writeFile(path.join(repo, '.mcp.json'), '{"mcpServers":{"bruny-tools":{"url":"https://a.example/mcp"}}}');
await writeFile(path.join(game, '.mcp.json'), '{"mcpServers":{"game-tools":{"url":"https://b.example/mcp"}}}');

const answers = { game: Array.from({ length: 60 }, (_, index) => ({ id: `m${index}`, role: index % 2 ? 'assistant' : 'user', text: `Message ${index}`, at: '2026-10-20T12:00:00Z' })), other: [{ id: 'o1', role: 'assistant', text: 'The other chat', at: '2026-10-20T12:00:00Z' }] };
ConversationTranscripts.prototype.read = async session => ({ supported: true, messages: answers[session.id] || [], userMessages: 1 });
await cp(path.join(root, 'public/assets'), path.join(root, 'dist/assets'), { recursive: true });
const shell = [], service = await createService({ repo, uiDir: path.join(root, 'dist'), native: event => shell.push(event), mcpOptions: { home: repo, env: {} } });
for (const [index, [id, cwd]] of [['game', game], ['other', repo]].entries()) {
  const session = service.sessions.make({ id, name: `Chat ${id}`, agent: 'claude', cwd, status: 'running', open: true, pinned: false, hasConversation: true, tabOrder: index, createdAt: new Date().toISOString(), cols: 90, rows: 30 });
  service.sessions.items.set(id, session); await service.sessions.hydrate(session); session.process = { write() {}, resize() {}, kill() {} };
}
const call = async (route, data) => { const response = await fetch(`${service.origin}/api${route}`, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data && JSON.stringify(data) }); return { http: response.status, ...await response.json() }; };
let browser, current;
try {
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1100, height: 780 } }), page = await context.newPage(); page.setDefaultTimeout(8000);
  current = page; const errors = []; page.on('pageerror', error => errors.push(error.message));
  const shot = name => page.screenshot({ path: path.join(base, `${name}.png`) });
  await page.addInitScript(() => { localStorage.setItem('mrmak.chatView.default', 'conversation'); if (!localStorage.getItem('mrmak.selectedChat')) localStorage.setItem('mrmak.selectedChat', 'game'); });
  let loads = 0; page.on('response', async response => { if (/\/messages/.test(response.url()) && !(await response.json().catch(() => ({ unchanged: true }))).unchanged) loads++; });
  await page.goto(service.urls.chats);
  await page.getByText('Message 59', { exact: true }).waitFor(); await page.getByText('Message 0', { exact: true }).waitFor({ state: 'attached' });
  assert.equal(await page.locator('.workspace-view').count(), 0, 'only the chat is loaded at start');
  assert.equal(await page.locator('.conversation-scroll').evaluate(box => box.scrollHeight - box.scrollTop - box.clientHeight < 5), true, 'older messages keep the newest in view');

  // Without news the conversation is not sent again; a new message still arrives.
  await page.waitForTimeout(500); const loaded = loads; await page.waitForTimeout(4500); assert.equal(loads, loaded, 'an unchanged conversation is not sent again');
  answers.game = [...answers.game, { id: 'new', role: 'assistant', text: 'Fresh answer', at: '2026-10-20T12:01:00Z' }]; await page.getByText('Fresh answer', { exact: true }).waitFor();

  // Workspace opens over the chat; the draft and the chat itself stay.
  const composer = page.getByLabel(/^Message Claude/), open = page.getByRole('button', { name: 'Workspace', exact: true }), back = page.locator('.head-workspace');
  await composer.fill('My unfinished thought'); const node = await composer.elementHandle();
  await open.click(); await page.locator('.workspace-view .entity-card').getByText('Test card').waitFor(); await shot('workspace');
  assert.equal(await page.locator('.chats-main').evaluate(element => element.inert), true); assert.equal(shell.some(event => event.window === 'workspace'), false, 'no second window');
  await page.evaluate(() => { location.hash = '#/test/0'; }); await page.frameLocator('iframe.report-frame').getByRole('heading', { name: 'A report' }).waitFor();

  // Files: a path for the chat, a drop from outside, a move inside, and the shell's results.
  await page.getByRole('button', { name: 'Toggle files', exact: true }).click(); await page.getByRole('treeitem', { name: /^knowledge$/ }).click();
  const notes = page.getByRole('treeitem', { name: /^notes.md/ }); await notes.click(); await page.getByRole('button', { name: 'Close file preview' }).click(); await notes.focus(); await page.getByRole('button', { name: 'Add notes.md to the open chat' }).click(); await page.getByText(/notes\.md added to “Chat game”/).waitFor();
  const drop = async (target, paths) => { const box = await target.boundingBox(); await page.evaluate(detail => window.dispatchEvent(new CustomEvent('mrmak-file-drop', { detail })), { phase: 'drop', paths, x: box.x + box.width / 2, y: box.y + box.height / 2 }); };
  const knowledge = page.getByRole('treeitem', { name: /^knowledge$/ }), inbox = page.getByRole('treeitem', { name: /^inbox$/ });
  await drop(knowledge, [path.join(outside, 'picture.txt')]); await page.getByText('Copied 1 file to knowledge.').waitFor(); assert.equal(await readFile(path.join(repo, 'knowledge/picture.txt'), 'utf8'), 'from outside');
  await drop(knowledge, [path.join(outside, 'picture.txt')]); await page.getByText(/copies renamed/).waitFor(); assert.equal(await readFile(path.join(repo, 'knowledge/picture (2).txt'), 'utf8'), 'from outside');
  await drop(knowledge, [outside]); await page.getByText(/Drop individual files/).waitFor();
  await page.getByRole('treeitem', { name: /^picture \(2\)\.txt/ }).dispatchEvent('dragstart'); await expect.poll(() => shell.some(event => event.type === 'drag-files')).toBe(true);
  await drop(inbox, [path.join(repo, 'knowledge/picture (2).txt')]); await page.getByText('Moved picture (2).txt to inbox.').waitFor(); assert.equal(await readFile(path.join(repo, 'inbox/picture (2).txt'), 'utf8'), 'from outside');
  await assert.rejects(readFile(path.join(repo, 'knowledge/picture (2).txt')));
  assert.equal((await call('/native/result', { name: 'other', detail: {} })).http >= 400, true);
  await shot('workspace-files');

  // The hidden second window loads nothing, but passes on what the shell tells it.
  const second = await context.newPage(); await second.addInitScript(() => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' }); document.hasFocus = () => false; });
  const requests = []; second.on('request', request => { if (/\/api\//.test(request.url())) requests.push(new URL(request.url()).pathname); });
  await second.goto(service.urls.workspace); await second.waitForTimeout(700); assert.deepEqual(requests, []);
  await second.evaluate(file => window.dispatchEvent(new CustomEvent('mrmak-recycle-result', { detail: { path: file, recycled: true } })), path.join(repo, 'knowledge/picture.txt'));
  await page.getByText(/picture\.txt moved to/).waitFor(); await second.close();

  // Back: same chat, same draft, plus the path; typing goes on at once.
  await back.click(); await page.locator('.workspace-view').waitFor({ state: 'detached' });
  assert.equal(await composer.inputValue(), 'My unfinished thought'); assert.equal(await node.evaluate(element => element.isConnected), true); await expect(composer).toBeFocused();
  await page.locator('.conversation-chips').getByText('notes.md').waitFor(); await shot('chat');
  await open.click(); await page.locator('.workspace-view').waitFor(); assert.equal(await page.evaluate(() => location.hash), '#/test/0', 'Workspace reopens where it was');
  // A file an agent shows opens Workspace; choosing a chat returns to it.
  await back.click(); await call('/preview/show', { path: path.join(repo, 'knowledge/notes.md') }); await page.locator('.file-preview').getByRole('heading', { name: 'Notes' }).waitFor();
  await page.keyboard.press('Control+Tab'); await page.locator('.workspace-view').waitFor({ state: 'detached' }); await page.getByText('The other chat').waitFor();

  // Settings: MCP follows the open chat, Workspace has its own page, and setup says what is missing.
  const dialog = page.getByRole('region', { name: 'Settings', exact: true }), section = name => dialog.locator('nav').getByRole('button', { name, exact: true }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await section('MCP');
  await dialog.getByRole('heading', { name: 'bruny-tools' }).waitFor(); assert.equal(await dialog.getByRole('heading', { name: 'game-tools' }).count(), 0); await shot('settings-mcp');
  await page.keyboard.press('Escape'); await page.locator('[data-chat-tab="game"] .chat-tab-select').click(); await page.getByRole('button', { name: 'Settings', exact: true }).click(); await section('MCP');
  await dialog.getByRole('heading', { name: 'game-tools' }).waitFor(); assert.equal(await dialog.getByRole('heading', { name: 'bruny-tools' }).count(), 0);
  await section('Workspace'); await dialog.getByLabel('Workspace theme', { exact: true }).waitFor(); await shot('settings-workspace');
  await page.route('**/api/setup', route => route.fulfill({ json: { checkedAt: new Date().toISOString(), items: [
    { id: 'claude', agent: 'claude', label: 'Claude Code', state: 'ready', note: 'Installed and signed in.' },
    { id: 'antigravity', agent: 'antigravity', label: 'Antigravity', state: 'missing', note: 'The Antigravity app is installed, but its terminal program is missing. Bruny needs the terminal program.', command: 'irm https://example.test/install.ps1 | iex', guide: 'https://example.test/' },
    { id: 'codex', agent: 'codex', label: 'Codex', state: 'sign-in', note: 'Installed, but no account is signed in.', signIn: "& 'codex' login", optional: true }] } }));
  await section('What is missing'); await dialog.locator('[data-setup=antigravity][data-state=missing]').getByText('irm https://example.test/install.ps1 | iex').waitFor();
  assert.deepEqual(await dialog.locator('.setup-item[data-setup]').evaluateAll(items => items.map(item => item.dataset.setup)), ['antigravity', 'codex', 'claude']); await shot('settings-missing');
  await page.keyboard.press('Escape');

  // Settings is a tab: it fills the space below the header, and returns to what was open before.
  const tab = page.getByRole('button', { name: 'Settings', exact: true }), settings = page.locator('.settings-dialog'), gone = () => settings.waitFor({ state: 'detached' });
  await composer.fill('Kept behind Settings'); const kept = await composer.elementHandle();
  await tab.click(); await settings.waitFor(); await expect(tab).toHaveAttribute('aria-current', 'page');
  assert.equal(await page.locator('.desk-scrim, [aria-modal=true]').count(), 0, 'no window over the interface'); assert.equal(await page.locator('.chats-main').evaluate(element => element.inert), true);
  const below = async () => { const [head, box, size] = [await page.locator('.chats-header').boundingBox(), await settings.boundingBox(), page.viewportSize()]; assert.deepEqual([box.x, Math.round(box.y), box.width, Math.round(box.y + box.height)], [0, Math.round(head.y + head.height), size.width, size.height]); };
  await below(); await shot('settings-tab');
  await page.getByRole('button', { name: 'New chat', exact: true }).click(); await page.locator('.new-chat-dialog').waitFor(); await page.keyboard.press('Escape'); await page.locator('.new-chat-dialog').waitFor({ state: 'detached' }); assert.equal(await settings.count(), 1, 'Escape closes the question first');
  await tab.click(); await gone(); await expect(composer).toBeFocused(); assert.equal(await composer.inputValue(), 'Kept behind Settings'); assert.equal(await kept.evaluate(element => element.isConnected), true);
  await open.click(); await page.locator('.workspace-view').waitFor(); await tab.click(); await settings.waitFor(); await expect(back).not.toHaveClass(/active/);
  await page.getByRole('button', { name: 'Close settings', exact: true }).click(); await gone(); assert.equal(await page.locator('.workspace-view').evaluate(element => element.inert), false, 'back in Workspace');
  await tab.click(); await back.click(); await gone(); await expect(page.locator('.workspace-view')).toBeVisible(); await back.click();
  // History and Find lie above the chat, so they leave with it, and both leave Settings.
  await page.getByRole('button', { name: 'History', exact: true }).click(); await page.locator('.chat-history').waitFor(); await tab.click(); await settings.waitFor(); assert.equal(await page.locator('.chat-history').count(), 0);
  await page.getByRole('button', { name: 'Find a chat', exact: true }).click(); await gone(); await page.locator('.chat-switcher').waitFor(); await page.keyboard.press('Escape');
  await tab.click(); await page.keyboard.press('Control+Tab'); await gone(); await page.keyboard.press('Control+Tab');
  await tab.click(); await call('/preview/show', { path: path.join(repo, 'knowledge/notes.md') }); await gone(); await page.locator('.file-preview').waitFor(); await back.click();
  // Every section opens and fits, also in a narrow or low window.
  for (const size of [{ width: 360, height: 640 }, { width: 420, height: 800 }, { width: 700, height: 420 }, { width: 1100, height: 780 }]) {
    await page.setViewportSize(size); await tab.click(); await below(); const names = await settings.locator('nav button').allTextContents(); assert.equal(names.length, 11);
    for (const name of names) {
      await section(name); const current = settings.locator('nav [aria-current=page]'); await expect(current).toHaveText(name); await expect(current).toBeInViewport({ ratio: .98 });
      await expect.poll(() => settings.locator('.settings-scroll').evaluate(element => element.childElementCount > 0 && element.scrollWidth <= element.clientWidth), `${name} fits ${size.width}x${size.height}`).toBe(true);
      await shot(`settings-${size.width}-${name.toLowerCase().replaceAll(' ', '-')}`);
    }
    await tab.click(); await gone();
  }
  // The Workspace window keeps its rail beside Settings.
  const own = await context.newPage(); own.on('pageerror', error => errors.push(error.message)); await own.setViewportSize({ width: 900, height: 640 }); await own.goto(service.urls.workspace);
  const ownTab = own.getByRole('button', { name: 'Settings', exact: true }); await ownTab.click(); await own.locator('.settings-dialog').waitFor(); await expect(ownTab).toHaveAttribute('aria-current', 'page'); await own.screenshot({ path: path.join(base, 'own-window-settings.png') });
  await own.getByRole('button', { name: 'Toggle files', exact: true }).click(); await own.locator('.settings-dialog').waitFor({ state: 'detached' }); await own.locator('.files-panel').waitFor();
  await ownTab.click(); await own.locator('.files-panel').waitFor({ state: 'detached' }); await ownTab.click(); await own.locator('.files-panel').waitFor(); await own.close(); await page.bringToFront();

  // The narrow window the app opens with.
  await page.setViewportSize({ width: 420, height: 800 }); await open.click(); await page.locator('.workspace-view').waitFor(); await page.waitForTimeout(300); await shot('narrow-workspace');
  assert.equal(await page.locator('html').evaluate(element => element.scrollWidth <= innerWidth), true); assert.equal(await back.isVisible(), true);
  if (!await page.locator('.files-panel').isVisible()) await page.getByRole('button', { name: 'Toggle files', exact: true }).click();
  await page.waitForTimeout(300); await shot('narrow-files'); await page.getByRole('treeitem', { name: /^notes.md/ }).click(); await page.locator('.files-panel').waitFor({ state: 'detached' });
  assert.ok((await page.locator('.file-preview').boundingBox()).width > 330, 'a document gets the narrow window'); await shot('narrow-document');
  await back.click(); await page.locator('.workspace-view').waitFor({ state: 'detached' }); await shot('narrow-chat');
  assert.deepEqual(errors, []);
  console.log(`One-window UI passed. Screenshots: ${base}`);
} catch (error) { await current?.screenshot({ path: path.join(base, 'failed.png') }).catch(() => {}); console.error(`Screenshot: ${base}`); throw error;
} finally { await browser?.close(); for (const item of service.sessions.items.values()) item.process = null; await service.close(); }
