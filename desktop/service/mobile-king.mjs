import { openChatArguments } from './coordinator.mjs';
import { taskEffort } from './effort.mjs';
import { checkedAnswers, computerId } from './king-actions.mjs';
import { projectKey } from './recent-projects.mjs';
import { taskTitle } from './titles.mjs';
import { publicError } from './util.mjs';

// King on the phone. It is the same King with the same conversation as on the computer, but a
// request from a phone may only read, and do what the phone's own buttons do to chats. Every
// action is checked here, whatever the agent behind King asks for, and the computer's own
// windows stay as they are.
const uuid = value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const MAX_WAITING = 5, SHOWN = 30;
/** The phone a request came from, or null. These IDs are made here and never taken from a client. */
export const requestPhone = id => /^phone:([a-f0-9-]{36}):[a-f0-9-]{36}$/i.exec(typeof id === 'string' ? id : '')?.[1] || null;

// Reading, and what the phone's own buttons do to a chat. Everything else King can do on the
// computer (files, settings, accounts, computers, phone access, windows) is refused.
const reading = ['list_projects', 'list_workspace', 'read_workspace', 'workspace_activity', 'search_context', 'read_context', 'list_skills'];
const onChat = ['read_chat', 'read_conversation', 'chat_stats', 'list_chat_commands', 'send_to_chat', 'answer_prompt', 'interrupt_chat', 'rename_chat', 'pin_chat', 'mark_chat'];

export class MobileKing {
  /** `services` are the functions of the service that the window and the phone use as well. */
  constructor({ coordinator, quick, ask, gateway, questions, services }) {
    Object.assign(this, { coordinator, quick, askKing: ask, gateway, questions, services });
    this.waiting = new Map(); this.refused = new Map();
    const desktop = coordinator.execute;
    coordinator.execute = (name, args, id, text) => requestPhone(id) ? this.execute(desktop, name, args || {}, id, text) : desktop(name, args, id, text);
    const completed = quick.completed;
    quick.completed = operation => { completed(operation); this.changed(); };
    coordinator.on('state', () => this.changed()); coordinator.on('result', () => this.changed());
  }
  // Only a signal: each phone reads the conversation through its own checked request.
  changed() { this.gateway()?.broadcast({ type: 'king' }); }
  allowed(deviceId) {
    const gateway = this.gateway();
    return !!gateway?.active && gateway.state.devices.some(device => device.id === deviceId && gateway.validDevice(device));
  }
  operation(id) { return this.coordinator.operations.get(id) || this.quick.operations.get(id) || this.refused.get(id); }

  /** The conversation, and what King asks `device`: only the phone that sent a request answers for it. */
  view(device) {
    const known = [...this.coordinator.operations.values(), ...this.quick.operations.values(), ...this.refused.values()];
    const queued = [...this.waiting.values()].filter(item => !this.operation(item.id));
    // While a message is being answered it keeps the time it was sent, so the order stays the same.
    const exchanges = [...known, ...queued].map(item => ({ ...item, at: this.waiting.get(item.id)?.at || item.at })).sort((a, b) => a.at.localeCompare(b.at)).slice(-SHOWN).map(item => this.exchange(item));
    return { agent: this.coordinator.label, state: this.coordinator.state, exchanges, questions: this.questions.list(this.from(device)) };
  }
  from(device) { return operationId => !!device && requestPhone(operationId) === device.id; }
  answer(device, data) { return this.questions.answer(data.id, data.yes, this.from(device)); }
  // Paths on the computer and the IDs of other phones stay here.
  exchange({ id, text, result, status, at, images, links = [] }) {
    const chats = this.gateway().list();
    return {
      id: requestPhone(id) ? id.slice(-36) : id, text, status, at, ...(result && { result }), ...(images?.length && { images: images.length }),
      links: links.map(link => link.kind === 'chat' ? { ...link, name: chats.find(chat => chat.id === link.id)?.name } : link).filter(link => link.name),
    };
  }

  /** Accepts a message and returns at once; the answer follows through `view`. The same ID is never run twice. */
  ask(device, data) {
    if (!uuid(data.requestId)) fail('A message ID is required.');
    const id = `phone:${device.id}:${data.requestId}`, given = data.images || [];
    if (data.text !== undefined && typeof data.text !== 'string' || !Array.isArray(given) || given.length > 12) fail('Message is too large.');
    const text = (data.text || '').trim() || (given.length ? 'See the attached images.' : '');
    if (!text) fail('Write a message for King.');
    if (text.length > 30000) fail('Message is too large.');
    const existing = this.operation(id) || this.waiting.get(id);
    if (existing) return existing.text === text ? this.exchange(existing) : fail('This message ID already belongs to different text.', 409);
    if (this.waiting.size >= MAX_WAITING) fail('King still has several messages to answer. Wait for one of them.', 429);
    const images = given.map(image => {
      const item = this.gateway().uploads.get(image);
      if (!item || item.deviceId !== device.id || item.expires < Date.now()) fail('An attachment expired. Attach the image again.');
      return item.path;
    });
    const selectedId = uuid(data.selectedId) && this.gateway().list().some(chat => chat.id === data.selectedId && chat.open) ? data.selectedId : undefined;
    const request = { id, text, images, status: 'queued', at: new Date().toISOString() };
    this.waiting.set(id, request);
    void Promise.resolve().then(() => this.askKing({ id, text, images, selectedId, surface: 'phone' })).catch(error => {
      if (!this.operation(id)) this.refused.set(id, { ...request, status: 'failed', result: publicError(error) });
      if (this.refused.size > SHOWN) this.refused.delete(this.refused.keys().next().value);
    }).finally(() => { this.waiting.delete(id); this.changed(); });
    this.changed();
    return this.exchange(request);
  }

  // A button under the answer, in place of moving the window on the computer.
  link(operationId, link) {
    const operation = this.operation(operationId);
    if (operation) operation.links = [...(operation.links || []).filter(item => item.id !== link.id), link].slice(-4);
  }
  chat(id) { return this.gateway().session(id); }
  async execute(desktop, name, args, id, text) {
    // Checked for every action: a phone can be disconnected while King still works for it.
    if (!this.allowed(requestPhone(id))) fail('This phone was disconnected. Nothing more was done for it.', 401);
    const { services } = this, settings = services.settings();
    if (reading.includes(name)) return desktop(name, args, id, text);
    if (onChat.includes(name)) {
      this.chat(args.id);
      const result = await desktop(name, args, id, text);
      if (name === 'send_to_chat') this.link(id, { kind: 'chat', id: args.id });
      return result;
    }
    switch (name) {
      case 'list_chats': return this.gateway().list().filter(item => item.open);
      case 'search_history': {
        const wanted = String(args.query || '').normalize('NFC').toLowerCase();
        return this.gateway().list().filter(item => `${item.name} ${item.agent} ${item.cwd} ${item.preview || ''}`.normalize('NFC').toLowerCase().includes(wanted)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 70);
      }
      case 'list_computers': return desktop(name, args.cwd ? { cwd: await this.project(args.cwd) } : {}, id, text);
      // Names and limits only, as in the phone's own list: the signed-in address stays here.
      case 'list_accounts': return { accounts: ((await desktop(name, args, id, text)).accounts || []).map(({ id, agent, name, main, state, limits, measuredAt }) => ({ id, agent, name, main, state, limits, measuredAt })) };
      case 'get_app_settings': return { defaultAgent: settings.defaultAgent, defaultEffort: settings.defaultEffort, defaultBypass: settings.defaultBypass === true, agent: this.coordinator.label, note: 'Settings are changed on the computer.' };
      case 'open_chat': {
        const given = openChatArguments(args);
        if (given.bypass === true && settings.defaultBypass !== true) fail('To enable bypass, choose it yourself in Settings on the computer. Bruny cannot raise the selected permission level.');
        const cwd = given.cwd ? await this.project(given.cwd) : undefined;
        const session = await services.startChat({ ...given.answers, fill: true, agent: given.agent, cwd, name: taskTitle(given.name), effort: taskEffort(text || this.operation(id)?.text || '', given.effort), bypass: given.bypass === false ? false : settings.defaultBypass === true, ...(given.computer && { location: computerId(given.computer, settings.computers) }), ...(given.account && { account: given.account }), ...(given.group && { group: given.group }), ...(given.task && { initialPrompt: given.task }) });
        return this.opened(id, session);
      }
      case 'reopen_chat': {
        const target = this.chat(args.id);
        if (target.bypass && settings.defaultBypass !== true) fail('This chat uses bypass permissions. Open it yourself from History.');
        const { allowParallel, combine, stale } = checkedAnswers(args.answers);
        return this.opened(id, await services.resumeChat(args.id, { allowParallel, combine, stale, ask: true }, 'phone'));
      }
      case 'close_chat': this.chat(args.id); await services.confirmed(name, args, id); return services.closeChat(args.id, { surface: 'phone', everywhere: args.everywhere === true });
      case 'attach_files': this.chat(args.id); return desktop(name, { id: args.id, paths: await services.uploadedImages(args.paths) }, id, text);
      case 'focus_chat': this.chat(args.id); this.link(id, { kind: 'chat', id: args.id }); return { shown: 'button', note: 'The chat is ready to open with the button below.' };
      case 'show_workspace': {
        if (!args.entityId) return { shown: false, note: 'Open Workspace at the bottom of the phone.' };
        const card = (await this.gateway().reports.list()).find(item => item.id === args.entityId);
        if (!card) fail('Workspace report does not exist');
        this.link(id, { kind: 'card', id: card.id, name: card.title, ...(Number.isInteger(args.step) && args.step >= 0 && { step: args.step }) });
        return { shown: 'button', note: 'The card is ready to open with the button below.' };
      }
      default: return fail('King cannot do this from the phone. Do it in Bruny on the computer.', 403);
    }
  }
  opened(id, session) { this.services.onPhone(session.id); this.link(id, { kind: 'chat', id: session.id }); return session; }
  // The phone starts work only in folders that are already projects here.
  async project(cwd) {
    const found = (await this.gateway().projects()).find(item => projectKey(item.path) === projectKey(cwd));
    return found ? found.path : fail('From the phone, choose a project from list_projects.');
  }
}
