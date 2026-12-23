import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Accounts, accountEnvironment, antigravityLimits, claudeLimits, claudeUsage, codexLimits } from '../accounts.mjs';
import { isWindows } from '../platform.mjs';
import { browserArguments, clearProfiles, openPrivately, windowsRoots } from '../private-browser.mjs';
import { createService } from '../server.mjs';

const exists = file => stat(file).then(() => true, () => false);
const json = (file, value) => writeFile(file, JSON.stringify(value));
// A CLI stand-in: `node` runs the given script with the CLI's arguments.
async function program(bin, name, script) {
  const code = path.join(bin, `${name}.mjs`); await writeFile(code, script);
  const file = path.join(bin, isWindows ? `${name}.cmd` : name);
  await writeFile(file, isWindows ? `@"${process.execPath}" "${code}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${code}" "$@"\n`); await chmod(file, 0o755);
}
const CLAUDE = `import { spawnSync } from 'node:child_process'; import { existsSync } from 'node:fs'; import path from 'node:path';
if (process.argv.includes('/usage')) { if (existsSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'usage'))) console.log(JSON.stringify({ type: 'assistant', usage_report: { rate_limits: { limits: [{ kind: 'session', percent: 55, resets_at: '2100-01-01T00:00:00Z' }, { kind: 'weekly_scoped', group: 'weekly', percent: 12, resets_at: '2100-01-01T00:00:00Z', scope: { model: { display_name: 'Opus' } } }] } } })); process.exit(0); }
if (process.argv[3] === 'login') { if (!process.env.NO_BROWSER) spawnSync(process.env.BROWSER, ['https://claude.example/authorize?a=1&redirect_uri=http%3A%2F%2Flocalhost%3A1%2Fcallback'], { stdio: 'ignore' }); console.log('Visit https://claude.example/manual?code=true'); process.stdin.on('data', data => { if (String(data).includes('the-code')) process.exit(0); }); await new Promise(() => setInterval(() => {}, 1000)); }
const signed = !!process.env.CLAUDE_CONFIG_DIR && !process.env.ANTHROPIC_API_KEY; console.log(JSON.stringify({ loggedIn: signed, email: 'work@example.test', subscriptionType: 'max' })); process.exit(signed ? 0 : 1);`;
const CODEX = `import { createInterface } from 'node:readline';
if (process.argv[2] === 'login') process.exit(0);
createInterface({ input: process.stdin }).on('line', line => { const { id, method } = JSON.parse(line); if (id == null) return;
  if (method === 'account/login/start') { console.log(JSON.stringify({ id, result: { loginId: 'l', authUrl: 'https://openai.example/authorize' } })); setTimeout(() => console.log(JSON.stringify({ method: 'account/login/completed', params: { loginId: 'l', success: true } })), 1500); return; }
  const result = method === 'account/read' ? { account: process.env.CODEX_HOME ? { type: 'chatgpt', email: 'x@example.test', planType: 'plus' } : null } : method === 'account/rateLimits/read' ? { rateLimits: { primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 4102444800 }, secondary: { usedPercent: 7, windowDurationMins: 10080, resetsAt: 4102444800 } } } : {};
  console.log(JSON.stringify({ id, result })); });`;
async function fixture(t) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'mrmak-accounts-')), home = path.join(base, 'home'), bin = path.join(base, 'bin'), state = path.join(base, 'state');
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  for (const folder of [bin, state, path.join(home, '.claude/skills/mine'), path.join(home, '.codex')]) await mkdir(folder, { recursive: true });
  await program(bin, 'claude', CLAUDE); await program(bin, 'codex', CODEX);
  const system = isWindows ? path.join(process.env.SystemRoot, 'System32') : '/usr/bin:/bin';
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${system}`, Path: undefined, LOCALAPPDATA: path.join(base, 'l'), APPDATA: path.join(base, 'r'), CLAUDE_CONFIG_DIR: undefined, CODEX_HOME: undefined };
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
  return { base, home, state, env, root: path.join(base, 'accounts') };
}

test('a further account takes over personal settings, but no sign-in or history', async t => {
  const { home, state, env, root } = await fixture(t);
  await json(path.join(home, '.claude/settings.json'), { theme: 'dark', apiKeyHelper: 'secret.sh', env: { ANTHROPIC_API_KEY: 'k', KEEP: '1' } });
  await json(path.join(home, '.claude/.credentials.json'), { token: 'x' }); await writeFile(path.join(home, '.claude/skills/mine/SKILL.md'), '# Mine');
  await json(path.join(home, '.claude.json'), { oauthAccount: { emailAddress: 'me@example.test' }, mcpServers: { docs: { url: 'https://example.test' } } });
  await writeFile(path.join(home, '.codex/config.toml'), 'model = "x"\n'); await json(path.join(home, '.codex/auth.json'), { tokens: 'x' });
  const accounts = await new Accounts({ stateDir: state, root, home, env: () => env }).init();
  const work = await accounts.add({ agent: 'claude', name: 'Work' }), folder = accounts.home('claude', work.id);
  assert.deepEqual(JSON.parse(await readFile(path.join(folder, 'settings.json'), 'utf8')), { theme: 'dark', env: { KEEP: '1' } });
  assert.deepEqual(JSON.parse(await readFile(path.join(folder, '.claude.json'), 'utf8')), { mcpServers: { docs: { url: 'https://example.test' } } });
  assert.equal(await exists(path.join(folder, 'skills/mine/SKILL.md')), true); assert.equal(await exists(path.join(folder, '.credentials.json')), false);
  const second = await accounts.add({ agent: 'codex', name: 'Second' }), codex = accounts.home('codex', second.id);
  assert.equal(await exists(path.join(codex, 'config.toml')), true); assert.equal(await exists(path.join(codex, 'auth.json')), false);
  await assert.rejects(accounts.add({ agent: 'claude', name: 'work' }), /already has this name/); await assert.rejects(accounts.add({ agent: 'kimi', name: 'x' }), /Claude Code or Codex/);
  // The list survives a restart; the usual account has no folder of its own.
  const again = await new Accounts({ stateDir: state, root, home, env: () => env }).init();
  assert.deepEqual(again.list('claude').map(item => [item.name, item.main]), [['Main account', true], ['Work', false]]); assert.equal(again.home('claude', 'main'), undefined);
  assert.throws(() => again.home('claude', 'gone'), /was removed/);
});

test('each account is asked in its own folder, and a key in the environment does not sign it in', async t => {
  const { home, state, env, root } = await fixture(t), sessions = [];
  env.ANTHROPIC_API_KEY = 'k';
  const accounts = await new Accounts({ stateDir: state, root, home, env: () => env, sessions: () => sessions }).init();
  const work = await accounts.add({ agent: 'claude', name: 'Work' }), second = await accounts.add({ agent: 'codex', name: 'Second' });
  assert.equal((await accounts.check('claude')).state, 'signed-out'); assert.equal((await accounts.check('codex')).state, 'expired');
  const signed = await accounts.check('claude', work.id); assert.deepEqual([signed.state, signed.plan, signed.limits], ['ready', 'max', undefined]);
  assert.deepEqual((await accounts.check('codex', second.id)).limits.map(item => [item.label, item.used]), [['5 hours', 40], ['Week', 7]]);
  // Claude's limits come from the newest chat of that account.
  await mkdir(path.join(state, 'claude-status')); const report = (id, used, limitsAt) => json(path.join(state, 'claude-status', `${id}.json`), { limits: { five_hour: { used_percentage: used, resets_at: 4102444800 } }, limitsAt });
  await report('a', 10, 1000); await report('b', 30, 2000); await report('c', 90, 3000);
  sessions.push({ id: 'a', agent: 'claude', account: work.id }, { id: 'b', agent: 'claude', account: work.id }, { id: 'c', agent: 'claude' });
  assert.equal((await accounts.check('claude', work.id)).limits[0].used, 30);
  // What Claude Code itself reports comes first, without any chat.
  await writeFile(path.join(accounts.home('claude', work.id), 'usage'), '');
  assert.deepEqual((await accounts.check('claude', work.id, { fresh: true })).limits.map(item => [item.label, item.used]), [['5 hours', 55], ['Week · Opus', 12]]);
  sessions[0].status = 'running'; await assert.rejects(accounts.remove('claude', work.id), /A chat is open/);
  sessions[0].status = 'stopped'; const folder = accounts.home('claude', work.id); await accounts.remove('claude', work.id);
  assert.equal(await exists(folder), false); assert.equal(await exists(path.join(home, '.claude')), true); await assert.rejects(accounts.remove('claude', 'main'), /no longer exists/);
});

test('limits read the same from every agent, and a window that started again is empty', () => {
  const now = Date.parse('2026-12-23T12:00:00Z'), later = now / 1000 + 3600, before = now / 1000 - 60;
  assert.deepEqual(claudeLimits({ five_hour: { used_percentage: 41.6, resets_at: later }, seven_day: { used_percentage: 80, resets_at: before } }, now), [{ label: '5 hours', used: 42, resetsAt: '2026-12-23T13:00:00.000Z' }, { label: 'Week', used: 0, resetsAt: null }]);
  assert.deepEqual(claudeLimits(undefined, now), []); assert.deepEqual(codexLimits({ rateLimits: { primary: null, secondary: null } }, now), []);
  assert.deepEqual(antigravityLimits({ command: { data: { groups: [{ name: 'Gemini', buckets: [{ window: '5h', remaining_fraction: 0.75, reset_time: '2026-12-23T13:00:00Z' }] }] } } }, now), [{ label: 'Gemini · 5 hours', used: 25, resetsAt: '2026-12-23T13:00:00.000Z' }]);
  assert.equal(accountEnvironment('claude', undefined, process.env), process.env); assert.equal(accountEnvironment('codex', '/x', { CODEX_ACCESS_TOKEN: 'k' }).CODEX_ACCESS_TOKEN, undefined);
});

const settle = async (check, message) => { for (const end = Date.now() + 15_000; !check();) { assert.ok(Date.now() < end, message); await new Promise(resolve => setTimeout(resolve, 50)); } };
test('a sign-in opens its page in a clean window, never in the usual browser', async t => {
  const { home, state, env, root } = await fixture(t), opened = [];
  let browser = 'Chrome';
  const accounts = await new Accounts({ stateDir: state, root, home, env: () => env, openPage: async url => { opened.push(url); return browser; } }).init(); t.after(() => accounts.close?.());
  const work = await accounts.add({ agent: 'claude', name: 'Work' }), shown = (agent, id) => accounts.signInState(agent, id);
  await accounts.signIn('claude', work.id); await settle(() => shown('claude', work.id).browser, 'the page opens');
  assert.deepEqual(shown('claude', work.id), { running: true, url: 'https://claude.example/authorize?a=1&redirect_uri=http%3A%2F%2Flocalhost%3A1%2Fcallback', browser: 'Chrome' });
  await assert.rejects(accounts.signIn('codex'), /Finish or cancel/); await accounts.cancel('claude', work.id); assert.deepEqual(shown('claude', work.id), { running: false });
  // A CLI that only prints its address needs the code; without a browser the link is offered.
  env.NO_BROWSER = '1'; browser = null; await accounts.signIn('claude', work.id); await settle(() => shown('claude', work.id).browser === null, 'the printed address is used');
  assert.deepEqual(shown('claude', work.id), { running: true, url: 'https://claude.example/manual?code=true', browser: null, code: true });
  accounts.code('claude', work.id, 'the-code'); await settle(() => !shown('claude', work.id).running, 'the code ends the sign-in');
  // Codex says itself when it is done.
  browser = 'Edge'; const second = await accounts.add({ agent: 'codex', name: 'Second' }); await accounts.signIn('codex', second.id);
  await settle(() => shown('codex', second.id).browser === 'Edge', 'Codex opens its page'); assert.equal(opened.at(-1), 'https://openai.example/authorize');
  await settle(() => !shown('codex', second.id).running, 'Codex is signed in');
});

test('a chat with an account that is not signed in opens the clean sign-in, not the CLI', async t => {
  const { home, state, env, root } = await fixture(t), opened = [];
  const accounts = await new Accounts({ stateDir: state, root, home, env: () => env, openPage: async url => { opened.push(url); return 'Chrome'; } }).init(); t.after(() => accounts.close());
  const work = await accounts.add({ agent: 'claude', name: 'Work' });
  await accounts.ready('claude', 'main'); await accounts.ready('claude'); await accounts.ready('claude', work.id); await accounts.ready('shell', work.id); assert.equal(opened.length, 0);
  accounts.look = async () => ({ state: 'signed-out' }); accounts.states.clear();
  await assert.rejects(accounts.ready('claude', work.id), { status: 409, message: /"Work" is not signed in yet/ }); await settle(() => opened.length === 1, 'the clean window opens');
  // Trying again while it waits shows the same page again.
  await settle(() => accounts.signInState('claude', work.id).browser, 'it is open'); await assert.rejects(accounts.ready('claude', work.id), /not signed in yet/); assert.deepEqual([opened.length, opened[1]], [2, opened[0]]);
  await accounts.openAgain('claude', work.id); assert.equal(opened.length, 3);
  await accounts.cancel('claude', work.id); await assert.rejects(accounts.openAgain('claude', work.id), /already ended/);
});

test('Windows browsers are found whatever the case of the variables', () => {
  assert.deepEqual(windowsRoots({ PROGRAMFILES: 'D:\\Apps', 'PROGRAMFILES(X86)': 'D:\\Apps86', LocalAppData: 'D:\\Local' }), ['D:\\Apps', 'D:\\Apps86', 'D:\\Local', 'C:\\Program Files', 'C:\\Program Files (x86)']);
  assert.deepEqual(windowsRoots({}), ['C:\\Program Files', 'C:\\Program Files (x86)']);
});

test('the clean window starts with an empty profile that is deleted afterwards', async t => {
  const { base } = await fixture(t), folder = path.join(base, 'profiles'), url = 'https://claude.example/a?b=c'; await mkdir(folder);
  const file = '/x/chrome', left = async () => (await readdir(folder)).length, runs = [], start = (_file, args) => { const child = new EventEmitter(); runs.push([args, child]); return child; };
  assert.equal(await openPrivately(url, { find: () => null, start, folder }), null); assert.equal(runs.length, 0);
  assert.equal(await openPrivately(url, { find: () => ({ name: 'Chrome', file, flag: '--incognito' }), start, folder }), 'Chrome');
  const [args, child] = runs[0]; assert.ok(args[0].startsWith(`--user-data-dir=${folder}`)); assert.ok(args.includes('--incognito')); assert.equal(args.at(-1), url);
  assert.equal(await left(), 1); child.emit('exit', 0); await new Promise(resolve => setTimeout(resolve, 200)); assert.equal(await left(), 0);
  // One that cannot start is no window.
  assert.equal(await openPrivately(url, { find: () => ({ name: 'Edge', file, flag: '--inprivate' }), start: () => { const broken = new EventEmitter(); queueMicrotask(() => broken.emit('error', new Error('no'))); return broken; }, folder }), null); assert.equal(await left(), 0);
  await mkdir(path.join(folder, 'bruny-sign-in-old')); await mkdir(path.join(folder, 'mine')); await clearProfiles(folder); assert.deepEqual(await readdir(folder), ['mine']);
  assert.deepEqual(browserArguments({ firefox: true }, '/p', url), ['-profile', '/p', '-no-remote', '-private-window', url]);
  for (const bad of ['file:///etc/passwd', '--load-extension=x', 'https://a.example/ --x', 'http://a.example']) assert.throws(() => browserArguments({ flag: '--incognito' }, '/p', bad), /no valid address/);
  assert.deepEqual(claudeUsage(null), []); assert.deepEqual(claudeUsage({ rate_limits: null }), []);
});

test('a chat starts with the default, the project or the chosen account and keeps it', async t => {
  const { base, root } = await fixture(t), repo = path.join(base, 'repo'), project = path.join(base, 'project'); await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(project); await json(path.join(repo, 'workspace/workspace.json'), { entities: [] });
  const service = await createService({ repo, uiDir: repo, accountsRoot: root }); t.after(() => service.close());
  const call = async (route, data, method = data ? 'POST' : 'GET') => (await fetch(`${service.origin}/api${route}`, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data && JSON.stringify(data) })).json();
  service.sessions.accounts.look = async () => ({ state: 'ready' });
  const launched = []; service.sessions.launch = async session => { launched.push([session.account, session.home]); session.status = 'stopped'; };
  const work = await call('/accounts', { agent: 'claude', name: 'Work' }), home = await call('/accounts', { agent: 'claude', name: 'Home' });
  const start = data => call('/sessions', { agent: 'claude', cwd: project, bypass: false, ...data });
  assert.equal((await start({})).account, undefined);
  await call('/accounts/default', { agent: 'claude', id: work.id }); const usual = await start({}); assert.equal(usual.account, work.id);
  assert.equal((await start({ account: 'main' })).account, undefined); assert.equal((await start({ account: home.id })).account, home.id);
  await call('/projects/defaults', { path: project, values: { agent: 'claude', effort: 'high', bypass: false, place: 'local', account: home.id } });
  assert.equal((await start({ quick: true, group: null })).account, home.id);
  assert.match((await start({ account: 'gone' })).error, /was removed/);
  await call(`/sessions/${usual.id}/resume`, {}); assert.deepEqual(launched.at(-1), [work.id, path.join(root, `claude-${work.id}`)]);
  // A removed account leaves the defaults and the project; its chats say why they cannot go on.
  await call('/accounts', { agent: 'claude', id: work.id }, 'DELETE'); await call('/accounts', { agent: 'claude', id: home.id }, 'DELETE');
  const { settings, accounts } = await call('/bootstrap'); assert.deepEqual(settings.defaultAccounts, {}); assert.equal(Object.values(settings.projects)[0].account, undefined); assert.equal(accounts.length, 2);
  assert.match((await call(`/sessions/${usual.id}/resume`, {})).error, /account of this chat was removed/);
});
