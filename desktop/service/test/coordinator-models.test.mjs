// The model behind King: listed by each CLI, saved per agent, and handed to the CLI that
// answers. Stand-ins replace the three CLIs; no account and no paid request is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { antigravityModels, coordinatorModel, coordinatorModels, listCoordinatorModels, validCoordinatorModel } from '../coordinator-models.mjs';
import { Coordinator } from '../coordinator.mjs';
import { isWindows } from '../platform.mjs';
import { createService } from '../server.mjs';

const CLI = `import { createInterface } from 'node:readline'; import { appendFileSync } from 'node:fs'; import path from 'node:path';
const args = process.argv.slice(2), name = path.basename(process.argv[1], '.mjs'), log = value => appendFileSync(process.env.CLI_LOG, JSON.stringify({ name, ...value }) + '\\n'), say = value => console.log(JSON.stringify(value));
log({ args });
if (args[0] === 'models') { console.log('gemini-3.1-pro-high          Gemini 3.1 Pro (High)\\ngemini-pro-orchestrator      Orchestrator'); process.exit(0); }
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  if (name === 'claude') { say({ type: 'result', subtype: 'success', result: 'Hello.' }); continue; }
  if (name === 'agy') { say({ event: 'result', result: { status: 'SUCCESS', response: 'Hello.' } }); continue; }
  log({ method: message.method, model: message.params?.model });
  if (message.id == null) continue;
  const result = message.method === 'thread/start' ? { thread: { id: 't' } } : message.method === 'turn/start' ? { turn: { id: 'u' } }
    : message.method !== 'model/list' ? {} : message.params.cursor ? { data: [{ id: 'two', model: 'gpt-two', displayName: 'GPT Two' }], nextCursor: null } : { data: [{ id: 'one', model: 'gpt-one', displayName: 'GPT One' }, { id: 'old', model: 'gpt-old', displayName: 'Old', hidden: true }], nextCursor: 'next' };
  say({ id: message.id, result });
  if (message.method === 'turn/start') { say({ method: 'item/completed', params: { threadId: 't', item: { type: 'agentMessage', text: 'Hello.' } } }); say({ method: 'turn/completed', params: { threadId: 't', turn: { status: 'completed' } } }); }
}`;

async function fixture(t) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'mrmak-king-model-')), bin = path.join(base, 'bin'), log = path.join(base, 'log');
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await mkdir(bin); await mkdir(path.join(base, 'workspace')); await writeFile(path.join(base, 'workspace/workspace.json'), '{"entities":[]}'); await writeFile(log, '');
  for (const name of ['claude', 'codex', 'agy']) {
    const code = path.join(bin, `${name}.mjs`), file = path.join(bin, isWindows ? `${name}.cmd` : name);
    await writeFile(code, CLI); await writeFile(file, isWindows ? `@"${process.execPath}" "${code}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${code}" "$@"\n`); await chmod(file, 0o755);
  }
  const values = { PATH: `${bin}${path.delimiter}${process.env.PATH}`, CLI_LOG: log, CLAUDE_CONFIG_DIR: path.join(base, 'claude-home') };
  const before = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values); t.after(() => { for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  return { base, entries: async () => (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) };
}

test('only model names are kept, per agent, and never something like an option', () => {
  for (const value of ['opus', 'claude-opus-5-6[1m]', 'openai/gpt-5.5', 'gemini-3.1-pro-high']) assert.ok(validCoordinatorModel(value), value);
  for (const value of ['', '--model', '-x', 'a b', 'a;b', 'a"b', null, 5, 'x'.repeat(200)]) assert.ok(!validCoordinatorModel(value), String(value));
  assert.deepEqual(coordinatorModels({ claude: 'opus', codex: '--yolo', kimi: 'k2', antigravity: null }), { claude: 'opus' });
  for (const value of [null, 'opus', ['opus'], undefined]) assert.deepEqual(coordinatorModels(value), {});
  // The entry in .env names a Codex model; a choice in the window wins.
  assert.equal(coordinatorModel({ coordinatorModel: 'gpt-env' }, 'codex'), 'gpt-env'); assert.equal(coordinatorModel({ coordinatorModel: 'gpt-env' }, 'claude'), null);
  assert.equal(coordinatorModel({ coordinatorModel: 'gpt-env', coordinatorModels: { codex: 'gpt-one' } }, 'codex'), 'gpt-one');
  assert.deepEqual(antigravityModels('Available models:\n  gemini-a-high    Gemini A (High)\r\n\nnothing here\n'), [{ id: 'gemini-a-high', name: 'Gemini A (High)' }]);
});

test('each request runs on the chosen model, and another choice starts King again', { timeout: 60_000 }, async t => {
  const { base, entries } = await fixture(t), settings = { coordinatorAgent: 'claude', coordinatorModels: { claude: 'claude-sonnet-5-6', codex: 'gpt-one', antigravity: 'gemini-3.1-pro-high' } };
  const king = await new Coordinator({ repo: base, stateDir: path.join(base, 'state'), settings: () => settings, context: () => ({}), execute: async () => ({}) }).init(); t.after(() => king.close());
  let count = 0; const ask = async () => { const result = await king.ask({ id: `op-${++count}`, text: 'hello' }); assert.equal(result.status, 'completed', result.result); };
  const starts = async name => (await entries()).filter(item => item.name === name && item.args).map(({ args }) => ({ model: args.includes('--model') ? args[args.indexOf('--model') + 1] : null, effort: args.includes('--effort') }));
  await ask(); await ask(); assert.deepEqual(await starts('claude'), [{ model: 'claude-sonnet-5-6', effort: true }]);
  settings.coordinatorModels = { ...settings.coordinatorModels, claude: 'haiku' }; await ask(); assert.equal((await starts('claude')).at(-1).model, 'haiku');
  settings.coordinatorModels = { codex: 'gpt-one', antigravity: 'gemini-3.1-pro-high' }; await ask(); assert.equal((await starts('claude')).at(-1).model, null);
  // An Antigravity model carries its effort in the name.
  settings.coordinatorAgent = 'antigravity'; await ask(); assert.deepEqual(await starts('agy'), [{ model: 'gemini-3.1-pro-high', effort: false }]);
  settings.coordinatorAgent = 'codex'; await ask(); await ask();
  const threads = async () => (await entries()).filter(item => item.method === 'thread/start').map(item => item.model ?? null);
  assert.deepEqual(await threads(), ['gpt-one']);
  settings.coordinatorModels = { codex: 'gpt-two' }; await ask(); settings.coordinatorModels = {}; await ask(); assert.deepEqual(await threads(), ['gpt-one', 'gpt-two', null]);
  // A choice made while King is still starting is not lost.
  settings.coordinatorAgent = 'claude'; const preparing = king.start(); settings.coordinatorModels = { claude: 'opus' }; await ask(); await preparing;
  assert.deepEqual((await starts('claude')).slice(-2).map(item => item.model), [null, 'opus']);
});

test('the window lists and saves models, King can do the same, and the choice survives a restart', { timeout: 60_000 }, async t => {
  const { base, entries } = await fixture(t), open = () => createService({ repo: base, uiDir: base, mcpOptions: { home: base, env: {} } });
  let service = await open(); t.after(() => service.close());
  const call = async (route, data) => { const response = await fetch(`${service.origin}/api${route}`, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, ...(data && { body: JSON.stringify(data) }) }); return { ok: response.ok, ...await response.json() }; };
  assert.deepEqual((await call('/coordinator/models?agent=codex')).models, [{ id: 'gpt-one', name: 'GPT One' }, { id: 'gpt-two', name: 'GPT Two' }]);
  assert.deepEqual((await call('/coordinator/models?agent=antigravity')).models.map(item => item.id), ['gemini-3.1-pro-high', 'gemini-pro-orchestrator']);
  assert.deepEqual((await call('/coordinator/models?agent=claude')).models.map(item => item.id), ['opus', 'sonnet', 'haiku']);
  await call('/coordinator/models?agent=codex'); assert.equal((await entries()).filter(item => item.name === 'codex' && item.args).length, 1, 'the list is kept for a while');
  assert.equal((await call('/coordinator/models?agent=kimi')).ok, false);
  await call('/settings', { coordinatorAgent: 'claude', coordinatorModels: { claude: 'opus', codex: '--bad' } });
  assert.equal(service.coordinator.model, 'opus'); assert.equal((await service.coordinator.execute('get_app_settings', {})).model, 'opus');
  await service.coordinator.execute('update_settings', { coordinatorModel: 'sonnet' }, 'fixture', ''); assert.equal(service.coordinator.model, 'sonnet');
  await service.coordinator.execute('update_settings', { coordinatorAgent: 'codex', coordinatorModel: 'gpt-two' }, 'fixture', ''); assert.equal(service.coordinator.model, 'gpt-two');
  await assert.rejects(service.coordinator.execute('update_settings', { coordinatorModel: '--bad' }, 'fixture', ''), /list_king_models/); assert.equal(service.coordinator.model, 'gpt-two');
  assert.equal((await service.coordinator.execute('list_king_models', { agent: 'antigravity' }, 'fixture', '')).models.length, 2);
  await service.close(); service = await open();
  assert.equal(service.coordinator.agent, 'codex'); assert.deepEqual((await call('/bootstrap')).settings.coordinatorModels, { claude: 'sonnet', codex: 'gpt-two' });
  await service.coordinator.execute('update_settings', { coordinatorAgent: 'claude', coordinatorModel: 'default' }, 'fixture', ''); assert.equal(service.coordinator.model, null);
});
