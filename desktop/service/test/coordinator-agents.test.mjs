import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ToolServer, coordinatorAgent } from '../coordinator-agents.mjs';
import { Coordinator, coordinatorTools } from '../coordinator.mjs';
import { isWindows } from '../platform.mjs';
import { createService } from '../server.mjs';

// One stand-in for both CLIs: it reads its tool server from the file it was given, calls
// a tool when the request says so, and answers in the CLI's own format.
const CLI = `import { createInterface } from 'node:readline'; import { readFileSync, appendFileSync } from 'node:fs'; import path from 'node:path';
const args = process.argv.slice(2), after = name => args[args.indexOf(name) + 1], claude = args.includes('--mcp-config');
const { bruny } = JSON.parse(readFileSync(claude ? after('--mcp-config') : path.join('.agents', 'mcp_config.json'), 'utf8')).mcpServers;
appendFileSync(process.env.CLI_LOG, JSON.stringify({ start: args, cwd: process.cwd() }) + '\\n');
const rpc = async (method, params) => (await (await fetch(bruny.url || bruny.serverUrl, { method: 'POST', headers: { ...bruny.headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line), content = message.message.content, text = typeof content === 'string' ? content : content[0].text, request = text.split('LATEST USER REQUEST:\\n')[1];
  appendFileSync(process.env.CLI_LOG, JSON.stringify({ text, blocks: Array.isArray(content) ? content.map(item => item.type) : null }) + '\\n');
  if (request.startsWith('crash')) { console.error('Not signed in.'); process.exit(1); }
  let answer = 'Hello.', bad = request.startsWith('fail');
  if (request.startsWith('list')) { const { tools } = await rpc('tools/list', {}); const { content, isError } = await rpc('tools/call', { name: 'list_chats', arguments: {} }); answer = tools.length + ' tools, ' + content[0].text + ', ' + isError; }
  console.log(JSON.stringify(claude ? { type: 'result', subtype: bad ? 'error_during_execution' : 'success', is_error: bad, result: bad ? 'Limit reached.' : answer } : { event: 'result', result: bad ? { status: 'ERROR', error: 'Limit reached.' } : { status: 'SUCCESS', response: answer } }));
}`;
async function fixture(t, agent) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'mrmak-talk-')), bin = path.join(base, 'bin'), stateDir = path.join(base, 'state'), log = path.join(base, 'log');
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await mkdir(bin); await mkdir(stateDir); await writeFile(log, '');
  const name = agent === 'claude' ? 'claude' : 'agy', code = path.join(bin, `${name}.mjs`), file = path.join(bin, isWindows ? `${name}.cmd` : name);
  await writeFile(code, CLI); await writeFile(file, isWindows ? `@"${process.execPath}" "${code}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${code}" "$@"\n`); await chmod(file, 0o755);
  const before = { PATH: process.env.PATH, CLI_LOG: process.env.CLI_LOG };
  Object.assign(process.env, { PATH: `${bin}${path.delimiter}${process.env.PATH}`, CLI_LOG: log }); t.after(() => { for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  const settings = { coordinatorAgent: agent }, calls = [];
  const coordinator = await new Coordinator({ repo: base, stateDir, settings: () => settings, context: () => ({}), orientation: async () => 'ORIENTATION', execute: async (tool, args, id) => { calls.push([tool, args, id]); return [{ id: 'one' }]; } }).init();
  t.after(() => coordinator.close());
  return { base, stateDir, settings, calls, coordinator, entries: async () => (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) };
}

for (const agent of ['claude', 'antigravity']) test(`Talk works through ${agent}, with Bruny's tools only`, { timeout: 60_000 }, async t => {
  const { coordinator, calls, settings, stateDir, base, entries } = await fixture(t, agent);
  const picture = path.join(base, 'a.png'); await writeFile(picture, 'x');
  const first = await coordinator.ask({ id: 'op-1', text: 'list the chats', images: [picture] });
  assert.equal(first.status, 'completed', first.result); assert.equal(first.result, `${coordinatorTools.length} tools, [{"id":"one"}], false`); assert.deepEqual(calls, [['list_chats', {}, 'op-1']]);
  // The same process answers the next request, and an error is told as one.
  assert.equal((await coordinator.ask({ id: 'op-2', text: 'hello' })).result, 'Hello.');
  let lines = await entries(); assert.equal(lines.filter(item => item.start).length, 1);
  const { start, cwd } = lines[0], value = name => start[start.indexOf(name) + 1];
  assert.equal(path.basename(cwd), 'coordinator'); assert.equal(value('--effort'), 'medium');
  assert.ok(!start.join(' ').includes(coordinator.tools.token), 'the token is not in the process list');
  if (agent === 'claude') {
    assert.ok(start.includes('--tools=') && start.includes('--strict-mcp-config') && start.includes('--setting-sources=')); assert.equal(value('--permission-mode'), 'dontAsk');
    assert.match(await readFile(value('--system-prompt-file'), 'utf8'), /You are Bruny[\s\S]*ORIENTATION/); assert.deepEqual(lines[1].blocks, ['text', 'image']);
  } else {
    const { permissions } = JSON.parse(await readFile(value('--settings'), 'utf8')); assert.ok(permissions.deny.includes('command(*)') && permissions.deny.includes('write_file(*)')); assert.equal(permissions.allow[0], 'mcp(bruny/*)');
    assert.match(lines[1].text, /You are Bruny[\s\S]*ORIENTATION/); assert.doesNotMatch(lines[2].text, /ORIENTATION/); assert.ok(!start.includes('--dangerously-skip-permissions'));
  }
  const failed = await coordinator.ask({ id: 'op-3', text: 'fail now' }); assert.equal(failed.status, 'failed'); assert.match(failed.result, /Limit reached/);
  const crashed = await coordinator.ask({ id: 'op-4', text: 'crash now' }); assert.match(crashed.result, /Not signed in/);
  // The next request starts it again; another effort does so too.
  settings.coordinatorEffort = 'high'; assert.equal((await coordinator.ask({ id: 'op-5', text: 'hello' })).status, 'completed');
  lines = (await entries()).filter(item => item.start); assert.equal(lines.at(-1).start[lines.at(-1).start.indexOf('--effort') + 1], 'high'); assert.ok(stateDir);
});

test('the tool server answers only its own agent, and only during a request', async t => {
  const server = new ToolServer(coordinatorTools, async () => ({ success: true, text: '{}' })); t.after(() => server.close()); await server.start();
  const post = headers => fetch(server.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' }).then(response => response.status);
  const Authorization = `Bearer ${server.token}`;
  assert.equal(await post({}), 401); assert.equal(await post({ Authorization: 'Bearer x' }), 401); assert.equal(await post({ Authorization, Origin: 'https://example.test' }), 401); assert.equal(await post({ Authorization }), 200);
  const coordinator = new Coordinator({ repo: os.tmpdir(), stateDir: os.tmpdir(), execute: async () => assert.fail('nothing was asked'), context: () => ({}) });
  assert.equal((await coordinator.call('list_chats', {})).success, false);
});

test('Talk uses the chosen agent, otherwise the first installed one', async t => {
  const has = (...names) => name => names.includes(name) && name;
  assert.equal(coordinatorAgent('antigravity', has()), 'antigravity'); assert.equal(coordinatorAgent(undefined, has('codex', 'claude')), 'codex'); assert.equal(coordinatorAgent('kimi', has('claude', 'agy')), 'claude'); assert.equal(coordinatorAgent(null, has('agy')), 'antigravity'); assert.equal(coordinatorAgent(null, has()), 'codex');
  const repo = await mkdtemp(path.join(os.tmpdir(), 'mrmak-talk-settings-')); await mkdir(path.join(repo, 'workspace')); await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
  const service = await createService({ repo, uiDir: repo, mcpOptions: { home: repo, env: {} } }); t.after(async () => { await service.close(); await rm(repo, { recursive: true, force: true }); });
  const set = coordinatorAgent => fetch(`${service.origin}/api/settings`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ coordinatorAgent }) });
  await set('claude'); assert.equal(service.coordinator.agent, 'claude'); await set('shell'); assert.equal(service.coordinator.agent, 'claude'); assert.equal((await service.coordinator.execute('get_app_settings', {})).agent, 'Claude Code');
});
