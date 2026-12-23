import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import pty from 'node-pty';
import { commandPath, wrapCommand } from './agents.mjs';
import { statusFolder } from './claude-status.mjs';
import { ptyOptions, terminateProcessTree } from './platform.mjs';
import { readJson, saveJson } from './util.mjs';

// Several accounts of one agent. Claude Code and Codex keep everything of an account
// (sign-in, history, settings) in one folder that a variable names, so each further
// account gets a folder of its own:
// https://code.claude.com/docs/en/authentication (CLAUDE_CONFIG_DIR), CODEX_HOME.
// The usual account, `main`, stays in the CLI's own folder. Bruny never reads a token:
// signing in, the signed-in name and the limits all come from the CLIs themselves.
// The person chooses the account. Bruny never moves work to another one because a
// limit is near: OpenAI's terms and Google's rules for Antigravity do not allow that.
export const MAIN = 'main';
const KINDS = {
  claude: { command: 'claude', variable: 'CLAUDE_CONFIG_DIR', folder: '.claude', signIn: ['auth', 'login'], keys: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'] },
  codex: { command: 'codex', variable: 'CODEX_HOME', folder: '.codex', signIn: ['login'], keys: ['CODEX_API_KEY', 'CODEX_ACCESS_TOKEN'] },
};
export const accountAgents = Object.keys(KINDS);
const FRESH = 60_000;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const clean = value => String(value ?? '').replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 40);

/** The environment of a CLI that belongs to one account folder. */
export function accountEnvironment(agent, home, env = process.env) {
  if (!home || !KINDS[agent]) return env;
  const result = { ...env, [KINDS[agent].variable]: home };
  // A key in the environment would win over the account's own sign-in.
  for (const key of KINDS[agent].keys) delete result[key];
  return result;
}

const percent = value => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
const iso = value => { const at = typeof value === 'number' ? value * 1000 : Date.parse(value); return Number.isFinite(at) ? new Date(at).toISOString() : null; };
// A window that has started again since it was measured is unused as far as Bruny knows.
const window = (label, used, resetsAt, now = Date.now()) => { const at = iso(resetsAt), over = at && Date.parse(at) <= now; return { label, used: over ? 0 : percent(used), resetsAt: over ? null : at }; };
const span = minutes => minutes === 300 ? '5 hours' : minutes === 10080 ? 'Week' : minutes % 1440 === 0 ? `${minutes / 1440} days` : `${Math.round(minutes / 60)} hours`;

export function codexLimits(result, now) {
  const limits = result?.rateLimits;
  return [limits?.primary, limits?.secondary].filter(item => item && item.usedPercent != null).map(item => window(span(item.windowDurationMins ?? 300), item.usedPercent, item.resetsAt, now));
}
export function claudeLimits(limits, now) {
  return [['5 hours', limits?.five_hour], ['Week', limits?.seven_day]].filter(([, item]) => item?.used_percentage != null).map(([label, item]) => window(label, item.used_percentage, item.resets_at, now));
}
export function antigravityLimits(answer, now) {
  return (answer?.command?.data?.groups || []).flatMap(group => (group.buckets || []).filter(item => item.remaining_fraction != null).map(item => window(`${group.name} · ${item.window === '5h' ? '5 hours' : item.window === 'weekly' ? 'Week' : item.window}`, (1 - item.remaining_fraction) * 100, item.reset_time, now)));
}

// Runs a CLI once and returns its output, also when it ends with an error.
function output(file, args, env, timeout = 20_000) {
  const command = wrapCommand(file, args);
  return new Promise(resolve => {
    const child = spawn(command.file, command.args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let text = '';
    const timer = setTimeout(() => void terminateProcessTree(child.pid, { force: true }), timeout);
    child.stdout.on('data', chunk => { if (text.length < 1_000_000) text += chunk; });
    child.once('error', () => { clearTimeout(timer); resolve({ code: null, text }); });
    child.once('close', code => { clearTimeout(timer); resolve({ code, text }); });
  });
}
const parsed = text => { try { return JSON.parse(text); } catch { return null; } };

// Asks Codex itself, over the same protocol as its own apps. No thread is started.
async function askCodex(file, env, timeout = 20_000) {
  const command = wrapCommand(file, ['app-server', '--stdio']), child = spawn(command.file, command.args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }), waiting = new Map();
  let id = 0;
  const ended = () => { for (const { resolve } of waiting.values()) resolve({ error: true }); waiting.clear(); };
  child.on('error', ended); child.on('exit', ended); child.stdin.on('error', ended);
  createInterface({ input: child.stdout }).on('line', line => { const message = parsed(line); if (message?.id != null && !message.method) { waiting.get(message.id)?.resolve(message); waiting.delete(message.id); } });
  const send = value => { if (child.stdin.writable) child.stdin.write(JSON.stringify(value) + '\n'); };
  const ask = (method, params) => new Promise(resolve => { waiting.set(++id, { resolve }); send({ id, method, params }); });
  const timer = setTimeout(ended, timeout);
  try {
    if ((await ask('initialize', { clientInfo: { name: 'mrmak_desktop', title: 'Bruny Desktop', version: '0.1.0' } })).error) return null;
    send({ method: 'initialized', params: {} });
    const account = (await ask('account/read', {})).result?.account || null;
    const limits = account && account.type !== 'apiKey' ? await ask('account/rateLimits/read') : null;
    return { account, limits: limits?.result || null };
  } finally { clearTimeout(timer); if (child.exitCode === null) await terminateProcessTree(child.pid, { force: true }); }
}

export class Accounts {
  constructor({ stateDir, root = path.join(os.homedir(), '.bruny', 'accounts'), home = os.homedir(), env = () => process.env, sessions = () => [], changed = () => {} }) {
    Object.assign(this, { stateDir, root: path.resolve(root), userHome: home, env, sessions, changed });
    this.file = path.join(stateDir, 'accounts.json'); this.items = []; this.names = {}; this.states = new Map(); this.checking = new Map(); this.signIns = new Map();
  }
  async init() {
    const saved = await readJson(this.file, {});
    this.items = (Array.isArray(saved.accounts) ? saved.accounts : []).filter(item => KINDS[item?.agent] && /^[a-f0-9-]{36}$/.test(item.id || '')).map(({ id, agent, name }) => ({ id, agent, name: clean(name) || 'Account' }));
    this.names = saved.names && typeof saved.names === 'object' ? saved.names : {};
    return this;
  }
  save() { return saveJson(this.file, { accounts: this.items, names: this.names }); }
  /** The accounts of an agent, the usual one first. */
  list(agent) {
    const agents = agent ? [agent] : accountAgents;
    return agents.filter(item => KINDS[item]).flatMap(item => [{ id: MAIN, agent: item, name: clean(this.names[item]) || 'Main account', main: true }, ...this.items.filter(other => other.agent === item).map(other => ({ ...other, main: false }))]);
  }
  find(agent, id) { return this.list(agent).find(item => item.id === (id || MAIN)) || null; }
  /** The folder of a further account; undefined for the usual one. */
  home(agent, id) {
    if (!id || id === MAIN) return undefined;
    if (!this.items.some(item => item.agent === agent && item.id === id)) throw fail('The account of this chat was removed from Bruny. Start a new chat with another account.', 409);
    return path.join(this.root, `${agent}-${id}`);
  }
  homes(agent) { return this.items.filter(item => item.agent === agent).map(item => this.home(agent, item.id)); }
  environment(agent, id) { return accountEnvironment(agent, this.home(agent, id), this.env()); }
  mainFolder(agent) { return this.env()[KINDS[agent].variable] || path.join(this.userHome, KINDS[agent].folder); }

  async add({ agent, name }) {
    if (!KINDS[agent]) throw fail('Choose Claude Code or Codex.');
    name = clean(name); if (!name) throw fail('Give the account a name, for example Work.');
    if (this.list(agent).some(item => item.name.toLowerCase() === name.toLowerCase())) throw fail('Another account already has this name.');
    if (this.items.length >= 20) throw fail('Remove an account before adding another (20 at most).');
    const item = { id: randomUUID(), agent, name };
    const folder = path.join(this.root, `${agent}-${item.id}`);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await this.takeOver(agent, folder);
    this.items.push(item); await this.save(); this.changed();
    return { ...item, main: false };
  }
  // A new account starts with the person's own settings, skills and MCP servers. The
  // sign-in, history and anything that would sign it in as somebody else stay behind.
  async takeOver(agent, folder) {
    const from = this.mainFolder(agent), names = agent === 'claude' ? ['CLAUDE.md', 'keybindings.json', 'skills', 'commands', 'agents', 'output-styles', 'rules'] : ['config.toml', 'AGENTS.md', 'prompts', 'skills', 'rules'];
    for (const name of names) if (await stat(path.join(from, name)).catch(() => null)) await cp(path.join(from, name), path.join(folder, name), { recursive: true, dereference: true }).catch(() => {});
    if (agent !== 'claude') return;
    const settings = parsed((await readFile(path.join(from, 'settings.json'), 'utf8').catch(() => '')).replace(/^\uFEFF/, ''));
    if (settings && typeof settings === 'object') {
      const { apiKeyHelper: _helper, forceLoginMethod: _method, forceLoginOrgUUID: _organisation, ...rest } = settings;
      if (rest.env && typeof rest.env === 'object') rest.env = Object.fromEntries(Object.entries(rest.env).filter(([key]) => key !== KINDS.claude.variable && !KINDS.claude.keys.includes(key)));
      await writeFile(path.join(folder, 'settings.json'), JSON.stringify(rest, null, 2) + '\n', { mode: 0o600 });
    }
    // Its other values describe the signed-in person, so only the servers are read.
    const servers = (await readJson(this.env().CLAUDE_CONFIG_DIR ? path.join(from, '.claude.json') : path.join(this.userHome, '.claude.json'), {}))?.mcpServers;
    if (servers && Object.keys(servers).length) await writeFile(path.join(folder, '.claude.json'), JSON.stringify({ mcpServers: servers }, null, 2) + '\n', { mode: 0o600 });
  }
  async rename(agent, id, name) {
    name = clean(name); if (!name) throw fail('Give the account a name.');
    if (!this.find(agent, id)) throw fail('This account no longer exists.', 404);
    if (this.list(agent).some(item => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) throw fail('Another account already has this name.');
    if (id === MAIN) this.names[agent] = name; else this.items.find(item => item.id === id).name = name;
    await this.save(); this.changed();
  }
  /** Removes a further account with its folder: the sign-in and the CLI's history in it. */
  async remove(agent, id) {
    const item = this.items.find(other => other.agent === agent && other.id === id);
    if (!item) throw fail('This account no longer exists.', 404);
    const open = this.sessions().filter(session => session.account === id && session.status === 'running').length;
    if (open) throw fail(`${open === 1 ? 'A chat is' : `${open} chats are`} open with this account. Close ${open === 1 ? 'it' : 'them'} first.`, 409);
    await this.cancel(agent, id);
    const folder = this.home(agent, id);
    if (path.dirname(folder) !== this.root) throw fail('The account folder is outside Bruny.');
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    this.items = this.items.filter(other => other !== item); this.states.delete(`${agent}:${id}`);
    await this.save(); this.changed();
  }

  program(agent) { return commandPath(KINDS[agent]?.command || 'agy', this.env()); }
  /** Who is signed in and how much of the limits is used. Asked again after a minute. */
  async check(agent, id = MAIN, { fresh = false } = {}) {
    const key = `${agent}:${id}`, known = this.states.get(key);
    if (this.checking.has(key)) return this.checking.get(key);
    if (known && !fresh && Date.now() - known.at < FRESH) return this.current(agent, id, known);
    const job = this.look(agent, id).catch(() => ({ state: 'unknown' })).then(value => { const state = { ...value, at: Date.now() }; this.states.set(key, state); return this.current(agent, id, state); }).finally(() => this.checking.delete(key));
    this.checking.set(key, job);
    return job;
  }
  async look(agent, id) {
    const file = this.program(agent); if (!file) return { state: 'missing' };
    if (agent === 'antigravity') {
      const answer = parsed((await output(file, ['usage', '--json'], this.env())).text), limits = antigravityLimits(answer);
      return limits.length ? { state: 'ready', limits, measuredAt: new Date().toISOString() } : { state: 'unknown' };
    }
    const env = this.environment(agent, id);
    if (agent === 'claude') {
      const status = parsed((await output(file, ['auth', 'status', '--json'], env)).text);
      return !status ? { state: 'unknown' } : status.loggedIn ? { state: 'ready', email: status.email || null, plan: status.subscriptionType || null } : { state: 'signed-out' };
    }
    const answer = await askCodex(file, env);
    if (!answer) return { state: 'unknown' };
    // `codex login status` also counts a saved sign-in that Codex can no longer renew.
    if (!answer.account) return { state: (await output(file, ['login', 'status'], env)).code === 0 ? 'expired' : 'signed-out' };
    const base = { email: answer.account.email || null, plan: answer.account.planType || null };
    return { ...base, state: 'ready', ...(answer.limits && { limits: codexLimits(answer.limits), measuredAt: new Date().toISOString() }) };
  }
  // Claude Code reports its limits only to the status line of a running chat, so the
  // newest report of a chat with this account counts.
  async current(agent, id, { at: _at, ...state }) {
    if (agent !== 'claude' || state.state !== 'ready') return state;
    const chats = this.sessions().filter(session => session.agent === 'claude' && !session.remote && (session.account || MAIN) === id);
    const reports = (await Promise.all(chats.map(session => readJson(path.join(statusFolder(this.stateDir), `${session.id}.json`), null).catch(() => null)))).filter(report => report?.limits && Number.isFinite(report.limitsAt));
    const newest = reports.sort((a, b) => b.limitsAt - a.limitsAt)[0];
    return newest ? { ...state, limits: claudeLimits(newest.limits), measuredAt: new Date(newest.limitsAt).toISOString() } : state;
  }

  /** Starts the CLI's own sign-in, which opens the browser. The person finishes it there. */
  signIn(agent, id = MAIN) {
    if (!this.find(agent, id)) throw fail('This account no longer exists.', 404);
    const file = this.program(agent); if (!file) throw fail(`Install its terminal program first. Settings, What is missing shows how.`);
    const key = `${agent}:${id}`; if (this.signIns.has(key)) return this.signInState(agent, id);
    // One at a time: both CLIs wait for the browser on a fixed local address.
    if (this.signIns.size) throw fail('Finish or cancel the other sign-in first.', 409);
    const command = wrapCommand(file, KINDS[agent].signIn);
    const proc = pty.spawn(command.file, command.args, ptyOptions({ cwd: this.userHome, env: this.environment(agent, id), cols: 500, rows: 30 }));
    const job = { proc, text: '', url: null };
    this.signIns.set(key, job);
    const timer = setTimeout(() => void this.cancel(agent, id), 10 * 60_000); timer.unref();
    proc.onData(data => {
      job.text = (job.text + data).slice(-20_000);
      // eslint-disable-next-line no-control-regex
      const url = /https:\/\/[^\s\x07\x1b"'<>]+/.exec(job.text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''))?.[0];
      if (url && url !== job.url) { job.url = url; this.changed(); }
    });
    proc.onExit(() => { clearTimeout(timer); if (this.signIns.get(key) === job) this.signIns.delete(key); this.states.delete(key); this.changed(); });
    this.changed();
    return this.signInState(agent, id);
  }
  signInState(agent, id) { const job = this.signIns.get(`${agent}:${id}`); return job ? { running: true, url: job.url } : { running: false }; }
  /** Claude shows a code in the browser when it cannot come back by itself. */
  code(agent, id, value) {
    const job = this.signIns.get(`${agent}:${id}`); if (!job) throw fail('The sign-in has already ended.');
    if (typeof value !== 'string' || !/^[\w#.~-]{4,2000}$/.test(value.trim())) throw fail('Paste the code from the browser.');
    job.proc.write(value.trim()); setTimeout(() => { try { job.proc.write('\r'); } catch { /* It has ended. */ } }, 150).unref();
  }
  async cancel(agent, id) {
    const key = `${agent}:${id}`, job = this.signIns.get(key); if (!job) return;
    this.signIns.delete(key); await terminateProcessTree(job.proc.pid, { force: true }); try { job.proc.kill(); } catch { /* It has ended. */ }
    this.changed();
  }
  /** Every account as Settings and the new chat show it. */
  async overview({ agents = [...accountAgents, 'antigravity'], fresh = false } = {}) {
    const items = agents.flatMap(agent => KINDS[agent] ? this.list(agent) : this.program(agent) ? [{ id: MAIN, agent, name: 'Main account', main: true, single: true }] : []);
    return Promise.all(items.map(async item => ({ ...item, ...await this.check(item.agent, item.id, { fresh }), signIn: this.signInState(item.agent, item.id) })));
  }
  async close() { await Promise.all([...this.signIns.keys()].map(key => { const at = key.indexOf(':'); return this.cancel(key.slice(0, at), key.slice(at + 1)); })); }
}
