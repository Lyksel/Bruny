// One list of chats for all of the owner's devices: two services that use the same other
// computer, and the service that runs on that computer itself. Real tmux and Git, a
// stand-in for ssh and a minimal Claude Code. No network or account is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { archive, clonedProjects } from '../always-on.mjs';
import { terminalKey } from '../mobile.mjs';
import { readChats } from '../remote.mjs';
import { FIND } from '../remote-scripts.mjs';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
const bash = ['/bin/bash', '/usr/bin/bash'].find(existsSync);
const hasTmux = (() => { try { execFileSync('tmux', ['-V'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const options = { timeout: 240_000, skip: (process.platform === 'win32' || !bash || !hasTmux) && 'tmux is not available' };
const until = async (check, message, ms = 12_000) => { for (const end = Date.now() + ms; ;) { const value = await check(); if (value) return value; if (Date.now() > end) assert.fail(message); await new Promise(resolve => setTimeout(resolve, 100)); } };

async function fixture() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'shared-test-')), home = path.join(base, 'home'), project = path.join(base, 'My Game');
  await mkdir(path.join(home, '.local', 'bin'), { recursive: true });
  await copyFile(path.join(here, 'fixtures', 'fake-claude.sh'), path.join(home, '.local', 'bin', 'claude')); await chmod(path.join(home, '.local', 'bin', 'claude'), 0o755);
  await mkdir(project); const git = (...args) => execFileSync('git', ['-C', project, ...args], { stdio: 'ignore' });
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.com');
  await writeFile(path.join(project, 'game.txt'), 'one\n'); git('add', '-A'); git('commit', '-q', '-m', 'first');
  const services = new Set();
  const device = async (name, { hub = false } = {}) => {
    const repo = path.join(base, name); await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true });
    await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>'); await writeFile(path.join(repo, 'workspace', 'workspace.json'), '{"entities":[]}');
    const start = async () => {
      const service = await createService({ repo, uiDir: path.join(repo, 'ui'), restoreSessions: true, ...(hub ? { alwaysOn: { home, host: 'mini', user: 'owner' }, remoteOptions: { every: 1 } } : { remoteOptions: { every: 1, ssh: { file: process.execPath, args: [path.join(here, 'fixtures', 'fake-ssh.mjs'), home, bash] } } }) });
      services.add(service); return service;
    };
    const app = { service: await start(),
      async quit() { services.delete(app.service); await app.service.close(); }, async start() { app.service = await start(); },
      async request(route, data, method) { const response = await fetch(`${app.service.origin}/api${route}`, { method: method || (data === undefined ? 'GET' : 'POST'), headers: { Authorization: `Bearer ${app.service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) }); return { ...await response.json(), http: response.status }; },
      tab: id => app.service.sessions.list().find(item => item.id === id && item.open), screen: (id, text) => until(async () => app.service.sessions.items.has(id) && (await app.service.sessions.read(id)).screen.includes(text), `${name} shows ${text}`) };
    if (!hub) { const saved = await app.request('/computers', { host: 'mini', user: 'owner' }); assert.equal(saved.http, 200, saved.error); app.place = saved.id; }
    return app;
  };
  const alive = id => { try { execFileSync('tmux', ['-S', path.join(home, 'mrmak/.run/tmux'), 'has-session', '-t', `=mrmak-${id}`], { stdio: 'pipe' }); return true; } catch { return false; } };
  return { base, home, project, device, alive, async close() { for (const service of services) await service.close(); try { execFileSync('tmux', ['-S', path.join(home, 'mrmak/.run/tmux'), 'kill-server'], { stdio: 'ignore' }); } catch { /* No terminal is left. */ } await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } };
}

test('what another computer lists is checked before it becomes a tab', () => {
  const id = '11111111-2222-4333-8444-555555555555', chat = (info, state = 'busy') => `chat ${id} ${state} 120x40 ${JSON.stringify({ agent: 'claude', dir: 'mrmak/game-1a2b3c4d', name: 'Boss fight', ...info })}`;
  const { chats, closed } = readChats(`${chat({ name: 'Boss\u0007 fight', bypass: 'yes' })}\nat ${id} 99999999-2222-4333-8444-555555555555 Lap\u0007top\nat ${id} ../x y\nclosed ${id}\nclosed ../x\nnoise`);
  assert.deepEqual([chats.length, chats[0].name, chats[0].busy, chats[0].bypass, closed], [1, 'Boss  fight', true, false, [id]]);
  assert.deepEqual(chats[0].devices.map(item => item.name), ['Lap top']);
  for (const bad of [{ agent: 'shell' }, { agent: 'x' }, { dir: '../etc' }, { dir: 'mrmak/../x' }, { dir: 'mrmak/a/b' }, { prefix: '../x' }, { prefix: '/etc' }, { prefix: 'C:x' }]) assert.equal(readChats(chat(bad)).chats.length, 0, JSON.stringify(bad));
  assert.equal(readChats(chat({ nativeId: 'a; rm -rf /', model: '$(id)' })).chats[0].nativeId, null);
});

test('the phone types keys with Ctrl and Shift, and nothing else', () => {
  assert.deepEqual(['enter', 'ctrl+s', 'ctrl+c', 'shift+s', 'shift+tab', 'up', 'ctrl+left', 'shift+up'].map(terminalKey), ['\r', '\x13', '\x03', 'S', '\x1b[Z', '\x1b[A', '\x1b[1;5D', '\x1b[1;2A']);
  for (const value of ['ctrl+z', 's', 'rm', 'ctrl+rm', 'alt+s', '\x03', 'constructor', 'ctrl+constructor', '', null, {}]) assert.equal(terminalKey(value), null, String(value));
});

test('the packed program unpacks with tar', { skip: process.platform === 'win32' }, async () => {
  const folder = await mkdtemp(path.join(process.env.TMPDIR || '/tmp', 'mrmak-tar-'));
  try {
    const long = `desktop/${'deep/'.repeat(20)}file.txt`;
    execFileSync('tar', ['-xf', '-', '-C', folder], { input: archive([{ name: 'a.txt', data: Buffer.from('one') }, { name: long, data: Buffer.alloc(1025, 'x') }, { name: 'empty', data: Buffer.alloc(0) }]) });
    assert.equal(await readFile(path.join(folder, 'a.txt'), 'utf8'), 'one'); assert.equal((await readFile(path.join(folder, long))).length, 1025); assert.equal((await readFile(path.join(folder, 'empty'))).length, 0);
  } finally { await rm(folder, { recursive: true }); }
});

test('a chat is a tab on every device, survives a restart and closes on one device only', options, async () => {
  const app = await fixture();
  try {
    const marks = async id => (await readdir(path.join(app.home, 'mrmak/.run'))).filter(name => name.startsWith(`${id}.at.`));
    const laptop = await app.device('laptop'), tower = await app.device('tower');
    const first = await laptop.request('/sessions', { agent: 'claude', cwd: app.project, location: laptop.place, name: 'Boss fight' }); assert.equal(first.http, 201, first.error);
    await laptop.screen(first.id, 'READY new'); laptop.service.sessions.input(first.id, 'write boss.txt big\r'); await laptop.screen(first.id, 'DONE boss.txt');
    // The tower does not have this project: it names the chat instead of guessing a folder.
    const named = await until(() => tower.service.remote.overview().computers[0].others[0], 'the tower names the chat');
    assert.deepEqual([named.name, named.project], ['Boss fight', 'My Game']); assert.equal(tower.service.sessions.items.has(first.id), false);
    // The service on that computer has every project.
    const hub = await app.device('hub', { hub: true });
    const there = await until(() => hub.tab(first.id), 'the chat is a tab on the computer it runs on');
    assert.deepEqual([there.name, there.agent, there.group], ['Boss fight', 'claude', 'My Game']); await hub.screen(first.id, 'DONE boss.txt');
    // It reads along: the laptop's terminal keeps its size, and the phone's view follows it.
    const size = () => execFileSync('tmux', ['-S', path.join(app.home, 'mrmak/.run/tmux'), 'display-message', '-p', '-t', `=mrmak-${first.id}:`, '#{window_width}x#{window_height}'], { encoding: 'utf8' }).trim();
    laptop.service.sessions.resize(first.id, 131, 41); await until(() => hub.service.sessions.items.get(first.id).cols === 131, 'the phone view follows'); assert.equal(size(), '131x41');
    // A chat started there, as from a phone, appears on the laptop with its answers.
    const clone = (await clonedProjects(path.join(app.home)))[0]; assert.equal(clone.name, 'my-game');
    const second = await hub.request('/sessions', { agent: 'claude', cwd: clone.path, name: 'Phone idea' }); assert.equal(second.http, 201, second.error);
    await hub.screen(second.id, 'READY new'); hub.service.sessions.input(second.id, 'write phone.txt idea\r'); await hub.screen(second.id, 'DONE phone.txt');
    const adopted = await until(() => laptop.tab(second.id), 'the phone chat is a tab on the laptop'); assert.equal(adopted.name, 'Phone idea'); await laptop.screen(second.id, 'DONE phone.txt');
    assert.equal(laptop.service.sessions.items.get(second.id).cwd, app.project);
    // Quitting ends nothing, and the tabs are back after a start.
    await laptop.quit(); assert.ok(app.alive(first.id) && app.alive(second.id));
    await laptop.start(); await until(() => laptop.tab(first.id)?.status === 'running' && laptop.tab(second.id)?.status === 'running', 'both tabs are back'); assert.equal(await (async () => { await laptop.screen(first.id, 'DONE boss.txt'); return true; })(), true);
    const saved = (device, id) => device.service.sessions.list().find(item => item.id === id), pause = () => new Promise(resolve => setTimeout(resolve, 2500));
    // Closing on one device closes it there only: it goes on where it is still open, and says so.
    hub.service.sessions.onPhone(second.id); await until(async () => (await marks(second.id)).length === 2, 'both devices have it open');
    await laptop.request(`/sessions/${second.id}`, undefined, 'DELETE');
    await until(() => saved(laptop, second.id).stillOn, 'the laptop says where it goes on'); assert.deepEqual(saved(laptop, second.id).stillOn, ['your phone']);
    await pause(); assert.ok(app.alive(second.id) && hub.tab(second.id)?.status === 'running' && !laptop.tab(second.id));
    // Opened again it is the same running chat; the last device that closes it ends it.
    assert.equal((await laptop.request(`/sessions/${second.id}/resume`, {})).http, 200); await laptop.screen(second.id, 'DONE phone.txt'); assert.equal(saved(laptop, second.id).stillOn, undefined);
    await laptop.request(`/sessions/${second.id}`, undefined, 'DELETE'); await until(() => saved(laptop, second.id).stillOn, 'closed on the laptop again');
    await hub.request(`/sessions/${second.id}`, undefined, 'DELETE'); await until(() => !app.alive(second.id), 'the last one ends it'); await until(() => !saved(laptop, second.id).stillOn, 'and the laptop knows', 20_000);
    assert.deepEqual(await marks(second.id), []);
    // Nobody opened this one on the phone, so closing it on the laptop ends it.
    await laptop.request(`/sessions/${first.id}`, undefined, 'DELETE'); await until(() => !app.alive(first.id), 'the chat ends'); await until(() => !hub.tab(first.id), 'and leaves the phone');
    // Opening it from History starts it again, for everyone. A laptop that is off keeps its tab.
    const again = await laptop.request(`/sessions/${first.id}/resume`, {}); assert.equal(again.http, 200, again.error); await laptop.screen(first.id, 'READY resumed'); await until(() => hub.tab(first.id), 'it is a tab there again');
    hub.service.sessions.onPhone(first.id); await until(async () => (await marks(first.id)).length === 2, 'the phone has it open'); await laptop.quit();
    await hub.request(`/sessions/${first.id}`, undefined, 'DELETE'); await until(() => saved(hub, first.id).stillOn, 'the phone says where it goes on'); assert.ok(app.alive(first.id));
    await laptop.start(); await until(() => laptop.tab(first.id)?.status === 'running', 'the laptop has it again');
    await hub.request(`/sessions/${first.id}?everywhere=1`, undefined, 'DELETE'); await until(() => !app.alive(first.id), 'ended everywhere'); await until(() => !laptop.tab(first.id), 'the laptop closes it', 20_000);
    // What ended while the laptop was off is not started again: it waits in History.
    await laptop.request(`/sessions/${first.id}/resume`, {}); await laptop.screen(first.id, 'READY resumed'); await laptop.quit();
    execFileSync('tmux', ['-S', path.join(app.home, 'mrmak/.run/tmux'), 'kill-session', '-t', `=mrmak-${first.id}`]);
    await laptop.start(); await until(() => saved(laptop, first.id)?.open === false, 'an ended chat does not come back'); await pause(); assert.equal(app.alive(first.id), false);
    assert.deepEqual((await readdir(path.join(app.home, 'mrmak/.run'))).filter(name => name === `${first.id}.closed`), []);
  } finally { await app.close(); }
});

// Programs of the server that the setup needs. They only touch the fixture's home folder.
const STAND_INS = {
  // Starts what the unit names, as systemd would, and leaves the chats alone when it stops.
  // Like systemd it returns only when the service has ended, so nothing is written after a removal.
  systemctl: `#!/bin/bash
unit="$HOME/.config/systemd/user/bruny.service"; pidfile="$HOME/bruny.pid"; stop() { [ -f "$pidfile" ] || return; p=$(cat "$pidfile"); kill "$p" 2>/dev/null; for i in {1..100}; do kill -0 "$p" 2>/dev/null || break; sleep 0.1; done; rm -f "$pidfile"; }
case "$*" in
  *is-active*) [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile")" 2>/dev/null && echo active || echo inactive;;
  *restart*) stop; eval "nohup $(sed -n 's/^ExecStart=//p' "$unit") >\\"$HOME/journal\\" 2>&1 </dev/null &"; echo $! > "$pidfile";;
  *"disable --now"*) stop;;
esac; exit 0`,
  loginctl: '#!/bin/bash\n[ "$1" = show-user ] && echo yes; exit 0',
  npm: `#!/bin/bash\n[ "$1" = ci ] && cp -as "${path.resolve(here, '..')}/node_modules" node_modules`,
  tailscale: `#!/bin/bash
case "$*" in
  "status --json") echo '{"BackendState":"Running","Self":{"DNSName":"mini.tail1234.ts.net."}}';;
  "serve status --json") cat "$HOME/serve.json" 2>/dev/null || echo '{}';;
  serve*https=8443*off) rm -f "$HOME/serve.json";;
  serve*) printf '{"TCP":{"8443":{"HTTPS":true}},"Web":{"mini.tail1234.ts.net:8443":{"Handlers":{"/":{"Proxy":"%s"}}}}}' "\${!#}" > "$HOME/serve.json";;
esac`,
};
test('Bruny is set up on a computer that stays on, and a phone uses it while this one is off', { ...options, skip: options.skip || process.platform !== 'linux' && 'Linux only' }, async () => {
  const app = await fixture(), pid = () => readFile(path.join(app.home, 'bruny.pid'), 'utf8').then(Number, () => 0);
  try {
    for (const [name, text] of Object.entries(STAND_INS)) { const file = path.join(app.home, '.local', 'bin', name); await writeFile(file, text); await chmod(file, 0o755); }
    // The scripts put the folder of `node` first, so the stand-ins have to be next to it. Checked
    // before anything runs: the real ones would change the computer this test runs on.
    await symlink(process.execPath, path.join(app.home, '.local', 'bin', 'node'));
    const found = execFileSync('/bin/sh', ['-c', `${FIND}find_cli node; for name in ${Object.keys(STAND_INS).join(' ')}; do command -v $name; done`], { env: { PATH: '/usr/bin:/bin', HOME: app.home }, encoding: 'utf8' }).trim().split('\n');
    for (const name of Object.keys(STAND_INS)) assert.ok(found.includes(path.join(app.home, '.local', 'bin', name)), `${name} is a stand-in`);
    assert.ok(found.every(file => file.startsWith(app.home)), found.join(' '));
    const laptop = await app.device('laptop');
    const chat = await laptop.request('/sessions', { agent: 'claude', cwd: app.project, location: laptop.place, name: 'Boss fight' }); assert.equal(chat.http, 201, chat.error); await laptop.screen(chat.id, 'READY new');
    assert.equal((await laptop.request(`/always-on?computer=${laptop.place}`)).installed, false);
    const ready = await laptop.request('/always-on/install', { computer: laptop.place }); assert.equal(ready.http, 200, ready.error);
    assert.deepEqual([ready.running, ready.update, ready.mobile.enabled, ready.mobile.origin, ready.error], [true, false, true, 'https://mini.tail1234.ts.net:8443', undefined]);
    // Nothing secret leaves that computer or reaches its journal.
    const control = JSON.parse(await readFile(path.join(app.home, 'mrmak/.bruny/state/control.json'), 'utf8'));
    for (const text of [JSON.stringify(ready), await readFile(path.join(app.home, 'journal'), 'utf8'), JSON.stringify(await laptop.request('/bootstrap'))]) assert.equal(text.includes(control.token), false);
    // The phone scans the code, and the laptop confirms it.
    const code = await laptop.request('/always-on/mobile/pair', {}); assert.match(code.url, /^https:\/\/mini\.tail1234\.ts\.net:8443\/mobile\//);
    const target = JSON.parse(await readFile(path.join(app.home, 'serve.json'), 'utf8')).Web['mini.tail1234.ts.net:8443'].Handlers['/'].Proxy, port = new URL(target).port; let cookie = '';
    const phone = async (route, data) => { const { request } = await import('node:http'); return new Promise((resolve, reject) => { const call = request({ host: '127.0.0.1', port, path: `/mobile/api${route}`, method: data ? 'POST' : 'GET', headers: { Host: 'mini.tail1234.ts.net:8443', Origin: 'https://mini.tail1234.ts.net:8443', 'Content-Type': 'application/json', Cookie: cookie } }, async response => { let text = ''; for await (const part of response) text += part; if (response.headers['set-cookie']) cookie = response.headers['set-cookie'][0].split(';')[0]; resolve({ ...JSON.parse(text), http: response.statusCode, list: JSON.parse(text) }); }); call.on('error', reject); call.end(data && JSON.stringify(data)); }); };
    const asked = await phone('/pair', { token: new URLSearchParams(new URL(code.url).hash.slice(1)).get('pair'), name: 'My phone' }); assert.equal(asked.http, 200, asked.error);
    const pending = (await laptop.request('/always-on/mobile')).pending; assert.deepEqual([pending.length, pending[0].code], [1, asked.code]);
    assert.equal((await laptop.request('/always-on/mobile/approve', { id: pending[0].id })).http, 200); assert.equal((await phone('/pair/finish', asked)).status, 'connected');
    // From here on the laptop is off.
    await laptop.quit();
    const seen = await until(async () => { const value = await phone('/bootstrap'); return value.sessions?.some(item => item.id === chat.id && item.open) && value; }, 'the phone shows the chat of the laptop');
    assert.equal(seen.here.length > 0, true); assert.equal(seen.agents.find(item => item.id === 'claude').available, true); assert.equal(seen.agents.find(item => item.id === 'codex').available, false);
    assert.equal((await phone(`/sessions/${chat.id}/key`, { key: 'ctrl+z' })).http, 400); assert.equal((await phone(`/sessions/${chat.id}/key`, { key: 'ctrl+s' })).delivered, true);
    const project = (await phone('/projects')).list[0], made = await phone('/sessions', { agent: 'claude', name: 'Phone idea', cwd: project.path }); assert.equal(made.http, 201, made.error);
    // An update restarts the service; chats and the paired phone stay.
    await laptop.start(); await until(() => laptop.tab(made.id), 'the phone chat is a tab on the laptop');
    const before = await pid(), again = await laptop.request('/always-on/install', { computer: laptop.place }); assert.equal(again.http, 200, again.error); assert.notEqual(await pid(), before);
    assert.ok(app.alive(chat.id) && app.alive(made.id)); assert.equal(again.mobile.devices.length, 1); assert.equal(again.mobile.origin, ready.mobile.origin);
    const removed = await laptop.request('/always-on/remove', {}); assert.equal(removed.http, 200, removed.error);
    assert.equal(existsSync(path.join(app.home, 'mrmak/.bruny')), false); assert.equal(existsSync(path.join(app.home, 'serve.json')), false); assert.ok(app.alive(chat.id), 'removing it ends no chat');
  } finally { const running = await pid(); if (running) try { process.kill(running); } catch { /* It ended already. */ } await app.close(); }
});
