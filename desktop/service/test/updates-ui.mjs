// Runs the real start of the app without its shell: a clone of the source, a push from
// somewhere else, "Check now", "Restart now", and the window that loads the new version.
// It builds by itself, so npm run build is not needed before.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { desktopAuth, launchBrowser } from './browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const folder = await realpath(await mkdtemp(path.join(os.tmpdir(), 'bruny-updates-ui-'))), repo = path.join(folder, 'bruny'), other = path.join(folder, 'other'), origin = path.join(folder, 'origin.git');
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const links = [];
let child, browser;
try {
  await mkdir(repo);
  for (const name of ['index.html', 'vite.config.ts', 'tsconfig.json', 'package.json', 'package-lock.json', 'src', 'public/assets', 'public/fonts', 'desktop/service', 'workspace/_shared/report.css', '.gitignore']) await cp(path.join(root, name), path.join(repo, name), { recursive: true, filter: file => !/[\\/](node_modules|test|\.cache)$/.test(file) });
  await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
  git(repo, 'init', '-q', '-b', 'main'); git(repo, 'config', 'user.name', 'Test'); git(repo, 'config', 'user.email', 'test@example.com'); git(repo, 'config', 'core.autocrlf', 'false');
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'First');
  git(folder, 'clone', '-q', '--bare', repo, origin); git(repo, 'remote', 'add', 'origin', origin); git(repo, 'fetch', '-q', 'origin'); git(repo, 'branch', '-q', '-u', 'origin/main');
  git(folder, 'clone', '-q', origin, other);
  for (const name of ['node_modules', 'desktop/service/node_modules']) { await symlink(path.join(root, name), path.join(repo, name), 'junction'); links.push(path.join(repo, name)); }

  const env = { ...process.env, MRMAK_PARENT_PID: String(process.pid) };
  child = spawn(process.execPath, [path.join(root, 'desktop/service/main.mjs'), '--repo', repo, '--ui', path.join(root, 'dist')], { cwd: repo, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let log = '', readies = 0; child.stderr.on('data', data => { log += data; });
  const ended = new Promise(resolve => child.once('exit', resolve));
  const ready = await new Promise((resolve, reject) => { ended.then(() => reject(new Error(log))); createInterface({ input: child.stdout }).on('line', line => { const event = JSON.parse(line); if (event.type === 'ready') { readies++; resolve(event); } }); });
  browser = await launchBrowser(); const context = await browser.newContext({ viewport: { width: 1000, height: 760 } }); await desktopAuth(context, ready.chats);
  const page = await context.newPage(); page.setDefaultTimeout(25_000); const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(ready.chats);
  await page.getByRole('heading', { name: 'Hi, I am Bruny.' }).waitFor();
  const settings = page.getByRole('button', { name: 'Settings', exact: true }), section = page.locator('.settings-dialog');
  await settings.click(); await section.getByRole('button', { name: 'Updates', exact: true }).click(); await section.getByText('You have the newest version.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Restart now' }).count(), 0);

  // Somebody pushes a new version from another computer.
  const view = path.join(other, 'src/desktop/Chats.tsx'); const text = await readFile(view, 'utf8'); assert.ok(text.includes('Hi, I am Bruny.'));
  await writeFile(view, text.replace('Hi, I am Bruny.', 'Hello from the new version.')); git(other, 'commit', '-qam', 'Second'); git(other, 'push', '-q');
  await section.getByRole('button', { name: 'Check now' }).click(); await page.getByText('A new version of Bruny is ready').waitFor();
  assert.equal(git(repo, 'log', '-1', '--format=%s').trim(), 'Second');
  await page.screenshot({ path: path.join(os.tmpdir(), 'bruny-update-ready.png') });
  await settings.click(); await page.getByRole('heading', { name: 'Hi, I am Bruny.' }).waitFor();
  const before = page.url(); await page.locator('section[aria-label="Update"]').getByRole('button', { name: 'Restart now' }).click();
  await page.getByRole('heading', { name: 'Hello from the new version.' }).waitFor();
  assert.equal(page.url(), before); assert.equal(readies, 1, 'the windows are opened only once');
  assert.equal(await page.getByText('A new version of Bruny is ready').count(), 0);

  // A push that cannot be built changes nothing that runs, and says why.
  await writeFile(view, `${text}\nconst broken = ;\n`); git(other, 'commit', '-qam', 'Broken'); git(other, 'push', '-q');
  await settings.click(); await section.getByRole('button', { name: 'Updates', exact: true }).click(); await section.getByRole('button', { name: 'Check now' }).click();
  await section.getByText('The newest version cannot run.').waitFor(); await section.locator('.update-problem').waitFor();
  assert.match(await section.locator('.update-problem').textContent(), /Chats\.tsx/);
  assert.doesNotMatch(await section.locator('.update-problem').textContent(), /\[\d+m/, 'no colour codes of the terminal');
  await page.screenshot({ path: path.join(os.tmpdir(), 'bruny-update-broken.png') });
  await settings.click(); await page.getByRole('heading', { name: 'Hello from the new version.' }).waitFor();
  assert.deepEqual(errors, []);
  child.stdin.write('quit\n'); assert.equal(await ended, 0, log);
  console.log('Updates passed: start from the folder, pull, notice, restart in the open window, and a broken version that changes nothing.');
} finally {
  await browser?.close(); child?.kill();
  for (const link of links) await unlink(link).catch(() => {});
  await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
}
