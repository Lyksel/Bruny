// Run after npm run build. Settings adds, signs in and removes accounts, a new chat and
// the plus of a project choose one, and voice is set up with a button. The CLIs are
// stand-ins on PATH; no real account, sign-in page or download is used.
import assert from 'node:assert/strict';
import { chmod, cp, mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'playwright/test';
import { launchBrowser } from './browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..'), windows = process.platform === 'win32';
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/accounts-ui-')), repo = path.join(base, 'bruny'), bin = path.join(base, 'bin'), accountsRoot = path.join(base, 'accounts'), main = path.join(base, 'claude-main');
for (const folder of [path.join(repo, 'workspace'), bin, main]) await mkdir(folder, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}'); await writeFile(path.join(main, 'signed.json'), '{"email":"me@example.test"}');
async function program(name, script) {
  const code = path.join(bin, `${name}.mjs`), file = path.join(bin, windows ? `${name}.cmd` : name); await writeFile(code, script);
  await writeFile(file, windows ? `@"${process.execPath}" "${code}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${code}" "$@"\n`); await chmod(file, 0o755);
}
await program('claude', `import { readFileSync, writeFileSync } from 'node:fs'; import path from 'node:path';
const file = path.join(process.env.CLAUDE_CONFIG_DIR, 'signed.json');
if (process.argv[3] === 'status') { let value = null; try { value = JSON.parse(readFileSync(file, 'utf8')); } catch {} console.log(JSON.stringify({ loggedIn: !!value, email: value?.email, subscriptionType: value && 'max' })); process.exit(value ? 0 : 1); }
if (process.argv[3] === 'login') { console.log('Open https://signin.example.test/authorize?state=1'); process.stdin.once('data', () => { writeFileSync(file, '{"email":"work@example.test"}'); process.exit(0); }); }`);
await program('codex', `import { createInterface } from 'node:readline'; if (process.argv[2] === 'login') process.exit(0);
createInterface({ input: process.stdin }).on('line', line => { const { id, method } = JSON.parse(line); if (id != null) console.log(JSON.stringify({ id, result: method === 'account/read' ? { account: null } : {} })); });`);
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`; process.env.CLAUDE_CONFIG_DIR = main;
const { createService } = await import('../server.mjs'), { ConversationTranscripts } = await import('../mobile-transcript.mjs');
ConversationTranscripts.prototype.read = async () => ({ supported: true, messages: [], userMessages: 0 });
await cp(path.join(root, 'public/assets'), path.join(root, 'dist/assets'), { recursive: true });
let voiceReady = false, finishVoice; const script = path.join(base, 'voice.py'); await writeFile(script, '');
const service = await createService({ repo, uiDir: path.join(root, 'dist'), accountsRoot, mcpOptions: { home: repo, env: {} }, voiceSetupOptions: { script, ready: async id => id === 'dictation' && voiceReady } });
// No window is opened: the test sees only which page would have been shown.
const opened = []; let cleanBrowser = 'Chrome'; service.sessions.accounts.openPage = async url => { opened.push(url); return cleanBrowser; };
const launched = [];
service.sessions.launch = async session => { launched.push({ account: session.account, home: session.home }); session.status = 'running'; session.process = { write() {}, resize() {}, kill() {} }; service.sessions.changed(session); };
let browser, current;
try {
  browser = await launchBrowser();
  const page = await (await browser.newContext({ viewport: { width: 1000, height: 860 } })).newPage(); page.setDefaultTimeout(12000); current = page;
  const errors = []; page.on('pageerror', error => errors.push(error.message)); const shot = name => page.screenshot({ path: path.join(base, `${name}.png`) });
  await page.goto(service.urls.chats); await page.getByRole('button', { name: 'New chat', exact: true }).first().waitFor();

  // One account: nothing is asked.
  const newChat = async () => { await page.getByRole('button', { name: 'New chat', exact: true }).first().click(); await page.getByRole('button', { name: /^Agent:/ }).click(); await page.getByRole('option', { name: /^Claude/ }).click(); };
  const which = page.getByRole('radiogroup', { name: 'Which account the chat uses' });
  await newChat(); assert.equal(await which.count(), 0); await page.getByRole('button', { name: 'Close', exact: true }).click();

  // Add an account and sign in with the CLI's own page.
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('button', { name: 'Accounts', exact: true }).click();
  const card = name => page.getByRole('article', { name });
  await card('Claude Code: Main account').getByText('Signed in · me@example.test · max').waitFor(); await card('Codex: Main account').getByText('Sign in again').first().waitFor();
  await page.getByRole('button', { name: 'Add a Claude Code account' }).click(); await page.getByLabel('Name').fill('Work'); await page.getByRole('button', { name: 'Add & sign in' }).click();
  const work = card('Claude Code: Work'); await work.getByText('Finish signing in in the new Chrome window.').waitFor(); assert.deepEqual(opened, ['https://signin.example.test/authorize?state=1']); assert.equal(await work.getByRole('link').count(), 0, 'nothing leads to the usual browser'); await work.getByRole('button', { name: 'Open the window again' }).click(); await expect.poll(() => opened.length).toBe(2); assert.equal(opened[1], opened[0]); await shot('sign-in');
  await work.getByLabel('Paste the code the page shows').fill('code-1234'); await work.getByRole('button', { name: 'Send' }).click(); await work.getByText('Signed in · work@example.test · max').waitFor();
  assert.equal((await readdir(main)).length, 1, 'the usual account is untouched');
  // Without a browser for a clean window the link is offered instead.
  cleanBrowser = null; await card('Claude Code: Main account').getByRole('button', { name: /^Sign in/ }).click(); await card('Claude Code: Main account').getByText('Open the sign-in page yourself.').waitFor(); await shot('sign-in-link');
  await card('Claude Code: Main account').getByRole('button', { name: 'Cancel' }).click(); await card('Claude Code: Main account').getByText('Open the sign-in page yourself.').waitFor({ state: 'detached' });

  // Limits come from a chat of that account.
  const id = service.sessions.accounts.list('claude')[1].id, later = Math.floor(Date.now() / 1000) + 7200;
  const first = await service.sessions.create({ agent: 'claude', cwd: repo, name: 'First', account: id, group: 'Bruny' });
  await mkdir(path.join(repo, '.mrmak/claude-status'), { recursive: true }); await writeFile(path.join(repo, `.mrmak/claude-status/${first.id}.json`), JSON.stringify({ at: Date.now(), limitsAt: Date.now(), limits: { five_hour: { used_percentage: 42, resets_at: later }, seven_day: { used_percentage: 91, resets_at: later } } }));
  await page.getByRole('button', { name: 'Check again' }).click(); await work.getByRole('meter', { name: '5 hours used' }).waitFor(); assert.equal(await work.getByRole('meter', { name: 'Week used' }).getAttribute('aria-valuenow'), '91'); await shot('accounts');
  await work.getByRole('button', { name: 'Make default' }).click(); await work.getByText('Default', { exact: true }).waitFor(); await page.getByRole('button', { name: 'Close settings' }).click();

  // New chat and the plus of a project: the default is chosen, another one can be.
  await newChat(); await which.getByRole('radio', { name: /^Work.*5 hours 42% · Week 91% used/ }).waitFor(); assert.equal(await which.getByRole('radio', { name: /^Work/ }).getAttribute('aria-checked'), 'true'); await shot('new-chat');
  await which.getByRole('radio', { name: /^Main account/ }).click(); await page.getByRole('button', { name: 'Open chat' }).click(); await expect.poll(() => launched.length).toBe(2); assert.deepEqual(launched.at(-1), { account: undefined, home: undefined });
  await fetch(`${service.origin}/api/settings`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: '{"defaultAgent":"claude"}' });
  await page.getByRole('button', { name: /New chat in Bruny/ }).first().click(); const question = page.getByRole('dialog', { name: 'Which account?' }); await question.getByRole('radio', { name: /^Work/ }).waitFor(); await expect(question.getByRole('button', { name: /^Start Claude/ })).toBeFocused(); await shot('plus');
  await page.keyboard.press('Enter'); await expect.poll(() => launched.length).toBe(3); assert.deepEqual(launched.at(-1), { account: id, home: path.join(accountsRoot, `claude-${id}`) }); await page.locator('.chat-status').getByText(/· Work/).waitFor();

  // Voice: one click, visible progress, and the button is gone afterwards.
  service.voiceSetup.run = async job => { service.voiceSetup.show(job, 'Downloading the voice model…', 55); await new Promise(resolve => { finishVoice = resolve; }); voiceReady = true; };
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('button', { name: 'Speech', exact: true }).click(); await page.locator('.settings-speech').getByLabel('Agent for King').selectOption('claude'); await expect.poll(() => service.coordinator.agent).toBe('claude'); const voice = page.locator('[data-voice=dictation]');
  await voice.getByRole('button', { name: 'Set up' }).click(); await voice.getByText(/Downloading the voice model… 55%/).waitFor(); assert.equal(await page.locator('[data-voice=read-aloud]').getByRole('button', { name: 'Set up' }).isDisabled(), true); await shot('speech');
  finishVoice(); await voice.getByText('Ready', { exact: true }).waitFor(); assert.equal(await voice.getByRole('button').count(), 0);
  await page.getByRole('button', { name: 'What is missing', exact: true }).click(); await page.locator('[data-voice=read-aloud]').waitFor(); await page.locator('[data-setup=codex]').getByRole('button', { name: 'Sign in under Accounts' }).click(); await page.getByRole('heading', { name: 'Accounts', exact: true }).waitFor();

  // Removing asks first and is refused while a chat uses the account.
  await work.getByRole('button', { name: 'Remove', exact: true }).click(); await work.getByRole('button', { name: 'Remove', exact: true }).click(); await work.getByText(/Close them first/).waitFor();
  for (const session of service.sessions.items.values()) session.status = 'stopped';
  await work.getByRole('button', { name: 'Remove', exact: true }).click(); await work.waitFor({ state: 'detached' }); assert.deepEqual(await readdir(accountsRoot), []);
  await page.setViewportSize({ width: 430, height: 800 }); await shot('narrow'); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, fixture: base }));
} catch (error) { await current?.screenshot({ path: path.join(base, 'failed.png') }).catch(() => {}); console.error(base); throw error; }
finally { for (const session of service.sessions.items.values()) session.process = null; await browser?.close(); await service.close(); }
process.exit(0);
