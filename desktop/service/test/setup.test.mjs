import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inventory } from '../agents.mjs';
import { McpInventory } from '../mcp.mjs';
import { isWindows } from '../platform.mjs';
import { setupInfo } from '../setup.mjs';

// Stand-ins for the CLIs. An exit code answers the sign-in question.
async function computer(t, commands) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'mrmak-setup-')), bin = path.join(base, 'bin'); await mkdir(bin);
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const [name, code] of Object.entries(commands)) {
    const file = path.join(bin, isWindows ? `${name}.cmd` : name);
    await writeFile(file, isWindows ? `@exit /b ${code}\r\n` : `#!/bin/sh\nexit ${code}\n`); await chmod(file, 0o755);
  }
  const system = isWindows ? path.join(process.env.SystemRoot, 'System32') : '/bin';
  return { base, env: { ...process.env, PATH: `${bin}${path.delimiter}${system}`, Path: undefined, LOCALAPPDATA: path.join(base, 'local'), APPDATA: path.join(base, 'roaming') } };
}
const nobody = { places: () => [] };

test('setup names a missing program, a missing sign-in and an app without its terminal program', async t => {
  const { base, env } = await computer(t, { codex: 0, claude: 1 });
  if (isWindows) { const app = path.join(base, 'local/Programs/antigravity'); await mkdir(app, { recursive: true }); await writeFile(path.join(app, 'Antigravity.exe'), ''); }
  const { items } = await setupInfo({ env, settings: { defaultAgent: 'claude' }, remote: nobody }), of = id => items.find(item => item.id === id);
  assert.equal(of('codex').state, 'ready'); assert.equal(of('codex').command, undefined); assert.equal(of('codex').optional, true);
  assert.equal(of('claude').state, 'sign-in'); assert.equal(of('claude').optional, false); assert.match(of('claude').signIn, /claude.*auth login$/);
  if (isWindows) {
    const found = inventory(env).find(item => item.id === 'antigravity'); assert.deepEqual([found.available, found.appOnly], [false, true]);
    assert.equal(of('antigravity').state, 'missing'); assert.match(of('antigravity').note, /app is installed, but its terminal program is missing/); assert.match(of('antigravity').command, /antigravity\.google/);
  }
});

test('a Codex sign-in that can no longer be used is reported', async t => {
  const { env } = await computer(t, { codex: 0 }), codex = async state => (await setupInfo({ env, settings: { defaultAgent: 'claude' }, remote: nobody, accounts: { check: async () => ({ state }) } })).items.find(item => item.id === 'codex');
  assert.equal((await codex('ready')).state, 'ready'); const old = await codex('expired'); assert.equal(old.state, 'sign-in'); assert.match(old.note, /has expired/); assert.equal(old.account, true);
});

test('setup says what other computers lack', async t => {
  const { env } = await computer(t, { claude: 0 }), places = [{ id: 'a', name: 'Mini' }, { id: 'b', name: 'Tower' }];
  const remote = { places: () => places, status: async place => place.id === 'a' ? { ...place, reachable: true, continues: false, agents: ['codex'], error: null } : { ...place, reachable: false, agents: [], error: 'Tower is not reachable.' } };
  const { items } = await setupInfo({ env, settings: { defaultAgent: 'claude', computers: places }, remote });
  const [mini, tower] = ['computer:a', 'computer:b'].map(id => items.find(item => item.id === id));
  assert.equal(mini.state, 'missing'); assert.match(mini.note, /Installed there: Codex\. Your default agent, Claude Code, is missing there\..*Install tmux/);
  assert.deepEqual([tower.state, tower.note, tower.optional], ['missing', 'Tower is not reachable.', false]);
});

test('a Git that is too old is named, here and on another computer', { skip: isWindows && 'needs a shell script as git' }, async t => {
  const { base, env } = await computer(t, { claude: 0 }), places = [{ id: 'a', name: 'Mini' }, { id: 'b', name: 'Tower' }];
  const remote = { places: () => places, status: async place => ({ ...place, reachable: true, continues: true, agents: ['claude'], error: null, git: place.id === 'a' ? 'git version 2.34.1' : 'git version 2.53.0' }) };
  const check = async version => { await writeFile(path.join(base, 'bin', 'git'), `#!/bin/sh\necho "git version ${version}"\n`); await chmod(path.join(base, 'bin', 'git'), 0o755); const { items } = await setupInfo({ env, settings: { defaultAgent: 'claude', computers: places }, remote }); return id => items.find(item => item.id === id); };
  const old = await check('2.30.2');
  assert.deepEqual([old('git').state, old('git').optional], ['outdated', false]); assert.match(old('git').note, /Git 2\.30\.2 on this computer is too old.*2\.38/);
  assert.deepEqual([old('computer:a').state, old('computer:a').optional], ['outdated', false]); assert.match(old('computer:a').note, /Git 2\.34\.1 on Mini is too old/);
  assert.equal(old('computer:b').state, 'ready'); assert.equal((await check('2.38.0'))('git').state, 'ready');
});

test('MCP reads the servers of the project it is asked about', async t => {
  const { base } = await computer(t, {}), folders = ['bruny', 'game'].map(name => path.join(base, name));
  for (const folder of folders) { await mkdir(folder); await writeFile(path.join(folder, '.mcp.json'), JSON.stringify({ mcpServers: { [`${path.basename(folder)}-tools`]: { url: 'https://example.test/mcp' } } })); }
  const mcp = new McpInventory(folders[0], { home: base, env: {} }), names = async folder => (await mcp.list(folder)).servers.map(item => item.name);
  assert.deepEqual(await names(), ['bruny-tools']); assert.deepEqual(await names(folders[1]), ['game-tools']);
});
