// Chats on another computer, against a stand-in for ssh: real Git, a real PTY and a
// minimal Claude Code in a separate home folder. No network or account is used.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { resolveCommand } from '../platform.mjs';
import { changes, gitNumber, oldGit, privateFile, pullUpstream } from '../project-git.mjs';
import { FUNCTIONS } from '../remote-scripts.mjs';
import { setUpProject, surveyFolder } from '../project-setup.mjs';
import { besideName, parseListing, receiveFiles, storable } from '../remote-files.mjs';
import { localPath, remoteAddress } from '../remote.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
const windows = process.platform === 'win32';
function findBash() {
  if (!windows) return ['/bin/bash', '/usr/bin/bash'].find(existsSync);
  const git = resolveCommand('git');
  return git && [path.join(git, '../../usr/bin/bash.exe'), path.join(git, '../../../usr/bin/bash.exe')].map(file => path.resolve(file)).find(existsSync);
}
const bash = findBash();
const hasTmux = (() => { try { execFileSync('tmux', ['-V'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const options = { timeout: 240_000, skip: !bash && 'bash is not available' };
const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.autocrlf=false', '-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const until = async (check, message, ms = 60_000) => { for (const end = Date.now() + ms; ;) { const value = await check(); if (value) return value; if (Date.now() > end) assert.fail(message); await new Promise(resolve => setTimeout(resolve, 100)); } };
async function repository(folder) {
  await mkdir(folder, { recursive: true });
  git(folder, 'init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) git(folder, 'config', key, value);
  await writeFile(path.join(folder, 'game.txt'), 'one\n');
  git(folder, 'add', '-A'); git(folder, 'commit', '-q', '-m', 'first');
}

// Chats keep running in tmux by design, so a test ends the ones it started, or every run leaves some behind.
const endTerminals = (...homes) => { for (const folder of homes) { const socket = path.join(folder, 'mrmak/.run/tmux'); if (existsSync(socket)) try { execFileSync('tmux', ['-S', socket, 'kill-server'], { stdio: 'ignore' }); } catch { /* No terminal is left. */ } } };
async function fixture() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'remote-test-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home'), project = path.join(base, 'My Game');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'));
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>'); await writeFile(path.join(repo, 'workspace', 'workspace.json'), '{"entities":[]}');
  await mkdir(path.join(home, '.local', 'bin'), { recursive: true });
  for (const folder of [home, `${home}-office`]) { await mkdir(path.join(folder, '.local', 'bin'), { recursive: true }); await copyFile(path.join(here, 'fixtures', 'fake-claude.sh'), path.join(folder, '.local', 'bin', 'claude')); await chmod(path.join(folder, '.local', 'bin', 'claude'), 0o755);
    for (const name of ['codex', 'opencode', 'agy', 'kimi']) { await copyFile(path.join(here, 'fixtures', 'fake-agent.sh'), path.join(folder, '.local', 'bin', name)); await chmod(path.join(folder, '.local', 'bin', name), 0o755); }
  }
  await repository(project);
  const start = () => createService({ repo, uiDir: path.join(repo, 'ui'), remoteOptions: { ssh: { file: process.execPath, args: [path.join(here, 'fixtures', 'fake-ssh.mjs'), home, bash] } } });
  let service = await start();
  const request = async (route, data, method) => {
    const response = await fetch(`${service.origin}/api${route}`, { method: method || (data === undefined ? 'GET' : 'POST'), headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    return { ...await response.json(), http: response.status };
  };
  const setup = await request('/computers', { host: 'mini', user: 'owner' });
  assert.equal(setup.http, 200, setup.error);
  const screen = (id, text) => until(async () => (await service.sessions.read(id)).screen.includes(text), `terminal shows ${text}`);
  const open = data => request('/sessions', { agent: 'claude', cwd: project, location: setup.id, name: 'Boss fight', ...data });
  const settled = id => until(() => { const session = service.sessions.get(id); return !session.syncing && session.sync && session.sync.state !== 'syncing' && session.sync; }, 'sync settles');
  // Local chats are recorded instead of started, so no real CLI runs.
  const started = [];
  const recordLocal = () => { const { sessions } = service, create = sessions.create.bind(sessions); sessions.create = options => options.remote ? create(options) : (started.push(options), Promise.resolve({ id: started.length ? sessions.list()[0]?.id : null, ...options })); };
  recordLocal();
  const local = data => request('/sessions', { agent: 'claude', cwd: project, location: 'local', ...data });
  const restart = async () => { await service.close(); service = await start(); recordLocal(); };
  return { base, repo, home, project, get service() { return service; }, restart, local, started, request, setup, screen, open, settled, async close() { await service.close(); endTerminals(home, `${home}-office`); await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); } };
}

test('addresses cannot carry SSH options, and remote paths map into the local project', () => {
  assert.deepEqual(remoteAddress({ host: ' miniserver ', user: 'lukas' }), { host: 'miniserver', user: 'lukas' });
  for (const value of [{ host: '-oProxyCommand=x', user: 'a' }, { host: 'a b', user: 'a' }, { host: 'a', user: '-l' }, { host: 'a', user: '' }, { host: 'a', user: 'x@y' }]) assert.throws(() => remoteAddress(value));
  const session = { remote: { root: '/home/me/mrmak/game-1', top: path.resolve('/game') } };
  assert.equal(localPath(session, '/home/me/mrmak/game-1/src/a.js'), path.resolve('/game/src/a.js'));
  assert.equal(localPath(session, '/home/me/mrmak/game-10/a.js'), '/home/me/mrmak/game-10/a.js');
  assert.equal(localPath({}, '/x'), '/x');
});

test('files that look like credentials are left out of automatic commits', () => {
  for (const file of ['.env', 'a/.env.local', 'key.pem', 'x/id_ed25519', 'credentials.json', 'tls/server.key', 'SERVER.KEY', '.npmrc', 'web/.npmrc', '.netrc']) assert.ok(privateFile(file), file);
  // Another computer's version next to it is just as private.
  for (const file of ['.npmrc', '.netrc', 'id_rsa', 'credentials.json', 'tls/server.key', '.env']) for (const host of ['mini', 'mini.local', '192.168.1.5']) assert.ok(privateFile(besideName(file, host)), besideName(file, host));
  for (const file of ['.env.example', 'environment.ts', 'monkey.pem.md', 'key', 'monkey', 'keys.ts', 'npmrc.md', 'notes.from-mini.md']) assert.ok(!privateFile(file), file);
  assert.deepEqual(changes('?? .env\0 M a.txt\0R  new.txt\0old.txt\0?? nested/\0D  gone.txt\0'), { dirty: ['a.txt', 'new.txt', 'gone.txt'], held: ['.env', 'nested/'], add: ['a.txt'] });
});

test('Git older than 2.38 is recognized, whatever system it comes from', () => {
  for (const text of ['git version 2.37.9', 'git version 2.34.1', 'git version 1.8.3.1', 'git version 2.37.1 (Apple Git-137.1)', 'git version 2.9.0.windows.1']) assert.ok(oldGit(text), text);
  for (const text of ['git version 2.38.0', 'git version 2.53.0', 'git version 2.47.0.windows.2', 'git version 3.0.0', 'git version 2.39.5 (Apple Git-154)', '', null]) assert.ok(!oldGit(text), String(text));
  assert.equal(gitNumber('git version 2.47.0.windows.2'), '2.47.0');
});

test('an old Git says so and changes nothing, instead of failing in the middle', { skip: windows && 'needs a shell script as git' }, async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'mrmak-old-git-')), project = path.join(base, 'game'), bin = path.join(base, 'bin');
  try {
    await repository(project); git(project, 'checkout', '-qb', 'other'); await writeFile(path.join(project, 'a.txt'), 'a'); git(project, 'add', '-A'); git(project, 'commit', '-qm', 'theirs');
    git(project, 'checkout', '-q', 'main'); await writeFile(path.join(project, 'b.txt'), 'b'); git(project, 'add', '-A'); git(project, 'commit', '-qm', 'mine');
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim(), head = git(project, 'rev-parse', 'HEAD');
    await mkdir(bin); await writeFile(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *--version*) echo "git version 2.34.1"; exit 0;; *merge-tree*) exit 129;; esac\nexec '${real}' "$@"\n`); await chmod(path.join(bin, 'git'), 0o755);
    const run = env => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `import { integrate } from ${JSON.stringify(new URL('../project-git.mjs', import.meta.url).href)}; console.log(JSON.stringify(await integrate(${JSON.stringify(project)}, 'other', 'mini/other')));`], { env, encoding: 'utf8' }));
    const refused = run({ ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` });
    assert.equal(refused.state, 'blocked'); assert.match(refused.message, /Git 2\.34\.1 on this computer is too old.*2\.38 or newer/); assert.equal(git(project, 'rev-parse', 'HEAD'), head);
    assert.equal(run(process.env).state, 'updated');
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('waiting for a project that is gone ends, and does not keep a processor busy', { skip: !bash && 'bash is not available' }, async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'mrmak-lock-'));
  const lock = () => execFileSync(bash, ['-c', `${FUNCTIONS}\nlock mrmak/game && echo taken`], { env: { ...process.env, HOME: home }, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    assert.throws(lock, error => error.status === 1 && /is gone/.test(error.stderr));
    await mkdir(path.join(home, 'mrmak/.run/game.lock'), { recursive: true }); assert.match(lock(), /taken/);
    await mkdir(path.join(home, 'mrmak/.run/game.lock')); await writeFile(path.join(home, 'mrmak/.run/game.lock/pid'), '999999999'); assert.match(lock(), /taken/);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('copied files keep their bytes, their place and other versions', async () => {
  assert.deepEqual(parseListing('5\t100\ta b.txt\0-\t0\tnested/\0'), { files: [{ name: 'a b.txt', size: 5, mtime: 100 }], nested: ['nested'] });
  for (const name of ['../x', 'a/../../x', '/etc/x', '.git/config', 'a/.GIT/x', 'a//b']) assert.equal(storable(name, true), false, name);
  for (const name of ['a:b', 'con.txt', 'a.', 'x/nul']) { assert.equal(storable(name, true), false, name); assert.equal(storable(name, false), true, name); }
  assert.equal(besideName('.env', 'mini'), '.env.from-mini'); assert.equal(besideName('out/a.zip', 'mini'), 'out/a.from-mini.zip'); assert.ok(privateFile(besideName('server.pem', 'mini')));
  const folder = await mkdtemp(path.join(os.tmpdir(), 'mrmak-receive-'));
  try {
    const data = Buffer.concat([Buffer.from('3\t1\tü.txt\0abc0\t1\tempty\0'), Buffer.from('2\t1\tz\0\0\n')]);
    for (const size of [1, 4, 1000]) {
      const files = await receiveFiles((function* () { for (let at = 0; at < data.length; at += size) yield data.subarray(at, at + size); })(), folder, new Set(['ü.txt', 'empty', 'z']));
      assert.deepEqual(files.map(item => item.name), ['ü.txt', 'empty', 'z']); assert.deepEqual(await readFile(files[2].staged), Buffer.from('\0\n'));
    }
    // A broken connection leaves out the unfinished file; a name nobody asked for is refused.
    assert.equal((await receiveFiles([Buffer.from('1\t1\tz\0a9\t1\tempty\0ab')], folder, new Set(['z', 'empty']))).length, 1);
    await assert.rejects(receiveFiles([Buffer.from('1\t1\tother\0a')], folder, new Set(['z'])));
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('setting up Git refuses broad folders and existing projects', async () => {
  await assert.rejects(surveyFolder(os.homedir()), /one project folder/); await assert.rejects(setUpProject(path.parse(root).root), /one project folder/);
  await assert.rejects(setUpProject(path.join(root, 'src')), /already belongs/);
});

// Each has its own folders, so they can run side by side.
describe('with a stand-in computer', { concurrency: 4 }, () => {
test('a chat runs elsewhere, commits after its turn and brings the work back', options, async () => {
  const app = await fixture();
  try {
    const cli = app.setup.agents.find(item => item.id === 'claude'); assert.equal(cli.signedIn, true); assert.match(cli.version, /9\.9\.9/); assert.equal(app.setup.system, 'posix');
    assert.equal((await app.request('/computers')).computers[0].reachable, true);
    // Open changes are listed first; nothing starts and nothing is committed.
    await writeFile(path.join(app.project, 'game.txt'), 'two\n'); await writeFile(path.join(app.project, '.env'), 'SECRET=1\n');
    const asked = await app.open();
    assert.equal(asked.http, 409); assert.equal(asked.details.kind, 'uncommitted');
    assert.deepEqual(asked.details.files, ['game.txt']); assert.deepEqual(asked.details.held, ['.env']);
    assert.equal(git(app.project, 'rev-list', '--count', 'HEAD'), '1'); assert.equal(app.service.sessions.list().length, 0);

    const chat = await app.open({ commit: true });
    assert.equal(chat.http, 201, chat.error); assert.equal(chat.remote.host, 'mini');
    await app.screen(chat.id, 'READY new');
    const clone = path.join(app.home, chat.remote.dir);
    assert.equal(await readFile(path.join(clone, 'game.txt'), 'utf8'), 'two\n');
    assert.equal(existsSync(path.join(clone, '.env')), false, 'credentials stay here');
    assert.equal(git(app.project, 'rev-list', '--count', 'HEAD'), '2');

    app.service.sessions.input(chat.id, 'write boss.txt dragon\r');
    await until(() => existsSync(path.join(app.project, 'boss.txt')), 'the result arrives here');
    assert.equal(await readFile(path.join(app.project, 'boss.txt'), 'utf8'), 'dragon\n');
    assert.equal(git(app.project, 'log', '-1', '--format=%s'), 'Claude on mini: Boss fight');
    assert.equal((await app.settled(chat.id)).state, 'synced');
    // The finish notice and Conversation work from the mirrored transcript.
    const live = app.service.sessions.get(chat.id);
    assert.equal(live.completionVersion, 1); assert.equal(live.unread, true);
    const messages = (await app.request(`/sessions/${chat.id}/messages`)).messages;
    assert.deepEqual(messages.map(item => item.text), ['write boss.txt', 'Wrote boss.txt']);

    // An attached file is copied, and the terminal receives its path there.
    const note = path.join(app.base, 'note.txt'); await writeFile(note, 'hello');
    const [copied] = await app.service.remote.paths(live, [note]);
    assert.match(copied, /\/mrmak\/my-game-[0-9a-f]{8}\/\.mrmak-files\/[0-9a-f]{8}-note\.txt$/); assert.equal(git(clone, 'status', '--porcelain'), '');

    // A local commit made meanwhile reaches the other side with the next turn.
    await writeFile(path.join(app.project, 'local.txt'), 'mine\n'); git(app.project, 'add', 'local.txt'); git(app.project, 'commit', '-q', '-m', 'mine');
    app.service.sessions.input(chat.id, 'write map.txt forest\r');
    await until(() => existsSync(path.join(app.project, 'map.txt')) && existsSync(path.join(clone, 'local.txt')), 'both sides have both commits');

    // Closing and reopening continues the same conversation.
    await app.settled(chat.id); assert.equal(existsSync(path.join(app.project, '.mrmak-files')), false);
    await app.request(`/sessions/${chat.id}`, {}, 'DELETE');
    assert.equal((await app.request(`/sessions/${chat.id}/resume`, {})).http, 200);
    await app.screen(chat.id, 'READY resumed');
    assert.equal(app.service.sessions.get(chat.id).completionVersion, 2, 'old answers are not announced again');
  } finally { await app.close(); }
});

test('work moves between two other computers through this one', options, async () => {
  const app = await fixture();
  try {
    const second = await app.request('/computers', { name: 'Office', host: 'office', user: 'owner' });
    assert.equal(second.http, 200, second.error); assert.equal(second.name, 'Office');
    assert.match((await app.request('/computers', { host: 'OFFICE', user: 'owner' })).error, /already in the list/);
    assert.deepEqual((await app.request(`/computers?path=${encodeURIComponent(app.project)}`)).computers.map(item => [item.name, item.reachable]), [['mini', true], ['Office', true]]);
    const first = await app.open(); assert.equal(first.http, 201, first.error); await app.screen(first.id, 'READY');
    app.service.sessions.input(first.id, 'write level.txt from-mini\r'); await app.screen(first.id, 'DONE level.txt');
    // The other computer starts only after the owner was asked, and then with that work.
    const asked = await app.open({ location: second.id, name: 'Second' }); assert.equal(asked.details?.kind, 'parallel', asked.error);
    const next = await app.open({ location: second.id, name: 'Second', allowParallel: true }); assert.equal(next.http, 201, next.error); await app.screen(next.id, 'READY');
    assert.equal(next.remote.host, 'office');
    const there = path.join(app.base, 'home-office', next.remote.dir);
    assert.equal((await readFile(path.join(there, 'level.txt'), 'utf8')).trim(), 'from-mini');
    app.service.sessions.input(next.id, 'write boss.txt from-office\r'); await app.screen(next.id, 'DONE boss.txt');
    await until(() => existsSync(path.join(app.project, 'boss.txt')), 'work from the second computer arrives');
    assert.deepEqual((await app.request('/remote/collect', {})).projects.map(item => item.computer).sort(), [app.setup.id, second.id].sort());
    assert.equal((await app.request('/computers', { id: second.id }, 'DELETE')).removed, true);
    assert.match((await app.open({ location: second.id, allowParallel: true })).error, /not set up any more/);
  } finally { await app.close(); }
});

test('the plus of a project starts with that project\'s own settings', options, async () => {
  const app = await fixture();
  try {
    const other = path.join(app.base, 'Tools'); await repository(other);
    const values = { agent: 'codex', effort: 'high', bypass: true, place: 'local' };
    assert.equal((await app.request('/projects/defaults', { path: other, values })).fixed, true);
    assert.match((await app.request('/projects/defaults', { path: other, values: { ...values, place: 'nowhere' } })).error, /from the lists/);
    const first = await app.open({ agent: 'kimi', bypass: false }); assert.equal(first.http, 201, first.error);
    // The game uses the defaults, not what was used there last; the tools are fixed to Codex here.
    await app.request('/settings', { defaultAgent: 'kimi', defaultBypass: true });
    const game = await app.request('/sessions', { quick: true, cwd: app.project, group: 'My Game' }); assert.equal(game.http, 201, game.error);
    assert.deepEqual([game.agent, game.bypass, game.group, game.remote?.host], ['kimi', true, 'My Game', 'mini']);
    // A window or the phone asks where to run and sends the answer.
    const chosen = await app.request('/sessions', { quick: true, cwd: app.project, group: 'My Game', location: 'local', allowParallel: true }); assert.equal(chosen.http, 201, chosen.error); assert.equal(chosen.remote, undefined);
    await app.request('/sessions', { quick: true, cwd: other, group: 'Tools' });
    const { agent, bypass, effort, location, group, remote } = app.started.at(-1); assert.deepEqual([agent, bypass, effort, group, remote], ['codex', true, 'high', 'Tools', undefined], JSON.stringify(location));
    // The computer fixed for it is off: ask instead of silently starting somewhere else.
    await app.request('/projects/defaults', { path: app.project, values: { agent: 'kimi', effort: 'high', bypass: false, place: game.remote && (await app.request('/computers')).defaultPlace } });
    await writeFile(path.join(app.home, 'offline'), ''); app.service.remote.checks.clear();
    const asked = await app.request('/sessions', { quick: true, cwd: app.project }); assert.equal(asked.http, 409); assert.equal(asked.details.kind, 'place'); assert.equal(asked.details.host, 'mini');
    assert.equal((await app.request(`/computers?path=${encodeURIComponent(app.project)}`)).choice.agent, 'kimi');
    await app.request('/projects/defaults', { path: app.project, values: null });
    assert.deepEqual((await app.request(`/computers?path=${encodeURIComponent(app.project)}`)).choice, {});
  } finally { await app.close(); }
});

// Windows answers SSH with cmd or PowerShell and has no tmux; Git's shell does the work.
for (const host of ['winbox', 'winshell']) test(`a Windows computer works too, answering with ${host === 'winbox' ? 'cmd' : 'PowerShell'}`, { ...options, skip: options.skip || !windows && 'needs Windows' }, async () => {
  const app = await fixture();
  try {
    const place = await app.request('/computers', { host, user: 'owner' });
    assert.equal(place.http, 200, place.error); assert.equal(place.system, 'windows'); assert.equal(place.os, 'Windows'); assert.equal(place.agents.length, 5);
    const chat = await app.open({ location: place.id, name: 'Level' }); assert.equal(chat.http, 201, chat.error);
    await app.screen(chat.id, 'READY'); assert.match(app.service.sessions.get(chat.id).remote.root, /^[A-Za-z]:\//);
    app.service.sessions.input(chat.id, 'write level.txt forest\r');
    await until(() => existsSync(path.join(app.project, 'level.txt')), 'the work comes back');
    const note = path.join(app.base, 'my note.txt'); await writeFile(note, 'hello');
    assert.match((await app.service.remote.paths(app.service.sessions.get(chat.id), [note]))[0], /^[A-Za-z]:\/.*my note\.txt$/);
  } finally { await app.close(); }
});

for (const agent of ['codex', 'opencode', 'antigravity', 'kimi']) test(`${agent} runs elsewhere, brings its work back and continues`, options, async () => {
  const app = await fixture();
  try {
    app.service.remote.stillness = 1500;
    assert.deepEqual((await app.request('/computers')).computers[0].agents.sort(), ['antigravity', 'claude', 'codex', 'kimi', 'opencode']);
    const chat = await app.open({ agent, name: 'Level', bypass: true }); assert.equal(chat.http, 201, chat.error);
    await app.screen(chat.id, 'READY'); if (agent === 'opencode') await app.screen(chat.id, 'OBSERVED');
    app.service.sessions.input(chat.id, 'write level.txt forest\r');
    await until(() => existsSync(path.join(app.project, 'level.txt')), 'the work comes back');
    const label = { codex: 'Codex', opencode: 'OpenCode', antigravity: 'Antigravity', kimi: 'Kimi' }[agent];
    assert.equal(git(app.project, 'log', '-1', '--format=%s'), `${label} on mini: Level`);
    const id = await until(() => app.service.sessions.get(chat.id).nativeId, 'the conversation is known');
    if (agent === 'codex') await until(() => app.service.sessions.get(chat.id).unread, 'the finished turn is noticed');
    await app.restart(); app.service.remote.stillness = 1500; await app.request(`/sessions/${chat.id}/resume`, {});
    // With tmux it never stopped, so its first line is still there; otherwise it is resumed.
    await until(async () => { const { screen } = await app.service.sessions.read(chat.id), line = screen.replace(/\n/g, ''); return line.includes(`resumed ${id}`) || line.includes(`new ${id}`); }, 'the same conversation continues');
    app.service.sessions.input(chat.id, 'write second.txt river\r');
    await until(() => existsSync(path.join(app.project, 'second.txt')), 'and works on after a restart');
  } finally { await app.close(); }
});

test('conflicts keep both versions and a lost connection keeps the chat', options, async () => {
  const app = await fixture();
  try {
    const chat = await app.open(); assert.equal(chat.http, 201, chat.error);
    await app.screen(chat.id, 'READY new');
    await writeFile(path.join(app.project, 'game.txt'), 'local\n'); git(app.project, 'commit', '-qam', 'local');
    app.service.sessions.input(chat.id, 'write game.txt remote\r');
    const conflict = await until(() => app.service.sessions.get(chat.id).sync?.state === 'conflict' && app.service.sessions.get(chat.id).sync, 'the conflict is reported');
    assert.match(conflict.message, /Both versions are kept/);
    assert.equal(await readFile(path.join(app.project, 'game.txt'), 'utf8'), 'local\n');
    assert.equal(git(app.project, 'show', 'mrmak-mini/main:game.txt'), 'remote'); assert.equal(git(app.project, 'status', '--porcelain'), '');

    // Uncommitted local edits to the same file are never overwritten either.
    git(app.project, 'merge', '-q', '-X', 'theirs', '--no-edit', 'mrmak-mini/main');
    assert.equal((await app.request(`/sessions/${chat.id}/sync`, {})).state, 'synced');
    await writeFile(path.join(app.project, 'game.txt'), 'unsaved\n');
    app.service.sessions.input(chat.id, 'write game.txt again\r');
    await until(() => app.service.sessions.get(chat.id).sync?.state === 'blocked', 'the overlap is reported');
    assert.equal(await readFile(path.join(app.project, 'game.txt'), 'utf8'), 'unsaved\n');

    await writeFile(path.join(app.home, 'offline'), ''); app.service.remote.checks.clear();
    const status = (await app.request('/computers')).computers[0]; assert.equal(status.reachable, false); assert.match(status.error, /not reachable/);
    assert.equal((await app.request(`/sessions/${chat.id}/sync`, {})).state, 'offline');
    git(app.project, 'commit', '-qam', 'saved');
    const refused = await app.open(); assert.equal(refused.http, 400); assert.match(refused.error, /not reachable/);
  } finally { await app.close(); }
});

test('starting on both computers in one project asks first, in both directions', options, async () => {
  const app = await fixture();
  try {
    const { sessions } = app.service;
    const chat = await app.open(); assert.equal(chat.http, 201, chat.error);
    await assert.rejects(async () => { const answer = await app.request('/sessions', { agent: 'claude', cwd: app.project }); if (answer.http === 409) throw Object.assign(new Error(answer.error), answer); }, error => error.details.kind === 'parallel' && error.details.chats[0].id === chat.id && /running on mini/.test(error.message));
    // A local shell, another project and a closed chat are no reason to ask.
    const shell = await app.request('/sessions', { agent: 'shell', cwd: app.project }); assert.equal(shell.http, 201, shell.error);
    assert.deepEqual(await app.service.remote.parallel(app.repo, false), []);
    // An idle subfolder of the project still belongs to it.
    await mkdir(path.join(app.project, 'src'));
    assert.equal((await app.service.remote.parallel(path.join(app.project, 'src'), false)).length, 1);
    const local = sessions.make({ id: 'local', name: 'Local chat', agent: 'claude', cwd: app.project, status: 'running', open: true, createdAt: new Date().toISOString(), cols: 90, rows: 30 });
    sessions.items.set('local', local); local.process = { write() {}, resize() {}, kill() {}, onExit: callback => { queueMicrotask(() => callback({ exitCode: 0 })); return { dispose() {} }; } };
    const reverse = await app.open(); assert.equal(reverse.http, 409); assert.equal(reverse.details.chats[0].name, 'Local chat');
    await app.request(`/sessions/${chat.id}`, {}, 'DELETE');
    const resumed = await app.request(`/sessions/${chat.id}/resume`, {}); assert.equal(resumed.http, 409);
    assert.equal((await app.request(`/sessions/${chat.id}/resume`, { allowParallel: true })).http, 200);
    sessions.items.delete('local');
  } finally { await app.close(); }
});

test('work done while this computer was off is collected without opening its chat', options, async () => {
  const app = await fixture();
  try {
    await writeFile(path.join(app.project, '.gitignore'), '.env\nexport/\nnode_modules/\n'); await writeFile(path.join(app.project, '.env'), 'KEY=here\n');
    git(app.project, 'add', '.gitignore'); git(app.project, 'commit', '-qm', 'ignore');
    const chat = await app.open(); assert.equal(chat.http, 201, chat.error);
    await app.screen(chat.id, 'READY new');
    const clone = path.join(app.home, chat.remote.dir);
    await app.request(`/sessions/${chat.id}`, {}, 'DELETE');
    // The closing exchange must be over, or it would already collect the work below.
    await app.settled(chat.id); await until(() => !app.service.remote.queues.size, 'the last exchange ends');
    await app.restart();
    // Meanwhile: a commit, an uncommitted file, an export, a secret and a dependency folder.
    await writeFile(path.join(clone, 'night.txt'), 'done\n'); git(clone, 'add', 'night.txt'); git(clone, 'commit', '-qm', 'night work');
    await writeFile(path.join(clone, 'late.txt'), 'open\n'); await writeFile(path.join(clone, '.env'), 'KEY=there\n'); await writeFile(path.join(clone, 'auth.json'), '{}');
    await mkdir(path.join(clone, 'tls')); for (const file of ['.npmrc', '.netrc', 'tls/server.key']) await writeFile(path.join(clone, file), 'secret\n');
    await mkdir(path.join(clone, 'export')); await writeFile(path.join(clone, 'export', 'Größe 1.bin'), Buffer.alloc(200_000, 7)); await writeFile(path.join(clone, 'export', 'empty.txt'), '');
    await mkdir(path.join(clone, 'node_modules')); await writeFile(path.join(clone, 'node_modules', 'x.js'), '1');
    const { projects } = await app.request('/remote/collect', {});
    assert.equal(projects.length, 1); assert.equal(projects[0].state, 'synced', projects[0].message); assert.match(projects[0].news.text, /^2 commits and 7 files from mini\./);
    assert.doesNotMatch(git(clone, 'ls-files'), /npmrc|netrc|\.key|auth\.json|\.env/);
    const here = file => readFile(path.join(app.project, file), 'utf8');
    assert.equal(await here('night.txt'), 'done\n'); assert.equal(await here('late.txt'), 'open\n');
    assert.deepEqual(await readFile(path.join(app.project, 'export', 'Größe 1.bin')), Buffer.alloc(200_000, 7)); assert.equal(await here('export/empty.txt'), '');
    // A different version here stays, and neither copy can slip into a commit.
    assert.equal(await here('.env'), 'KEY=here\n'); assert.equal(await here('.env.from-mini'), 'KEY=there\n'); assert.match(projects[0].message, /\.env\.from-mini was added next to/);
    assert.equal(existsSync(path.join(app.project, 'node_modules')), false); assert.equal(git(app.project, 'status', '--porcelain'), '');
    // Nothing is copied twice; a newer version replaces only the untouched copy.
    const news = projects[0].news.at;
    const [later] = (await app.request('/remote/collect', {})).projects;
    assert.equal(later.news.at, news); assert.equal(later.message, null);
    // The notice about the other version stays through every exchange and a restart, until it was seen.
    assert.match(later.beside.text, /^\.env\.from-mini was added next to a different version here\.$/); assert.deepEqual(later.beside.files, ['.env.from-mini']);
    await app.restart(); const [kept] = (await app.request('/remote/collect', {})).projects; assert.deepEqual(kept.beside, later.beside);
    const seen = at => app.request('/remote/seen', { path: kept.path, computer: kept.computer, at });
    assert.ok((await seen('2020-01-01T00:00:00.000Z')).projects[0].beside, 'a notice that was not on the screen stays');
    assert.equal((await seen(kept.beside.at)).projects[0].beside, null); assert.equal((await app.request('/remote/collect', {})).projects[0].beside, null);
    await rm(path.join(app.project, 'export', 'empty.txt'));
    await writeFile(path.join(clone, '.env'), 'KEY=newer\n'); await utimes(path.join(clone, '.env'), 1e9, 1e9);
    await app.request('/remote/collect', {});
    assert.equal(await here('.env'), 'KEY=here\n'); assert.equal(await here('.env.from-mini'), 'KEY=newer\n');
    assert.ok((await app.request('/remote/collect', {})).projects[0].beside, 'a newer version is news again');
    assert.equal(existsSync(path.join(app.project, 'export', 'empty.txt')), false, 'a file deleted here does not return');
  } finally { await app.close(); }
});

test('a chat here starts only after the other computer was asked, and says when it could not be', options, async () => {
  const app = await fixture();
  try {
    const chat = await app.open(); assert.equal(chat.http, 201, chat.error); await app.screen(chat.id, 'READY new');
    const clone = path.join(app.home, chat.remote.dir);
    await app.request(`/sessions/${chat.id}`, {}, 'DELETE'); await until(() => { const { endThere, ending } = app.service.sessions.get(chat.id); return !endThere && !ending; }, 'it ends there'); await app.settled(chat.id);
    const work = async (file, text) => { await writeFile(path.join(clone, file), text); };
    await work('night.txt', 'done\n');
    const first = await app.local(); assert.equal(first.http, 201, first.error);
    assert.equal(await readFile(path.join(app.project, 'night.txt'), 'utf8'), 'done\n'); assert.match(app.started[0].sync.message, /1 commit from mini/);
    // Open changes to another file are no obstacle.
    await writeFile(path.join(app.project, 'game.txt'), 'mine\n'); await work('night.txt', 'more\n');
    assert.equal((await app.local()).http, 201); assert.equal(await readFile(path.join(app.project, 'game.txt'), 'utf8'), 'mine\n'); assert.equal(await readFile(path.join(app.project, 'night.txt'), 'utf8'), 'more\n');
    // The same file: asked first, then both are combined. Equal changes just meet.
    await work('game.txt', 'mine\n');
    const overlap = await app.local(); assert.equal(overlap.http, 409); assert.equal(overlap.details.kind, 'overlap'); assert.deepEqual(overlap.details.files, ['game.txt']);
    assert.equal(app.started.length, 2);
    assert.equal((await app.local({ combine: true })).http, 201); assert.equal(git(app.project, 'status', '--porcelain'), '');
    // The same line changed differently: both versions stay, and an agent can combine them.
    await work('game.txt', 'theirs\n'); await writeFile(path.join(app.project, 'game.txt'), 'ours\n'); git(app.project, 'commit', '-qam', 'ours');
    const conflict = await app.local(); assert.equal(conflict.details.kind, 'conflict'); assert.deepEqual(conflict.details.files, ['game.txt']); assert.match(conflict.details.prompt, /mrmak-mini\/main/);
    assert.equal(await readFile(path.join(app.project, 'game.txt'), 'utf8'), 'ours\n');
    assert.equal((await app.local({ stale: true, initialPrompt: conflict.details.prompt })).http, 201);
    git(app.project, 'merge', '-q', '-X', 'ours', '--no-edit', 'mrmak-mini/main');
    assert.equal((await app.request('/remote/collect', {})).projects[0].details, null);
    // An agent in the middle of a turn here keeps its files; the work follows afterwards.
    const { sessions, remote } = app.service;
    const busy = sessions.make({ id: 'busy', name: 'Busy', agent: 'claude', cwd: app.project, status: 'running', open: true, activity: 'working', createdAt: new Date().toISOString(), cols: 90, rows: 30 });
    sessions.items.set('busy', busy); busy.activity = 'working'; busy.sync = { state: 'conflict', message: 'old', details: conflict.details }; busy.process = { write() {}, resize() {}, kill() {}, onExit: callback => { queueMicrotask(() => callback({ exitCode: 0 })); return { dispose() {} }; } };
    await work('later.txt', 'x\n'); assert.equal((await remote.collect(app.project)).state, 'waiting'); assert.equal(existsSync(path.join(app.project, 'later.txt')), false);
    sessions.nativeEvent(busy, { kind: 'turn-completed', id: 'one' });
    await until(() => existsSync(path.join(app.project, 'later.txt')), 'the waiting work arrives'); await until(() => busy.sync.state === 'synced' && !busy.sync.details, 'its notice clears'); sessions.items.delete('busy');
    // Unreachable: asked on the desktop, with the last time; the phone only shows it.
    await writeFile(path.join(app.home, 'offline'), '');
    const stale = await app.local(); assert.equal(stale.http, 409); assert.equal(stale.details.kind, 'stale'); assert.ok(Date.parse(stale.details.lastAt)); assert.equal(stale.details.running, false);
    assert.equal((await app.local({ stale: true })).http, 201);
    const elsewhere = await app.request('/sessions', { agent: 'claude', cwd: app.repo, location: 'local' }); assert.equal(elsewhere.http, 201, 'other projects do not wait');
  } finally { await app.close(); }
});

test('a turn in progress there is neither committed nor disturbed', options, async () => {
  const app = await fixture();
  try {
    const chat = await app.open(); assert.equal(chat.http, 201, chat.error); await app.screen(chat.id, 'READY new');
    const clone = path.join(app.home, chat.remote.dir), live = app.service.sessions.get(chat.id);
    app.service.sessions.input(chat.id, 'slow half.txt half\r'); await app.screen(chat.id, 'WORKING half.txt');
    live.activity = 'idle'; // As after a restart, when only the other computer knows.
    await writeFile(path.join(app.project, 'mine.txt'), 'x\n'); git(app.project, 'add', '-A'); git(app.project, 'commit', '-qm', 'mine');
    const sync = await app.request(`/sessions/${chat.id}/sync`, {}); assert.equal(sync.state, 'waiting', sync.message); assert.match(sync.message, /still working on mini/);
    assert.equal(live.workingThere, true); assert.equal(git(clone, 'status', '--porcelain'), '?? half.txt'); assert.equal(existsSync(path.join(clone, 'mine.txt')), false);
    assert.equal(app.service.remote.running(live), true);
    await writeFile(path.join(app.home, 'go'), '');
    await until(() => existsSync(path.join(app.project, 'half.txt')) && existsSync(path.join(clone, 'mine.txt')), 'both sides meet after the turn');
    assert.equal(await readFile(path.join(app.project, 'half.txt'), 'utf8'), 'half finished\n');
  } finally { await app.close(); }
});

test('a closed chat ends there, at the latest when its computer is reached again', { ...options, skip: options.skip || (windows || !hasTmux) && 'tmux is not available' }, async () => {
  const app = await fixture();
  try {
    const alive = id => { try { execFileSync('tmux', ['-S', path.join(app.home, 'mrmak/.run/tmux'), 'has-session', '-t', `=mrmak-${id}`], { stdio: 'pipe' }); return true; } catch { return false; } };
    const item = id => app.service.sessions.get(id), close = id => app.request(`/sessions/${id}`, {}, 'DELETE');
    const chat = await app.open(); assert.equal(chat.http, 201, chat.error); await app.screen(chat.id, 'READY new'); assert.equal(alive(chat.id), true);
    assert.equal((await close(chat.id)).http, 200); await until(() => !alive(chat.id) && !item(chat.id).endThere, 'it ends there');
    // Reopened right after closing, it waits for that end instead of being ended by it.
    assert.equal((await app.request(`/sessions/${chat.id}/resume`, {})).http, 200); await app.screen(chat.id, 'READY'); await close(chat.id);
    assert.equal((await app.request(`/sessions/${chat.id}/resume`, {})).http, 200); await until(() => alive(chat.id), 'it runs again'); await new Promise(resolve => setTimeout(resolve, 1500)); assert.equal(alive(chat.id), true);
    // Closed without a connection: the service answers on, remembers it over a restart and ends it at the next contact.
    await writeFile(path.join(app.home, 'offline'), ''); item(chat.id).process.kill('SIGKILL'); await until(() => !item(chat.id).process, 'the connection drops'); assert.equal(alive(chat.id), true);
    assert.equal((await close(chat.id)).http, 200); await until(() => !item(chat.id).ending, 'the attempt is over', 40_000);
    assert.equal(item(chat.id).endThere, true); assert.equal(alive(chat.id), true); assert.equal((await app.request('/bootstrap')).http, 200);
    await app.restart(); assert.equal(item(chat.id).endThere, true);
    await rm(path.join(app.home, 'offline')); await app.request('/remote/collect', {}); await until(() => !alive(chat.id) && !item(chat.id).endThere, 'it ends there now');
  } finally { await app.close(); }
});

test('a folder without Git is set up first, and everything returns', options, async () => {
  // Outside this repository, whose Git would otherwise own the folder.
  const app = await fixture(), outside = await mkdtemp(path.join(os.tmpdir(), 'mrmak-plain-')), plain = path.join(outside, 'Plain App');
  try {
    await mkdir(path.join(plain, 'data'), { recursive: true }); await writeFile(path.join(plain, 'app.py'), 'print(1)\n'); await writeFile(path.join(plain, '.env'), 'KEY=1\n'); await writeFile(path.join(plain, 'data', 'big.bin'), Buffer.alloc(21 * 1024 * 1024));
    const asked = await app.open({ cwd: plain }); assert.equal(asked.http, 409, asked.error); assert.equal(asked.details.kind, 'setup'); assert.equal(asked.details.files, 3);
    assert.deepEqual(asked.details.heavy.map(item => item.path), ['data/big.bin']); assert.equal(existsSync(path.join(plain, '.git')), false);
    const chat = await app.open({ cwd: plain, setup: { exclude: ['data/big.bin'] } }); assert.equal(chat.http, 201, chat.error);
    await app.screen(chat.id, 'READY new');
    const clone = path.join(app.home, chat.remote.dir);
    assert.equal(existsSync(path.join(clone, 'app.py')), true); assert.equal(existsSync(path.join(clone, '.env')), false); assert.equal(existsSync(path.join(clone, 'data')), false);
    assert.equal(git(plain, 'remote'), ''); assert.equal(git(plain, 'status', '--porcelain'), '');
    app.service.sessions.input(chat.id, 'write result.txt ok\r');
    await until(() => existsSync(path.join(plain, 'result.txt')), 'the result returns');
  } finally { await app.close(); await rm(outside, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); }
});

test('King starts a chat on the computer the user names, with its first message, and asks before it takes changes along', options, async () => {
  const world = await fixture();
  try {
    const king = (name, args) => world.service.coordinator.execute(name, args, 'king', '');
    const { computers } = await king('list_computers', { cwd: world.project });
    assert.equal(computers[0].name, 'mini'); assert.equal(computers[0].reachable, true); assert.ok(computers[0].agents.includes('claude'));
    await assert.rejects(king('open_chat', { agent: 'claude', name: 'Boss fight', cwd: world.project, computer: 'elsewhere' }), /not set up/);
    await writeFile(path.join(world.project, 'game.txt'), 'open change\n');
    const start = { agent: 'claude', name: 'Boss fight', cwd: world.project, computer: 'MINI' };
    await assert.rejects(king('open_chat', start), error => error.details?.kind === 'uncommitted');
    const chat = await king('open_chat', { ...start, answers: { commit: true } });
    assert.equal(chat.remote.host, 'mini'); assert.equal(world.started.length, 0); assert.equal(git(world.project, 'status', '--porcelain'), '');
    await world.screen(chat.id, 'READY');
    await king('close_chat', { id: chat.id }); assert.equal(world.service.sessions.get(chat.id).open, false);
  } finally { await world.close(); }
});

test('new commits are pulled only when nothing here is at risk', options, async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'pull-test-')), first = path.join(base, 'first'), second = path.join(base, 'second'), hub = path.join(base, 'hub.git');
  try {
    await repository(first);
    assert.equal((await pullUpstream(first)).state, 'none');
    git(base, 'clone', '-q', '--bare', first, hub); git(base, 'clone', '-q', hub, second);
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false']]) git(second, 'config', key, value);
    git(first, 'remote', 'add', 'origin', hub); git(first, 'fetch', '-q'); git(first, 'branch', '-q', '-u', 'origin/main');
    const publish = async text => { git(second, 'pull', '-q', '--no-rebase'); await writeFile(path.join(second, 'game.txt'), text); git(second, 'commit', '-qam', text.trim()); git(second, 'push', '-q'); };
    assert.equal((await pullUpstream(first)).state, 'current');
    await publish('new\n');
    const pulled = await pullUpstream(first); assert.equal(pulled.state, 'updated'); assert.match(pulled.message, /1 new commit from origin\/main/);
    assert.equal(await readFile(path.join(first, 'game.txt'), 'utf8'), 'new\n');
    await publish('newer\n'); await writeFile(path.join(first, 'game.txt'), 'unsaved\n');
    assert.equal((await pullUpstream(first)).state, 'blocked'); assert.equal(await readFile(path.join(first, 'game.txt'), 'utf8'), 'unsaved\n');
    git(first, 'commit', '-qam', 'mine');
    assert.equal((await pullUpstream(first)).state, 'conflict'); assert.equal(git(first, 'status', '--porcelain'), '');
    git(first, 'remote', 'set-url', 'origin', path.join(base, 'missing.git'));
    assert.equal((await pullUpstream(first)).state, 'offline');
  } finally { await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); }
});
});
