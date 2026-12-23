// Optional check against a real second computer, with its real tmux and Claude Code:
//   MRMAK_LIVE=user@host node desktop/service/test/remote-live.mjs
// It uses one short Claude turn of that computer's account and a throwaway project,
// and removes both copies at the end. Other projects there are not touched.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createService } from '../server.mjs';
import { posix } from '../remote-scripts.mjs';

const [user, host] = (process.env.MRMAK_LIVE || '').split('@');
if (!host) { console.log('Set MRMAK_LIVE=user@host to run this check.'); process.exit(0); }
const base = await mkdtemp(path.join(os.tmpdir(), 'mrmak-live-')), repo = path.join(base, 'repo'), project = path.join(base, 'mrmak-live-test');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui')); await mkdir(path.join(repo, '.mrmak'));
await writeFile(path.join(repo, 'ui', 'index.html'), ''); await writeFile(path.join(repo, 'workspace', 'workspace.json'), '{"entities":[]}');
await writeFile(path.join(repo, '.mrmak', 'settings.json'), JSON.stringify({ computers: [{ id: 'live', name: host, host, user }], defaultPlace: 'live' }));
await mkdir(project); await writeFile(path.join(project, '.gitignore'), 'export/\n');
const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' }).trim();
git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.com'); git('add', '-A'); git('commit', '-qm', 'first');
const started = Date.now(), step = text => console.log(`${String(Math.round((Date.now() - started) / 1000)).padStart(3)} s  ${text}`);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (check, message, ms = 40_000) => { for (const end = Date.now() + ms; ;) { const value = await check(); if (value) return value; if (Date.now() > end) throw new Error(`Timed out: ${message}`); await sleep(400); } };
const start = restoreSessions => createService({ repo, uiDir: path.join(repo, 'ui'), restoreSessions });
const open = service => fetch(`${service.origin}/api/sessions`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ agent: 'claude', cwd: project, location: 'live', name: 'Live check', bypass: true, effort: 'medium' }) }).then(response => response.json());
let service = await start(false), chat;
try {
  chat = await open(service); assert.ok(chat.id, chat.error); assert.equal(chat.remote.tmux, true, 'tmux is installed there');
  const screen = async () => (await service.sessions.read(chat.id)).screen;
  await until(async () => /trust|❯/.test(await screen()), 'Claude starts');
  if (process.env.MRMAK_LIVE_SHOW) { await sleep(4000); console.log(await screen()); }
  if (/trust/i.test(await screen())) { assert.match(await screen(), /❯ No, exit/, 'the terminal shows Unicode'); service.sessions.keys(chat.id, '\x1b[B'); await sleep(400); service.sessions.keys(chat.id, '\r'); await until(async () => !/Trust this folder/.test(await screen()), 'the test folder is trusted'); await sleep(2500); }
  step('Claude is open there');
  service.sessions.input(chat.id, 'Run exactly this one shell command in the foreground, then answer only "finished": mkdir -p export && sleep 20 && echo ok > night.txt && echo render > export/result.txt', { coordinator: true, submit: true });
  await until(() => service.sessions.get(chat.id).activity === 'working', 'the turn starts'); await sleep(5000);
  assert.equal(existsSync(path.join(project, 'night.txt')), false);
  await service.close(); step('This computer is "off" in the middle of the turn');

  const remote = service.remote, there = (command, place = { host, user }) => { remote.closed = false; return remote.run(place, command); };
  assert.match(await there(`tmux -S "$HOME/mrmak/.run/tmux" ls`), new RegExp(chat.id)); step('Claude keeps running there');
  await until(async () => /Claude on/.test(await there(`git -C "$HOME"/${posix(chat.remote.dir)} log -1 --format=%s`)), 'it commits on its own', 45_000); step('It finished and committed by itself');
  assert.equal(existsSync(path.join(project, 'night.txt')), false);

  service = await start(true);
  await until(() => existsSync(path.join(project, 'night.txt')) && existsSync(path.join(project, 'export', 'result.txt')), 'the work arrives without a click');
  assert.equal(await readFile(path.join(project, 'export', 'result.txt'), 'utf8'), 'render\n'); assert.equal(git('status', '--porcelain'), ''); step('Back on: commit and ignored file arrived');
  const live = await until(() => { const item = service.sessions.get(chat.id); return item.process && item.completionVersion && item; }, 'the chat returns with its answer');
  assert.equal(live.unread, true); await until(async () => /finished/.test(await screen()), 'the running terminal is shown again'); step('The same chat is connected again');
  const headers = { Authorization: `Bearer ${service.token}` }, { messages } = await (await fetch(`${service.origin}/api/sessions/${chat.id}/messages`, { headers })).json();
  assert.match(messages.at(-1).text, /finished/i);
  await service.sessions.remove(chat.id);
  await until(async () => !(await service.remote.run({ host, user }, `tmux -S "$HOME/mrmak/.run/tmux" ls 2>/dev/null || :`)).includes(chat.id), 'closing the tab ends it there'); step('Closing the tab ended it there');
  console.log('Live remote check passed.');
} catch (error) {
  if (chat?.id) console.log((await service.sessions.read(chat.id).catch(() => ({}))).screen?.slice(-1500));
  process.exitCode = 1; console.error(error);
} finally {
  service.remote.closed = false;
  if (chat?.id && /^mrmak\/mrmak-live-test-[0-9a-f]{8}$/.test(chat.remote.dir)) await service.remote.run({ host, user }, `tmux -S "$HOME/mrmak/.run/tmux" kill-session -t "=mrmak-${chat.id}" 2>/dev/null; rm -rf "$HOME"/${posix(chat.remote.dir)} "$HOME/mrmak/.run/${chat.id}".*; rm -rf "$HOME"/.claude/projects/*${path.posix.basename(chat.remote.dir)}`).catch(error => console.error('Cleanup:', error.message));
  await service.close().catch(() => {});
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
}
process.exit();
