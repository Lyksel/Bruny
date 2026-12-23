// King's actions take the routes of the window. Nothing real is started here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { coordinatorTools, openChatArguments } from '../coordinator.mjs';
import { checkedAnswers, computerId, kingAction } from '../king-actions.mjs';
import { createService } from '../server.mjs';

async function fixture(t) {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'mrmak-king-'));
  await mkdir(path.join(repo, 'workspace')); await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
  const sent = [], service = await createService({ repo, uiDir: repo, mcpOptions: { home: repo, env: {} }, native: value => sent.push(value) });
  t.after(async () => { await service.close(); await rm(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const chat = values => { const session = service.sessions.make({ cwd: repo, agent: 'claude', name: 'Boss Fight', open: true, status: 'stopped', ...values }); service.sessions.items.set(session.id, session); return session; };
  return { repo, service, sent, chat, king: (name, args) => service.coordinator.execute(name, args, 'fixture', '') };
}

test('every tool has a unique name and a closed schema, and unknown options are refused', async () => {
  const names = coordinatorTools.map(item => item.name);
  assert.equal(new Set(names).size, names.length);
  for (const { name, description, inputSchema } of coordinatorTools) {
    assert.match(name, /^[a-z_]{1,40}$/); assert.ok(description); assert.equal(inputSchema.additionalProperties, false);
    for (const key of inputSchema.required) assert.ok(inputSchema.properties[key], `${name}.${key}`);
  }
  assert.equal(kingAction('toString', {}, {}), undefined);
  await assert.rejects(kingAction('list_computers', { shell: 'x' }, {}), /Unsupported option: shell/);
  await assert.rejects(kingAction('remove_computer', {}, {}), /Give computer/);
});

test('a place is resolved by name, host or ID, never guessed', () => {
  const computers = [{ id: 'a1', name: 'Mini Server', host: 'miniserver' }];
  for (const value of ['miniserver', 'mini server', 'A1']) assert.equal(computerId(value, computers), 'a1');
  assert.equal(computerId('this computer', computers), 'local'); assert.throws(() => computerId('mini', computers), /Choose local or Mini Server/);
  assert.deepEqual(openChatArguments({ agent: 'claude', name: 'Boss Fight', computer: 'miniserver', task: 'Go', answers: { commit: true } }), { agent: 'claude', name: 'Boss Fight', effort: undefined, cwd: undefined, bypass: undefined, computer: 'miniserver', task: 'Go', answers: { commit: true } });
  for (const answers of [{ remote: {} }, { commit: 'yes' }, [], { setup: true }]) assert.throws(() => checkedAnswers(answers));
});

test('King works with groups, tabs, cards, files and settings like the window', async t => {
  const { repo, service, chat, king } = await fixture(t), one = chat({ id: 'chat-one' });
  await king('move_chat', { id: one.id, group: 'Game' }); assert.equal(one.group, 'Game');
  await king('manage_group', { action: 'rename', name: 'Game', to: 'Fight' }); assert.equal(one.group, 'Fight');
  await king('manage_group', { action: 'color', name: 'Fight', color: '#ffc53d' });
  assert.deepEqual((await king('get_app_settings', {})).settings.groupColors, { Fight: '#ffc53d' });
  await king('color_chat', { id: one.id, color: '#112233' }); assert.equal(one.tabColor, '#112233');
  await king('mark_chat', { id: one.id, unread: true }); assert.equal(one.unread, true);
  const { entity } = await king('create_card', { title: 'Boss Ideas', template: 'research' }), card = await king('read_card', { entityId: entity.id });
  await king('save_card', { entityId: entity.id, revision: card.revision, document: { ...card.document, summary: 'Three phases' } });
  assert.equal((await king('read_card', { entityId: entity.id })).document.summary, 'Three phases');
  const note = path.join(repo, 'note.md'); await writeFile(note, 'old');
  const { revision, text } = await king('read_file', { path: note }); assert.equal(text, 'old');
  await king('save_markdown', { path: note, revision, text: 'new' }); assert.equal(await readFile(note, 'utf8'), 'new');
  await writeFile(path.join(repo, '.env'), 'KEY=secret'); await assert.rejects(king('read_file', { path: path.join(repo, '.env') }), /stay private/);
  await king('update_settings', { terminalFontSize: 16, computer: 'local' });
  assert.equal((await king('get_app_settings', {})).settings.terminalFontSize, 16);
  await assert.rejects(king('update_settings', { chatTheme: 'no-such-theme' }), /chatTheme/);
  assert.equal('pending' in await king('phone_access', { action: 'status' }), false);
  assert.deepEqual((await king('list_computers', {})).computers, []);
  assert.ok(service);
});

test('permissions stay with the user, and typing into a chat follows the same rule as sending', async t => {
  const { repo, chat, king } = await fixture(t), free = chat({ id: 'chat-free', bypass: true });
  await assert.rejects(king('update_settings', { defaultBypass: true }), /Only the user/);
  await assert.rejects(king('set_project_defaults', { path: repo, bypass: true }), /Only the user/);
  for (const [name, args] of [['answer_prompt', { promptId: 'x', choice: 0 }], ['set_chat_model', { model: 'opus' }], ['rewind_chat', { messageId: 'x' }], ['continue_in_fresh_chat', {}]]) await assert.rejects(king(name, { id: free.id, ...args }), /bypass permissions/);
  const usual = chat({ id: 'chat-usual' });
  for (const args of [{}, { choice: 0, cancel: true }]) await assert.rejects(king('answer_prompt', { id: usual.id, promptId: 'x', ...args }), /exactly one/);
});

test('a question before a start reaches King with its details', async t => {
  const { service } = await fixture(t), { coordinator } = service;
  coordinator.active = { operationId: 'fixture' };
  coordinator.execute = async () => { throw Object.assign(new Error('2 files are not committed yet.'), { details: { kind: 'uncommitted', total: 2 } }); };
  const { success, text } = await coordinator.call('open_chat', {}); coordinator.active = null;
  assert.equal(success, false); assert.match(text, /not committed yet[\s\S]*Question for the user[\s\S]*"uncommitted"/);
});
