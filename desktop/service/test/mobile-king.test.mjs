// King on the phone: the phone's own sign-in, one conversation, and no action beyond the phone's.
// The agent behind King is a stub, so nothing real is started and no model is asked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { coordinatorTools } from '../coordinator.mjs';
import { requestPhone } from '../mobile-king.mjs';
import { createService } from '../server.mjs';

async function fixture(t) {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'mrmak-phone-king-')), native = [];
  await mkdir(path.join(repo, 'workspace/report'), { recursive: true });
  await writeFile(path.join(repo, 'workspace/report/index.html'), '<h1>Report</h1>');
  await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'boss-card', title: 'Boss Ideas', folder: 'report', status: 'active', steps: [{ name: 'Report', path: 'index.html' }] }] }));
  const transport = { probe: async () => ({ installed: true, ready: true }), enable: async origin => ({ origin }), disable: async () => {} };
  const service = await createService({ repo, uiDir: repo, mobileOptions: { transport }, mcpOptions: { home: repo, env: {} }, native: value => native.push(value) });
  t.after(async () => { for (const session of service.sessions.items.values()) session.process = null; await service.close(); await rm(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const { mobile, coordinator, sessions } = service;
  await mobile.enable();
  const chat = values => { const session = sessions.make({ id: randomUUID(), cwd: repo, agent: 'claude', name: 'Boss Fight', open: true, status: 'running', ...values }); sessions.items.set(session.id, session); return session; };
  // `turn` plays the agent: it gets the prompt and King's tools, and returns the answer.
  const king = { turn: async () => 'Done.', prompts: [] };
  coordinator.start = async () => { coordinator.stream ||= { close() {}, turn: async prompt => { king.prompts.push(prompt); return king.turn((name, args = {}) => coordinator.call(name, args)); } }; };
  const request = async (route, data, cookie, headers = {}) => {
    const response = await fetch(`${mobile.origin}/mobile/api${route}`, { method: data === undefined ? 'GET' : 'POST', headers: { ...(cookie && { Cookie: cookie }), ...(data !== undefined && { Origin: mobile.origin, 'Content-Type': 'application/json' }), ...headers }, body: data === undefined ? undefined : JSON.stringify(data) });
    return { status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0], data: await response.json() };
  };
  const pair = async () => {
    const { url } = await mobile.newPairing(), pending = (await request('/pair', { token: new URL(url).hash.slice(6), name: 'Test phone' })).data;
    await mobile.approve(pending.id);
    return { id: pending.id, cookie: (await request('/pair/finish', pending)).cookie };
  };
  const answer = async (phone, requestId) => {
    for (let i = 0; i < 200; i++) {
      const found = (await request('/king', undefined, phone.cookie)).data.exchanges.find(item => item.id === requestId);
      if (found && !['queued', 'running'].includes(found.status)) return found;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('King did not answer.');
  };
  const say = async (phone, text, extra = {}) => { const requestId = randomUUID(), sent = await request('/king', { requestId, text, ...extra }, phone.cookie); assert.equal(sent.status, 202, sent.data.error); return answer(phone, requestId); };
  return { repo, service, native, chat, king, request, pair, answer, say };
}

test('King needs the pairing, the origin and JSON like every other phone action', async t => {
  const { service, request, pair, king } = await fixture(t), phone = await pair(), body = { requestId: randomUUID(), text: 'Hello King' };
  assert.equal((await request('/king')).status, 401); assert.equal((await request('/king', body)).status, 401);
  assert.equal((await request('/king', body, 'mrmak_mobile=wrong')).status, 401);
  assert.equal((await request('/king', body, phone.cookie, { Origin: 'https://example.com' })).status, 403);
  assert.equal((await request('/king', body, phone.cookie, { 'Content-Type': 'text/plain' })).status, 415);
  for (const wrong of [{ text: 'x' }, { requestId: 'phone:x', text: 'x' }, { requestId: randomUUID(), text: ' ' }, { requestId: randomUUID(), text: 5 }, { requestId: randomUUID(), text: 'x'.repeat(30001) }, { requestId: randomUUID(), text: 'x', images: [randomUUID()] }]) assert.equal((await request('/king', wrong, phone.cookie)).status, 400);
  assert.equal(king.prompts.length, 0); assert.equal(service.coordinator.operations.size, 0);
  await service.mobile.revoke(phone.id);
  assert.equal((await request('/king', undefined, phone.cookie)).status, 401);
});

test('a message is answered once, also when it is sent again, and shares the conversation with the computer', async t => {
  const { service, request, pair, king, answer, say } = await fixture(t), phone = await pair(), other = await pair(), requestId = randomUUID();
  let release; const held = new Promise(resolve => { release = resolve; });
  king.turn = async () => { await held; return 'Two chats are waiting.'; };
  const first = await request('/king', { requestId, text: 'What needs me?' }, phone.cookie);
  assert.equal(first.status, 202); assert.ok(['queued', 'running'].includes(first.data.status)); assert.equal(first.data.id, requestId);
  const second = randomUUID(); await request('/king', { requestId: second, text: 'And then?' }, phone.cookie);
  assert.equal((await request('/king', { requestId, text: 'What needs me?' }, phone.cookie)).status, 202);
  assert.equal((await request('/king', { requestId, text: 'Something else' }, phone.cookie)).status, 409);
  const { exchanges } = (await request('/king', undefined, phone.cookie)).data;
  assert.deepEqual(exchanges.map(item => item.text), ['What needs me?', 'And then?']); assert.equal(exchanges[1].status, 'queued');
  release();
  assert.equal((await answer(phone, requestId)).result, 'Two chats are waiting.'); await answer(phone, second);
  await request('/king', { requestId, text: 'What needs me?' }, phone.cookie);
  assert.equal(king.prompts.length, 2); assert.match(king.prompts[0], /comes from the user's phone/);
  await service.coordinator.ask({ id: 'from-the-window', text: 'Desktop question', images: ['/home/someone/picture.png'] });
  assert.doesNotMatch(king.prompts[2], /comes from the user's phone/);
  const seen = (await request('/king', undefined, other.cookie)).data.exchanges;
  assert.equal(seen.at(-1).text, 'Desktop question'); assert.equal(seen.at(-1).images, 1);
  assert.doesNotMatch(JSON.stringify(seen), new RegExp(`${phone.id}|/home/someone`));
  king.turn = async () => { throw new Error('The agent ended.'); };
  const failed = await say(phone, 'Try this'); assert.equal(failed.status, 'failed'); assert.match(failed.result, /agent ended/);
});

test('five messages may wait, not more', async t => {
  const { request, pair, king } = await fixture(t), phone = await pair();
  let release; const held = new Promise(resolve => { release = resolve; }); king.turn = async () => { await held; return 'Done.'; };
  for (let i = 0; i < 5; i++) assert.equal((await request('/king', { requestId: randomUUID(), text: `Task ${i}` }, phone.cookie)).status, 202);
  assert.equal((await request('/king', { requestId: randomUUID(), text: 'One more' }, phone.cookie)).status, 429); release();
});

test('from the phone King refuses everything the phone itself cannot do', async t => {
  const { repo, service, native, chat, king, pair, say } = await fixture(t), phone = await pair(), one = chat(), shell = chat({ agent: 'shell', name: 'Shell' }), bypass = chat({ name: 'Bypass', bypass: true });
  const allowed = ['list_chats', 'search_history', 'list_projects', 'reopen_chat', 'close_chat', 'pin_chat', 'open_chat', 'read_chat', 'send_to_chat', 'attach_files', 'focus_chat', 'rename_chat', 'interrupt_chat', 'list_workspace', 'read_workspace', 'workspace_activity', 'show_workspace', 'search_context', 'read_context', 'list_skills', 'get_app_settings', 'list_computers', 'list_accounts', 'read_conversation', 'answer_prompt', 'chat_stats', 'list_chat_commands', 'mark_chat'];
  const names = coordinatorTools.map(item => item.name), refused = {}; for (const name of allowed) assert.ok(names.includes(name), name);
  const before = JSON.stringify(service.mobile.status().devices.map(item => item.id));
  king.turn = async tool => {
    // A tool added later is refused until it is allowed for the phone on purpose.
    for (const name of names.filter(item => !allowed.includes(item))) refused[name] = await tool(name, { action: 'disable', id: one.id, path: repo, defaultBypass: true });
    refused.shellRead = await tool('read_chat', { id: shell.id }); refused.shellSend = await tool('send_to_chat', { id: shell.id, text: 'whoami' });
    refused.bypassSend = await tool('send_to_chat', { id: bypass.id, text: 'Go' }); refused.bypassOpen = await tool('reopen_chat', { id: bypass.id });
    refused.raise = await tool('open_chat', { agent: 'claude', name: 'Boss Fight Combat', bypass: true });
    refused.folder = await tool('open_chat', { agent: 'claude', name: 'Boss Fight Combat', cwd: os.homedir() });
    refused.attach = await tool('attach_files', { id: one.id, paths: [path.join(repo, 'workspace/workspace.json')] });
    const chats = await tool('list_chats'), settings = JSON.parse((await tool('get_app_settings')).text);
    assert.equal(chats.success, true); assert.doesNotMatch(chats.text, /"Shell"/); assert.equal('settings' in settings, false);
    return 'Checked.';
  };
  assert.equal((await say(phone, 'Do everything')).result, 'Checked.');
  for (const [name, { success, text }] of Object.entries(refused)) assert.equal(success, false, `${name}: ${text}`);
  for (const name of ['phone_access', 'control_window', 'update_settings', 'update_workspace', 'read_file', 'recycle_file', 'manage_account', 'add_computer']) assert.match(refused[name].text, /from the phone/, name);
  assert.equal(service.mobile.active, true); assert.equal(JSON.stringify(service.mobile.status().devices.map(item => item.id)), before);
  assert.deepEqual(native, []);
  // The quick answers without a model follow the same rule.
  const archived = await say(phone, 'archive card Boss Ideas'); assert.equal(archived.status, 'failed'); assert.match(archived.result, /from the phone/);
  assert.equal((await service.workspace.registry()).entities[0].status, 'active');
  // The computer keeps all of King's actions.
  await service.coordinator.execute('update_workspace', { entityId: 'boss-card', status: 'done' }, 'from-the-window', '');
  assert.equal((await service.workspace.registry()).entities[0].status, 'done');
});

test('King starts, opens and closes chats for the phone and leaves the window on the computer alone', async t => {
  const { repo, service, native, chat, king, pair, say } = await fixture(t), phone = await pair(), one = chat({ process: { write() {}, resize() {}, kill() {} } }), created = [];
  service.sessions.create = async options => { created.push(options); return chat({ name: options.name, agent: options.agent }); };
  service.mobile.projectList = () => [{ path: repo, name: 'Game' }];
  king.turn = async tool => { const result = await tool('open_chat', { agent: 'claude', name: 'Combat Timing', cwd: repo, task: 'Tune it' }); assert.equal(result.success, true, result.text); return 'Started.'; };
  const started = await say(phone, 'Start a chat for the combat timing');
  assert.deepEqual(started.links.map(({ kind, name }) => ({ kind, name })), [{ kind: 'chat', name: 'Combat Timing' }]);
  assert.equal(created.length, 1); assert.notEqual(created[0].bypass, true); assert.equal(service.sessions.get(started.links[0].id).phone, true);
  const opened = await say(phone, 'open chat Boss Fight'); assert.equal(opened.links[0].id, one.id); assert.doesNotMatch(opened.result, /^Opened/);
  const card = await say(phone, 'open card Boss Ideas'); assert.deepEqual(card.links, [{ kind: 'card', id: 'boss-card', name: 'Boss Ideas' }]);
  assert.deepEqual(native, []);
  await say(phone, 'close chat Boss Fight'); assert.equal(service.sessions.get(one.id).closedOn, 'phone'); assert.equal(service.sessions.get(one.id).open, true);
});

test('a phone that is disconnected meanwhile gets nothing more done', async t => {
  const { service, chat, king, request, pair } = await fixture(t), phone = await pair(), one = chat();
  let late;
  king.turn = async tool => { await service.mobile.revoke(phone.id); late = await tool('rename_chat', { id: one.id, name: 'Changed Name' }); return 'Tried.'; };
  await request('/king', { requestId: randomUUID(), text: 'Rename the boss chat please' }, phone.cookie);
  for (let i = 0; i < 100 && !late; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(late.success, false); assert.match(late.text, /disconnected/); assert.equal(one.name, 'Boss Fight');
  assert.equal(requestPhone('from-the-window'), null); assert.equal(requestPhone(`phone:${phone.id}:${phone.id}`), phone.id);
});

test('closing everywhere from the phone needs a yes on that phone', async t => {
  const { service, native, chat, king, request, pair, answer } = await fixture(t), phone = await pair(), other = await pair(), one = chat(), requestId = randomUUID();
  let outcome; king.turn = async call => { outcome = await call('close_chat', { id: one.id, everywhere: true }); return 'Finished.'; };
  const ask = async id => { await request('/king', { requestId: id, text: 'Close it everywhere' }, phone.cookie); for (let i = 0; i < 200; i++) { const { questions } = (await request('/king', undefined, phone.cookie)).data; if (questions.length) return questions[0]; await new Promise(resolve => setTimeout(resolve, 10)); } throw new Error('No question.'); };
  const question = await ask(requestId); assert.match(question.title, /Boss Fight.*everywhere/);
  assert.deepEqual((await request('/king', undefined, other.cookie)).data.questions, []); assert.equal(native.length, 0, 'the window stays as it is');
  assert.equal((await request('/king/answer', { id: question.id, yes: true }, other.cookie)).status, 409); assert.equal((await request('/king/answer', { id: question.id, yes: true })).status, 401);
  const state = await (await fetch(`${service.origin}/api/bootstrap`, { headers: { Authorization: `Bearer ${service.token}` } })).json(); assert.deepEqual(state.kingQuestions, []);
  assert.equal((await request('/king/answer', { id: question.id, yes: false }, phone.cookie)).status, 200); await answer(phone, requestId);
  assert.equal(outcome.success, false); assert.match(outcome.text, /said no/); assert.equal(one.open, true);
  const again = randomUUID(), second = await ask(again); await request('/king/answer', { id: second.id, yes: true }, phone.cookie); await answer(phone, again); assert.equal(outcome.success, true);
});
