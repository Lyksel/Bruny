import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { AGENTS, agentArguments, claudeArguments } from './agents.mjs';
import { antigravityLogPath } from './antigravity.mjs';
import { readCodexMetadata } from './codex-history.mjs';
import { opencodeStatePath } from './opencode.mjs';
import { git, inspect, integrate, repositoryRoot, oldGit, oldGitNote } from './project-git.mjs';
import { parseListing, placeFiles, receiveFiles, storable } from './remote-files.mjs';
import { ATTACHED, FIND, HOOKS, LIST_FILES, SEND_FILES, TRANSCRIPT, closeScript, exchangeScript, followScript, historyScript, posix, presentScript, startScript, values, watchScript } from './remote-scripts.mjs';
import { isWindows, resolveCommand } from './platform.mjs';
import { projectKey } from './recent-projects.mjs';
import { readJson, saveJson, sleep, within } from './util.mjs';

// Runs an agent's chat on another computer of the owner: Linux, macOS, or Windows with
// Git for Windows, whose own shell runs the same scripts. Its terminal is an SSH
// connection in the normal tab; the project is a Git clone under ~/mrmak there.
// The agent keeps working when this computer is off; whatever was done there is
// collected as soon as Bruny runs again. Git and the transcript travel over the
// same SSH access. No password is stored.
export const MAX_REMOTE_FILE = 100 * 1024 * 1024;
const HOST = /^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/, USER = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const EVERY = 180_000, TICK = 15_000, PATIENCE = 20_000;
const counted = (count, name) => `${count} ${name}${count === 1 ? '' : 's'}`;

const CLIS = AGENTS.filter(item => item.id !== 'shell');
const labelOf = agent => CLIS.find(item => item.id === agent)?.label || 'The agent';
export const placeKey = ({ host, user }) => `${user}@${host}`.toLowerCase();
// Each computer's branches stay apart in the local repository.
export const trackingName = ({ host }) => `mrmak-${host.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`;
// What needs a decision comes first when a project was used on several computers.
const SEVERITY = ['conflict', 'blocked', 'error', 'offline', 'waiting', 'other-branch', 'updated', 'synced', 'current', 'missing'];

export function remoteAddress({ host, user } = {}) {
  host = String(host ?? '').trim(); user = String(user ?? '').trim();
  if (!HOST.test(host)) throw new Error('Enter the computer name or address, for example miniserver.');
  if (!USER.test(user)) throw new Error('Enter your user name on that computer.');
  return { host, user };
}

// Windows' own OpenSSH works in ConPTY; the copy inside Git for Windows may not.
function sshCommand(env = process.env) {
  const system = isWindows && path.join(env.SystemRoot || 'C:/Windows', 'System32', 'OpenSSH', 'ssh.exe');
  return { file: system && existsSync(system) ? system : resolveCommand('ssh', env) || 'ssh', args: [] };
}
const OPTIONS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'StrictHostKeyChecking=accept-new'];
// Base64 keeps the script intact through this shell, SSH and the login shell there;
// compressed, it stays below the length limit of a Windows command line.
const wrapped = (script, system) => {
  const pack = value => gzipSync(value, { level: 9 }).toString('base64');
  if (system !== 'windows') { const text = pack(script); return `sh -c "$(echo ${text} | base64 -d | gzip -dc)"`; }
  // Git brings its shell along and is on the PATH. The line has nothing that cmd or
  // PowerShell, either of which may answer SSH there, would read differently.
  // The braces make sh read all of it before the file removes itself.
  const file = `mrmak/.run/step-${randomUUID().slice(0, 8)}.sh`, text = pack(`{ rm -f "$0"\n${script}\n}\n`);
  return `git -c "alias.bruny=!cd ~ && mkdir -p mrmak/.run && echo ${text} | base64 -d | gzip -dc > ${file} && sh ${file}" bruny`;
};

function connectionError({ host, user }, stderr) {
  if (/tailnet policy does not permit/i.test(stderr)) return `Tailscale does not allow SSH to ${host} as "${user}". Check the user name, or allow it in your Tailscale access controls.`;
  if (/HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(stderr)) return `The identity of ${host} changed. Check that it is your computer, then remove its old entry from known_hosts.`;
  if (/permission denied/i.test(stderr)) return `${host} did not accept this computer's SSH key for "${user}".`;
  if (/could not resolve hostname/i.test(stderr)) return `No computer named "${host}" was found. Use the name or address shown in Tailscale; the name in its own terminal prompt can differ.`;
  return `${host} is not reachable. Check that it is on and connected.`;
}

// A path Claude named on the other computer, as the same file in the local project.
export function localPath(session, file) {
  const root = session.remote?.root;
  if (!root || typeof file !== 'string') return file;
  if (/^[A-Za-z]:/.test(root)) {
    const plain = file.replaceAll('\\', '/');
    return plain.toLowerCase() === root.toLowerCase() || plain.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? path.join(session.remote.top, plain.slice(root.length)) : file;
  }
  if (file === root || file.startsWith(`${root}/`)) return path.join(session.remote.top, file.slice(root.length));
  return file;
}
// A first message is one line without double quotes (agents.mjs).
const mergePrompt = (host, label, files) => {
  const shown = files.map(file => file.replace(/[\x00-\x1f\x7f"]/g, '?')).filter(file => file.length < 200).slice(0, 12);
  return `Work from ${host} is in this repository as the branch ${label} and does not merge cleanly with the current branch. Combine both. First commit any uncommitted changes. Then merge ${label} into the current branch: read both sides of every conflict and keep the intent of both. For files that cannot be merged as text, such as .blend files, images or sounds, ask me which version to keep. Run the quick checks of this project if it has any, then commit the merge. Do not push. Affected files: ${shown.join(', ')}${files.length > shown.length ? ` and ${files.length - shown.length} more` : ''}.`;
};
export function rolloutCopies(session) {
  try { return readdirSync(session.mirrorDir).filter(name => name.startsWith('rollout-') && name.endsWith('.jsonl') && (!session.nativeId || name.includes(session.nativeId))).sort().map(name => path.join(session.mirrorDir, name)); } catch { return []; }
}
export const mirrorFile = (session, nativeId = session.nativeId) => path.join(session.mirrorDir, `${nativeId}.jsonl`);

const besideText = files => files.length === 1 ? `${files[0]} was added next to a different version here.` : `${files.length} files were added next to different versions here.`;

// Reads one block of LIST_CHATS. What is written there is data of another computer: every
// value is checked before it becomes a tab or a path.
const CHAT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const plain = (value, length) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, length) : '';
// Which devices have a chat as a tab: `at <chat> <device> <name>`.
export const readDevices = text => text.split('\n').map(line => /^at (\S+) ([a-f0-9-]{36}) (.*)$/.exec(line.trim())).filter(found => found && CHAT_ID.test(found[1])).map(found => ({ chat: found[1], id: found[2], name: plain(found[3], 60) || 'another device' }));
export function readChats(block) {
  const chats = [], closed = [], devices = readDevices(block);
  for (const line of block.split('\n')) {
    const gone = /^closed (\S+)$/.exec(line.trim()), found = /^chat (\S+) (busy|idle) (\d{1,3})x(\d{1,3}) (\{.*\})$/.exec(line.trim());
    if (gone && CHAT_ID.test(gone[1])) closed.push(gone[1]);
    if (!found || !CHAT_ID.test(found[1])) continue;
    let info; try { info = JSON.parse(found[5]); } catch { continue; }
    const prefix = String(info.prefix || '');
    if (!CLIS.some(item => item.id === info.agent) || !/^mrmak\/[A-Za-z0-9][\w.-]{0,120}$/.test(info.dir) || /(^|[\\/])\.\.([\\/]|$)|^[\\/]|[\x00-\x1f:]/.test(prefix)) continue;
    chats.push({ id: found[1], devices: devices.filter(item => item.chat === found[1]), busy: found[2] === 'busy', cols: Number(found[3]), rows: Number(found[4]), agent: info.agent, dir: info.dir, prefix, name: plain(info.name, 100), project: plain(info.project, 80), group: plain(info.group, 60) || null, bypass: info.bypass === true, nativeId: /^[\w-]{8,100}$/.test(info.nativeId || '') ? info.nativeId : null, effort: plain(info.effort, 20) || undefined, model: /^[\w.:[\]-]{1,80}$/.test(info.model || '') ? info.model : undefined, createdAt: Number.isFinite(Date.parse(info.createdAt)) ? info.createdAt : new Date().toISOString() });
  }
  return { chats, closed };
}

export class RemoteComputer {
  // `self` is set where Bruny runs on such a computer itself (always-on.mjs): its projects
  // are the clones there, and the same scripts run in its own shell instead of over SSH.
  constructor({ sessions, settings, ssh, self = null, every = 3, device = null }) {
    Object.assign(this, { sessions, settings, ssh: ssh || sshCommand(), self, every, device });
    this.watchers = new Map(); this.seen = new Map(); this.adopting = new Set();
    this.queues = new Map(); this.mirrors = new Map(); this.roots = new Map(); this.children = new Set(); this.copying = new Map();
    this.projects = new Map(); this.changed = () => {}; this.reach = new Map(); this.checks = new Map();
    this.closed = false;
  }
  // The computers the person has set up, in their order.
  places() {
    if (this.self) return [{ id: 'self', name: this.self.host, host: this.self.host, user: this.self.user, system: 'posix' }];
    return (this.settings().computers || []).flatMap(item => { try { return [{ id: item.id, name: item.name || item.host, ...remoteAddress(item), system: item.system === 'windows' ? 'windows' : 'posix' }]; } catch { return []; } });
  }
  place(id) { return this.places().find(item => item.id === id) || null; }
  known(remote) { return this.places().find(item => placeKey(item) === placeKey(remote)) || null; }
  key(remote) { return `${placeKey(remote)} ${projectKey(remote.top)}`; }
  get folder() { return path.join(this.sessions.stateDir, 'remote'); }
  // Every project that was ever sent there, so that nothing waits for its chat to be opened.
  async init() {
    const saved = await readJson(path.join(this.folder, 'projects.json'), []);
    for (const item of Array.isArray(saved) ? saved : []) if (item?.top && item.dir && item.host && item.user) this.projects.set(this.key(item), item);
    for (const { remote } of this.sessions.items.values()) if (remote?.dir && !this.projects.has(this.key(remote))) this.projects.set(this.key(remote), { top: remote.top, dir: remote.dir, host: remote.host, user: remote.user });
    return this;
  }
  save() { this.saving = (this.saving || Promise.resolve()).catch(() => {}).then(async () => { await mkdir(this.folder, { recursive: true }); await saveJson(path.join(this.folder, 'projects.json'), [...this.projects.values()]); }); return this.saving; }
  // Where a project was used: on every computer that is still set up, or on one of them.
  entries(top) { return !top ? [] : [...this.projects.values()].filter(item => projectKey(item.top) === projectKey(top) && this.known(item)); }
  entry(top, place) { return this.entries(top).find(item => !place || placeKey(item) === placeKey(place)) || null; }
  overview() {
    const places = this.places(), byKey = new Map(places.map(place => [placeKey(place), place]));
    const projects = [...this.projects.values()].filter(item => byKey.has(placeKey(item)) && existsSync(item.top));
    return {
      computers: places.map(place => ({ ...place, others: this.others(place), reachable: this.reach.get(placeKey(place)) ?? null, running: projects.filter(item => placeKey(item) === placeKey(place)).reduce((sum, item) => sum + (item.live?.length || 0), 0) })),
      projects: projects.map(({ top, state, message, lastAt, live, details, news, beside, ...item }) => ({ path: top, name: path.basename(top), computer: byKey.get(placeKey(item)).id, state: state || null, message: message || null, lastAt: lastAt || null, running: !!live?.length, details: details || null, news: news || null, beside: this.besideNotice(top, beside) })),
    };
  }
  // Another version of a file was put next to the one here. The next exchange has nothing to say
  // about it, so this stays by itself until the person has seen it, also after a restart.
  besideNotice(top, beside) {
    const files = (beside?.files || []).filter(file => existsSync(path.join(top, file)));
    return files.length ? { files, at: beside.at, text: besideText(files) } : null;
  }
  // `at` names the notice that was on the screen: one that came later stays.
  dismissBeside(top, place, at) {
    const entry = this.entry(top, place);
    if (entry?.beside && entry.beside.at === at) this.note(entry, { beside: null });
    return this.overview();
  }
  note(remote, values) {
    const key = this.key(remote), known = this.projects.get(key);
    const kept = known?.dir === remote.dir ? known : { top: remote.top, dir: remote.dir, host: remote.host, user: remote.user };
    const next = { ...kept, ...values };
    this.projects.set(key, next); this.save().catch(() => {}); this.changed(this.overview());
    return next;
  }
  system(place) { return place.system || this.known(place)?.system || 'posix'; }
  start(place, script, { tty = false, raw = false } = {}) {
    const child = this.self ? spawn('/bin/sh', ['-c', script], { cwd: this.self.home, env: this.selfEnv() }) : spawn(this.ssh.file, [...this.ssh.args, ...OPTIONS, ...(tty ? ['-tt'] : ['-T']), `${place.user}@${place.host}`, raw ? script : wrapped(script, this.system(place))], { windowsHide: true });
    this.children.add(child); child.once('close', () => this.children.delete(child));
    child.stdin.on('error', () => {});
    return child;
  }
  // The identity of the agent that started this service, if one did, is not passed on.
  selfEnv() { const env = { ...process.env, HOME: this.self.home }; for (const name of Object.keys(env)) if (/^(TMUX|CLAUDECODE$|CLAUDE_CODE_|NODE_OPTIONS$)/.test(name)) delete env[name]; return env; }
  run(place, script, { input, timeout = 30_000, raw = false } = {}) {
    return new Promise((resolve, reject) => {
      const child = this.start(place, script, { raw }), out = [];
      let stderr = '', timedOut = false;
      // A helper of ssh, such as a proxy command, can keep its pipes open after ssh is gone.
      // Closing them makes sure that this step ends and nothing waits for it for ever.
      const timer = setTimeout(() => { timedOut = true; child.kill(); setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); }, 2000).unref(); }, timeout);
      child.stdout.on('data', data => out.push(data));
      child.stderr.on('data', data => { stderr = (stderr + data).slice(-8000); });
      child.once('error', error => { clearTimeout(timer); reject(new Error(error.code === 'ENOENT' ? 'The SSH client is not installed on this computer.' : error.message)); });
      child.once('close', code => {
        clearTimeout(timer);
        const stdout = Buffer.concat(out).toString('utf8');
        if (code === 0 && !timedOut) return resolve(stdout);
        if (timedOut && /login\.tailscale\.com/.test(stderr + stdout)) return reject(Object.assign(new Error(`Tailscale wants you to confirm this connection. Run "ssh ${place.user}@${place.host}" once in a terminal and follow its link.`), { offline: true }));
        if (timedOut || code === 255) return reject(Object.assign(new Error(timedOut ? `${place.host} did not answer in time.` : connectionError(place, stderr)), { offline: true }));
        reject(new Error(stderr.trim().split('\n').slice(-4).join(' ').slice(0, 600) || `${place.host} could not finish this step (${code}).`));
      });
      if (input && typeof input.pipe === 'function') { input.once('error', () => child.kill()); input.pipe(child.stdin); }
      else child.stdin.end(input);
    });
  }

  // Quick check for New chat, kept for a few seconds.
  async status(place) {
    const key = placeKey(place);
    let check = this.checks.get(key);
    if (!check || Date.now() - check.at > 15_000) {
      const value = this.run(place, `${FIND}echo "git=$(git --version 2>/dev/null)"; echo "tmux=$(command -v tmux)"; for name in ${CLIS.map(item => item.command).join(' ')}; do find_cli $name; [ -z "$cli" ] || echo "$name=yes"; done`, { timeout: 20_000 }).then(text => {
        const found = values(text), agents = CLIS.filter(item => found[item.command]).map(item => item.id);
        const error = !found.git ? `Install Git on ${place.host} first.` : !agents.length ? `No agent is installed on ${place.host} yet. Install one there first.` : null;
        return { reachable: !error, continues: !!found.tmux, agents, error, git: found.git || null };
      }, error => ({ reachable: false, agents: [], error: error.message }));
      check = { at: Date.now(), value }; this.checks.set(key, check);
    }
    return { ...place, ...await check.value };
  }
  // The full check behind "Save & test".
  async test(address) {
    const place = { ...remoteAddress(address) };
    // cmd fills in the first name, PowerShell the second, and a Unix shell neither.
    const answer = await this.run(place, 'echo %OS% $env:OS', { raw: true, timeout: 20_000 });
    place.system = /Windows_NT/.test(answer) ? 'windows' : 'posix';
    if (place.system === 'windows' && !/git version/.test(await this.run(place, 'git --version', { raw: true, timeout: 20_000 }).catch(() => ''))) throw new Error(`Install Git for Windows on ${place.host} first, then test again.`);
    const found = values(await this.run(place, `${FIND}echo "git=$(git --version 2>/dev/null)"; echo "os=$(uname -s)"
for name in ${CLIS.map(item => item.command).join(' ')}; do find_cli $name; [ -z "$cli" ] || echo "$name=$("$cli" --version 2>/dev/null </dev/null | head -n 1)."; done
find_cli claude; if [ -n "$cli" ]; then if "$cli" auth status >/dev/null 2>&1 </dev/null; then echo "signed=yes"; else echo "signed=no"; fi; fi
echo "tmux=$(tmux -V 2>/dev/null)"
echo "memory=$(awk '/^MemTotal/{print int($2/1024)}' /proc/meminfo 2>/dev/null || echo $(($(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1048576)))"
echo "free=$(awk '/^MemAvailable/{print int($2/1024)}' /proc/meminfo 2>/dev/null)"
echo "cores=$(getconf _NPROCESSORS_ONLN 2>/dev/null || nproc 2>/dev/null)"`, { timeout: 60_000 }));
    this.checks.delete(placeKey(place));
    const agents = CLIS.filter(item => found[item.command]).map(item => ({ id: item.id, label: item.label, version: found[item.command].slice(0, -1) || null, ...(item.id === 'claude' && { signedIn: found.signed === 'yes' }) }));
    return { ...place, os: place.system === 'windows' ? 'Windows' : found.os === 'Darwin' ? 'macOS' : found.os || null, git: found.git || null, gitNote: oldGit(found.git) ? oldGitNote(found.git, place.host) : null, agents, tmux: found.tmux || null, memory: Number(found.memory) || null, free: Number(found.free) || null, cores: Number(found.cores) || null };
  }

  async root(folder) {
    const key = projectKey(folder), saved = this.roots.get(key);
    if (saved && Date.now() - saved.at < 30_000) return saved.value;
    const value = await repositoryRoot(folder);
    this.roots.set(key, { at: Date.now(), value });
    return value;
  }
  // Chats working on the same project on the other side: two computers editing the
  // same files is what later ends in a merge conflict.
  async parallel(folder, target, exceptId) {
    const own = projectKey(await this.root(folder) || folder), found = [];
    for (const item of this.sessions.items.values()) {
      if (item.id === exceptId || !item.open || item.agent === 'shell' || (item.remote ? placeKey(item.remote) : '') === (target ? placeKey(target) : '') || !(item.process || item.connectionLost || this.running(item))) continue;
      if (projectKey(item.remote?.top || await this.root(item.cwd) || item.cwd) === own) found.push({ id: item.id, name: item.name, host: item.remote?.host || null, working: item.activity === 'working' });
    }
    return found;
  }
  // Claude was still running there when the project was last collected.
  // The computer that stays on shows every chat, but only one that somebody opened on the
  // phone counts as open there.
  presence(session) { return this.self && !session.phone ? null : this.device; }
  /** The phone has opened this chat on the computer it runs on. */
  async present(session) { if (this.self && session.remote && this.device) await this.run(session.remote, presentScript(session.id, this.device), { timeout: 30_000 }); }
  running(session) { return !!session.remote && !!this.projects.get(this.key(session.remote))?.live?.includes(session.id); }
  // An agent in the middle of a turn in the local files.
  async busyHere(top) {
    for (const item of this.sessions.items.values()) if (!item.remote && item.process && item.activity === 'working' && projectKey(await this.root(item.cwd) || item.cwd) === projectKey(top)) return true;
    return false;
  }
  working(remote, exceptId) { return [...this.sessions.items.values()].some(item => item.id !== exceptId && item.remote && item.process && item.activity === 'working' && this.key(item.remote) === this.key(remote)); }

  // Where a project lives on the other computer.
  location(place, info) {
    if (this.self) return { ...place, top: info.top, prefix: info.prefix, dir: path.relative(this.self.home, info.top).split(path.sep).join('/') };
    const name = path.basename(info.top).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'project';
    return { ...place, top: info.top, prefix: info.prefix, dir: `mrmak/${name}-${createHash('sha256').update(projectKey(info.top)).digest('hex').slice(0, 8)}` };
  }
  packs(remote) {
    if (this.system(remote) !== 'windows') return { fetch: [], push: [] };
    const through = name => `git -c alias.bruny="!cd ~ && eval git ${name}" bruny`;
    return { fetch: ['--upload-pack', through('upload-pack')], push: ['--receive-pack', through('receive-pack')] };
  }
  gitEnv() {
    const quote = value => `"${value.replaceAll('\\', '/').replace(/["$`]/g, '\\$&')}"`;
    return { GIT_SSH_COMMAND: [this.ssh.file, ...this.ssh.args, ...OPTIONS].map(quote).join(' '), GIT_SSH_VARIANT: 'ssh' };
  }
  queued(top, task) {
    const key = projectKey(top);
    const next = (this.queues.get(key) || Promise.resolve()).catch(() => {}).then(task);
    this.queues.set(key, next); next.catch(() => {}).finally(() => { if (this.queues.get(key) === next) this.queues.delete(key); });
    return next;
  }

  // Commits what the other computer has, brings it here, then sends what is newer here.
  // `opening` also moves the clone to the local branch, `collect` only fetches, and
  // `combine` first commits open changes here that overlap.
  sync(remote, options = {}) {
    return this.queued(remote.top, async () => {
      try {
        const { live, details, news, ...result } = await this.exchange(remote, options);
        this.reach.set(placeKey(remote), true);
        if (result.state !== 'missing') this.note(remote, { state: result.state, message: result.message || null, lastAt: new Date().toISOString(), ...(live && { live }), details: details || null, ...(news && { news }) });
        return { ...result, ...(details && { details }) };
      } catch (error) {
        if (error.offline) this.reach.set(placeKey(remote), false);
        // The last successful time stays: it says how old the work here is.
        if (this.entry(remote.top, remote)) this.note(remote, { state: error.offline ? 'offline' : 'error', message: error.message });
        throw error;
      }
    });
  }
  async exchange(remote, { title = 'chat', agent, opening = false, exceptId, ended = false, collect = false, combine = false } = {}) {
    const { top, dir, host } = remote, url = `${remote.user}@${host}:${dir}`, env = this.gitEnv();
    const info = await inspect(top);
    if (!info && this.self) return { state: 'missing', message: null };
    if (!info) throw new Error('This folder is no longer a Git project.');
    if (!collect && !info.branch) throw new Error('Check out a branch in this project first.');
    if (!collect && !info.head && !this.self) throw new Error('This project has no commit yet. Commit it once first.');
    const [name, email] = await Promise.all(['user.name', 'user.email'].map(key => git(top, ['config', key]).then(result => result.stdout.trim(), () => '')));
    const there = values(await this.run(remote, exchangeScript({ dir, branch: info.branch || 'main', name, email, message: this.message(host, title, agent), create: !collect && !this.self, ended: ended ? exceptId : null }), { timeout: 180_000 }));
    if (there.missing) return { state: 'missing', message: null };
    if (!there.root) throw new Error(`${host} did not prepare the project.`);
    const ids = text => (text || '').split(' ').filter(Boolean), live = ids(there.live);
    const working = ids(there.busy).length > 0 || this.working(remote, exceptId);
    const entry = this.projects.get(this.key(remote)), known = entry?.dir === dir ? entry : null, tracked = trackingName(remote);
    const seen = {};
    const result = value => ({ root: there.root, tmux: !!there.tmux, live, busy: ids(there.busy), ...value });
    if (there.unfinished) return result({ state: 'conflict', message: `A merge or rebase is unfinished on ${host}. Ask the agent there to finish it.` });

    // The files there are the files here: saving them was everything.
    if (this.self) return result({ state: ids(there.busy).length ? 'waiting' : 'synced', commits: 0, message: null });

    let taken = { state: 'synced', commits: 0 };
    if (there.head) {
      const tracking = there.branch && await git(top, ['rev-parse', '-q', '--verify', `refs/remotes/${tracked}/${there.branch}`], { codes: [0, 1] });
      if (known?.refs !== there.refs || tracking?.stdout.trim() !== there.head) {
        await git(top, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', ...this.packs(remote).fetch, url, `+refs/heads/*:refs/remotes/${tracked}/*`], { env, timeout: 900_000 });
        seen.refs = there.refs;
      }
      taken = await this.take(remote, info, there, { opening: opening && !live.length, exceptId, combine });
    }
    if (Object.keys(seen).length) this.note(remote, seen);
    // Files outside Git arrive even when the commits need a decision first.
    const files = !working && there.files ? await this.files(remote, there.files) : null;
    const arrived = [taken.commits && ['synced', 'updated'].includes(taken.state) && counted(taken.commits, 'commit'), files?.copied && counted(files.copied, 'file')].filter(Boolean).join(' and ');
    const news = arrived ? { text: `${arrived} from ${host}.`, at: new Date().toISOString() } : null;
    const text = [arrived && `${arrived} from ${host}.`, files?.message].filter(Boolean).join(' ');
    if (!['synced', 'updated', 'current'].includes(taken.state)) return result({ ...taken, message: [taken.message, files?.message].filter(Boolean).join(' '), news });
    if (working) return result({ state: 'waiting', commits: taken.commits, news, message: `${text ? `${text} ` : ''}An agent is still working on ${host}. The rest follows after its turn.` });

    if (!collect) {
      const head = (await git(top, ['rev-parse', 'HEAD'])).stdout.trim();
      if (head !== there.head || there.branch !== info.branch) {
        // The clone is a private working copy, so this project's pre-push checks do not apply.
        try { await git(top, ['push', '--quiet', '--no-verify', ...this.packs(remote).push, url, `refs/heads/${info.branch}:refs/heads/${info.branch}`], { env, timeout: 900_000 }); }
        catch (error) {
          // Claude changed something there in this moment; Git refuses, and nothing is lost.
          if (/rejected|unstaged|uncommitted|working directory/i.test(error.stderr || '')) return result({ state: 'waiting', commits: taken.commits, news, message: `${host} has newer changes. Yours follow with the next exchange.` });
          throw error;
        }
        if (there.head && there.branch !== info.branch) await this.run(remote, `cd "$HOME"/${posix(dir)} && git checkout -q ${posix(info.branch)} --`);
      }
    }
    return result({ state: files?.failed ? 'error' : 'synced', commits: taken.commits, news, message: text || taken.message || null });
  }
  message(host, title, agent = 'claude') { return `${agent === 'claude' ? 'Claude' : labelOf(agent)} on ${host}: ${title}`.replace(/[\x00-\x1f]/g, ' ').slice(0, 160); }

  // Fetched commits into this project's files.
  async take(remote, info, there, { opening, exceptId, combine }) {
    const { top, host } = remote;
    if (!there.branch) return { state: 'conflict', message: `The project on ${host} is not on a branch. Ask the agent there to check one out.` };
    const label = `${trackingName(remote)}/${there.branch}`, ref = `refs/remotes/${label}`;
    if (!info.branch) return { state: 'blocked', message: `Work from ${host} is here as ${label}. Check out a branch to take it over.` };
    if (there.branch !== info.branch) {
      // Claude switched branches there: keep that branch here too, without checking it out.
      const kept = await git(top, ['fetch', '--quiet', '.', `${ref}:refs/heads/${there.branch}`]).then(() => true, () => false);
      if (opening) {
        if ([...this.sessions.items.values()].some(item => item.id !== exceptId && item.open && item.process && item.remote && this.key(item.remote) === this.key(remote))) throw new Error(`Another chat uses branch ${there.branch} on ${host}. Close it, or switch this project back to that branch.`);
        return { state: 'current', commits: 0 };
      }
      return { state: kept ? 'other-branch' : 'conflict', message: kept ? `Work from ${host} is on branch ${there.branch}.` : `Branch ${there.branch} differs on both computers. The other version is kept as ${label}.` };
    }
    const incoming = info.head ? Number((await git(top, ['rev-list', '--count', `HEAD..${ref}`])).stdout) : 1;
    if (!incoming) return { state: 'current', commits: 0 };
    // Files are not changed under an agent that is working here.
    if (await this.busyHere(top)) return { state: 'waiting', commits: 0, message: `${counted(incoming, 'commit')} from ${host} arrived. They are taken over when the agent here finishes its turn.` };
    const automatic = (this.settings().autoCommitProjects || []).some(item => projectKey(item) === projectKey(top));
    const taken = await integrate(top, ref, label, { combine: (combine || automatic) && `Save work before combining with ${host}` });
    if (!taken.files) return taken;
    const { files, ref: _ref, ...rest } = taken;
    return { ...rest, details: { kind: taken.state === 'conflict' ? 'conflict' : 'overlap', host, total: files.length, files: files.slice(0, 200), prompt: mergePrompt(host, label, files) } };
  }

  // Copies files Git does not carry. A long copy goes on in the background.
  async files(remote, sum) {
    const key = this.key(remote);
    if (this.projects.get(key)?.files === sum) return null;
    let work = this.copying.get(key);
    if (!work) {
      work = this.copyFiles(remote, sum).finally(() => this.copying.delete(key));
      this.copying.set(key, work);
      work.then(value => { if (work.late && value.copied) this.note(remote, { news: { text: `${counted(value.copied, 'file')} from ${remote.host}.`, at: new Date().toISOString() } }); }, () => {});
    }
    const value = await Promise.race([work.catch(error => ({ failed: true, message: `Files outside Git could not be copied: ${error.message}` })), sleep(this.patience ?? PATIENCE).then(() => null)]);
    if (value) return value;
    work.late = true;
    return { copied: 0, message: `Files outside Git are still being copied from ${remote.host}.` };
  }
  async copyFiles(remote, sum) {
    const { top, dir, host } = remote, cd = `cd "$HOME"/${posix(dir)}`;
    const name = `${path.posix.basename(dir)}-${createHash('sha256').update(placeKey(remote)).digest('hex').slice(0, 8)}`;
    const store = path.join(this.folder, `files-${name}.json`), staging = path.join(this.folder, `incoming-${name}`);
    // Lists from before several computers were possible carry no computer in their name.
    const manifest = await readJson(store, null) || await readJson(path.join(this.folder, `files-${path.posix.basename(dir)}.json`), {});
    const { files, nested } = parseListing(await this.run(remote, `${cd} && ${LIST_FILES}`, { timeout: 120_000 }));
    const fresh = files.filter(item => manifest[item.name]?.size !== item.size || manifest[item.name]?.mtime !== item.mtime);
    const wanted = fresh.filter(item => storable(item.name));
    let placed = [], failed = [];
    await rm(staging, { recursive: true, force: true });
    try {
      if (wanted.length) {
        let problem = null;
        const child = this.start(remote, `${cd} && ${SEND_FILES}`), errors = [];
        const closed = new Promise(resolve => { child.once('error', error => { problem = error; resolve(null); }); child.once('close', resolve); });
        child.stderr.on('data', data => { if (errors.length < 20) errors.push(data); });
        child.stdin.end(wanted.map(item => `${item.name}\0`).join(''));
        const received = await receiveFiles(child.stdout, staging, new Set(wanted.map(item => item.name))).catch(error => { child.kill(); throw error; });
        const code = await closed;
        // What arrived completely is kept even if the connection ended.
        ({ placed, failed } = await placeFiles(top, received, manifest, host));
        await saveJson(store, manifest);
        if (problem || code) throw Object.assign(new Error(code === 255 ? connectionError(remote, Buffer.concat(errors).toString()) : Buffer.concat(errors).toString().trim().slice(0, 300) || problem?.message || `The copy stopped (${code}).`), { offline: code === 255 });
      }
    } finally { await rm(staging, { recursive: true, force: true }).catch(() => {}); }
    const unnamed = fresh.length - wanted.length, beside = placed.filter(item => item.beside);
    const unseen = beside.length ? [...new Set([...(this.projects.get(this.key(remote))?.beside?.files || []), ...beside.map(item => item.path)])] : null;
    this.note(remote, { files: failed.length ? null : sum, ...(unseen && { beside: { files: unseen, at: new Date().toISOString() } }) });
    const message = [
      beside.length && besideText(beside.map(item => item.path)),
      failed.length && `${counted(failed.length, 'file')} could not be written: ${failed[0].path} (${failed[0].error})`,
      unnamed && `${counted(unnamed, 'file')} on ${host} cannot be stored here because of the name: ${fresh.find(item => !storable(item.name)).name}`,
      nested.length && `${nested.slice(0, 3).join(', ')} is a separate Git project on ${host} and stays there.`,
    ].filter(Boolean).join(' ');
    return { copied: placed.length, failed: failed.length > 0, message: message || null };
  }

  // Brings one project here without sending anything. Failures are part of the answer.
  // With several computers, one after the other; the answer is the one that needs attention most.
  async collect(top, { combine, except } = {}) {
    const results = [];
    for (const entry of this.entries(top)) {
      if (this.closed || except && placeKey(entry) === placeKey(except)) continue;
      const value = await this.collectFrom(entry, { combine });
      if (value) results.push({ ...value, entry });
    }
    return results.sort((a, b) => SEVERITY.indexOf(a.state) - SEVERITY.indexOf(b.state))[0] || null;
  }
  async collectFrom(entry, { combine } = {}) {
    if (this.closed) return null;
    try { return await this.sync({ top: entry.top, dir: entry.dir, host: entry.host, user: entry.user, prefix: '' }, { title: 'work in progress', collect: true, combine }); }
    catch (error) { return { state: error.offline ? 'offline' : 'error', message: error.message }; }
  }
  // Everything that happened there, for every project. Chats that lost their connection return too.
  collectAll(only) {
    // One round at a time; a single computer waits for the running one.
    if (this.collecting) return only ? this.collecting.then(() => this.collectAll(only)) : this.collecting;
    this.collecting = (async () => {
      if (this.closed) return this.overview();
      await Promise.all(this.places().filter(place => !only || place.id === only.id).map(async place => {
        const waiting = [...this.projects.values()].filter(item => placeKey(item) === placeKey(place) && existsSync(item.top));
        // The first one shows whether the computer is there; the rest go two at a time.
        const first = waiting.shift();
        if (!first) return;
        const result = await this.collectFrom(first);
        if (result?.state !== 'offline') await Promise.all([0, 1].map(async () => { for (let next; (next = waiting.shift()) && !this.closed;) await this.collectFrom(next); }));
      }));
      if (!this.closed) await this.reconnect();
      return this.overview();
    })().finally(() => { this.collecting = null; this.changed(this.overview()); });
    return this.collecting;
  }
  async reconnect() {
    for (const session of this.sessions.items.values()) {
      if (this.closed || !session.remote || session.process || session.stopping || !this.reach.get(placeKey(session.remote))) continue;
      if (session.open && session.connectionLost && !session.launching) await this.sessions.resume(session.id, undefined, { rejoin: true }).catch(() => {});
      // A tab closed while the other computer was unreachable ends there now.
      // One that runs without that wish was continued on another device.
      else if (!session.open && session.endThere) await this.end(session);
    }
  }

  // ---- One list of chats for all devices -------------------------------------------
  // A chat belongs to the computer it runs on, not to the device that started it. Each
  // device follows the list there: what another one started becomes a tab here, and what
  // another one closed goes into History here.
  followAll() {
    if (!this.watching) return;
    const places = this.places().filter(place => place.system !== 'windows');
    for (const [key, watcher] of this.watchers) if (!places.some(place => placeKey(place) === key)) watcher.end();
    if (!this.closed) for (const place of places) if (!this.watchers.has(placeKey(place))) this.follow(place);
  }
  follow(place) {
    const key = placeKey(place); let child, timer, wait = 3000, ended = false;
    const connect = () => {
      if (ended || this.closed) return;
      let text = ''; const current = child = this.start(place, watchScript(this.every)); current.stdout.setEncoding('utf8');
      current.stdout.on('data', data => {
        text += data; let end;
        while ((end = text.indexOf('\n.\n')) >= 0 || text.startsWith('.\n')) {
          const block = end >= 0 ? text.slice(0, end) : ''; text = text.slice(end >= 0 ? end + 3 : 2); wait = 3000;
          this.seen.set(key, readChats(block)); void this.follows(place);
        }
      });
      current.stderr.resume(); current.stdin.on('error', () => {}); current.once('error', () => {});
      current.once('close', () => { if (ended || this.closed) return; timer = setTimeout(connect, wait); timer.unref(); wait = Math.min(60_000, wait * 2); });
    };
    this.watchers.set(key, { end: () => { ended = true; clearTimeout(timer); child?.stdin.end(); child?.stdout.destroy(); child?.stderr.destroy(); child?.unref(); this.watchers.delete(key); this.seen.delete(key); } });
    connect();
  }
  // The project here that a folder there belongs to.
  topOf(place, dir) {
    if (this.self) { const top = path.join(this.self.home, dir), root = path.join(this.self.home, 'mrmak'); return within(root, top) && top !== root && existsSync(path.join(top, '.git')) ? top : null; }
    return [...this.projects.values()].find(item => item.dir === dir && placeKey(item) === placeKey(place) && existsSync(item.top))?.top || null;
  }
  // Running chats of projects that this computer does not have. They cannot be a tab here.
  others(place) { return (this.seen.get(placeKey(place))?.chats || []).filter(chat => !this.sessions.items.has(chat.id) && !this.topOf(place, chat.dir)).map(({ name, project, agent }) => ({ name, project, agent })); }
  async follows(place) {
    const list = this.seen.get(placeKey(place)); if (!list || this.closed) return;
    // A list can be older than what was just done here. What is too fresh is looked at again.
    let later = false;
    for (const chat of list.chats) {
      const session = this.sessions.items.get(chat.id);
      // The phone's view follows the terminal instead of changing it for everyone.
      if (this.self && session?.process && chat.cols >= 20 && chat.rows >= 5 && (session.cols !== chat.cols || session.rows !== chat.rows)) this.sessions.resize(chat.id, chat.cols, chat.rows);
      // Closed on this device only. Where it still runs can change.
      if (session && !session.open && session.stillOn) {
        const names = chat.devices.filter(item => item.id !== this.device?.id).map(item => item.name);
        if (names.length && names.join() !== session.stillOn.join()) { session.stillOn = names; this.sessions.changed(session); }
        continue;
      }
      if (session?.open || session?.endThere || session?.ending || session?.launching || session?.stopping || this.adopting.has(chat.id)) continue;
      if (session?.endedAt && Date.now() - session.endedAt < 10_000) { later = true; continue; }
      const top = session?.remote?.top || this.topOf(place, chat.dir);
      if (!top) continue;
      this.adopting.add(chat.id);
      this.adopt(place, chat, top).catch(() => {}).finally(() => this.adopting.delete(chat.id));
    }
    for (const id of list.closed) {
      const session = this.sessions.items.get(id);
      if (!session?.open || !session.remote) continue;
      if (session.launching || session.process && Date.now() - session.startedAt < 10_000) { later = true; continue; }
      this.sessions.closedElsewhere(session);
    }
    // It has ended there. Started again, it is news for this device too.
    for (const session of this.sessions.items.values()) if (session.stillOn && !session.open && session.remote && placeKey(session.remote) === placeKey(place) && !list.chats.some(chat => chat.id === session.id)) {
      if (Date.now() - (session.endedAt || 0) < 10_000) { later = true; continue; }
      session.stillOn = undefined; this.sessions.changed(session);
    }
    if (later) { clearTimeout(this.recheck); this.recheck = setTimeout(() => void this.follows(place), 5000); this.recheck.unref(); }
    this.changed(this.overview());
  }
  async adopt(place, chat, top) {
    const remote = { ...place, top, prefix: chat.prefix, dir: chat.dir, tmux: true, ...(this.self && chat.project && { project: chat.project }) };
    const session = this.sessions.items.get(chat.id) || await this.sessions.adopt({ ...chat, cwd: path.join(top, chat.prefix || ''), remote });
    if (!this.projects.has(this.key(remote))) this.note(remote, {});
    session.workingThere = chat.busy;
    await this.history(session).catch(() => {});
    await this.sessions.resume(session.id, undefined, { rejoin: true });
  }
  // Its answers so far are copied first, so that they do not count as news.
  async history(session) {
    if (!['claude', 'codex'].includes(session.agent) || session.agent === 'claude' && !session.nativeId) return;
    if (session.agent === 'claude' ? existsSync(mirrorFile(session)) : this.rollouts(session).length) return;
    const text = await this.run(session.remote, historyScript(session.agent, session.id, session.nativeId), { timeout: 120_000 }), head = text.indexOf('\n');
    const name = text.slice(0, head).trim(), complete = text.slice(head + 1, text.lastIndexOf('\n') + 1);
    if (head < 0 || !/^[\w.-]{1,220}\.jsonl$/.test(name)) return;
    await mkdir(session.mirrorDir, { recursive: true }); await writeFile(path.join(session.mirrorDir, name), complete);
    if (session.agent === 'codex') session.nativeId = (await readCodexMetadata(path.join(session.mirrorDir, name)))?.id || session.nativeId;
  }

  // At start, after sleep, and every few minutes.
  watch() {
    this.watching = true;
    let last = Date.now(), next = 0, wait = TICK;
    const tick = async () => {
      const now = Date.now();
      if (now - last > TICK * 3) { next = 0; wait = TICK; this.checks.clear(); }
      last = now; this.followAll();
      if (now < next || this.collecting || !this.places().length) return;
      await this.collectAll().catch(() => {});
      // Unreachable, for example while Wi-Fi returns after sleep: try again soon, then less often.
      const missing = this.places().some(place => this.reach.get(placeKey(place)) === false);
      wait = missing ? Math.min(EVERY, wait * 2) : TICK;
      next = Date.now() + (missing ? wait : EVERY);
      last = Date.now();
    };
    this.timer = setInterval(tick, TICK); this.timer.unref(); void tick();
  }

  mark(session, value) { session.sync = { state: value.state === 'other-branch' ? 'synced' : value.state, message: value.message || null, ...(value.details && { details: value.details }), at: new Date().toISOString() }; this.sessions.changed(session); }
  async syncSession(session, { opening = false, ended = false, combine } = {}) {
    if (!session.remote || this.closed) return null;
    this.mark(session, { state: 'syncing' });
    try {
      const value = await this.sync(session.remote, { title: session.name, agent: session.agent, opening, ended, combine, exceptId: session.id });
      if (value.root) session.remote.root = value.root;
      session.remote.tmux = value.tmux;
      session.workingThere = !!value.busy?.includes(session.id);
      this.mark(session, value);
    } catch (error) { this.mark(session, { state: error.offline ? 'offline' : 'error', message: error.message }); }
    return session.sync;
  }
  // Turns can end in quick succession; one more run after the current one covers them all.
  afterTurn(session) {
    if (this.closed) return;
    if (!session.remote) { this.afterLocalTurn(session).catch(() => {}); return; }
    if (session.syncing) { session.syncAgain = true; return; }
    session.syncing = this.syncSession(session, { ended: true }).finally(() => { session.syncing = null; if (session.syncAgain) { session.syncAgain = false; this.afterTurn(session); } });
  }
  // Work that waited for an agent here, or a conflict it has just resolved.
  async afterLocalTurn(session) {
    const top = this.projects.size && await this.root(session.cwd);
    const pending = () => this.entries(top).find(item => ['waiting', 'conflict', 'blocked'].includes(item.state));
    if (!pending()) return;
    const chats = [...this.sessions.items.values()].filter(item => item.remote && item.open && item.process && projectKey(item.remote.top) === projectKey(top) && item.sync?.state !== 'synced');
    if (chats.length) for (const chat of chats) await this.syncSession(chat);
    else await this.collect(top);
    // Notices in the chats here follow the result.
    const { state, message, details } = pending() || this.entry(top) || {};
    for (const item of this.sessions.items.values()) if (!item.remote && ['waiting', 'conflict', 'blocked'].includes(item.sync?.state) && projectKey(await this.root(item.cwd) || item.cwd) === projectKey(top)) this.mark(item, { state, message, details });
  }
  // A closed chat must not keep running there unseen. Reopening it waits for this, so it cannot end the new start.
  end(session) {
    session.ending ||= this.endNow(session).catch(() => {}).finally(() => { session.ending = null; });
    return session.ending;
  }
  async endNow(session) {
    let kept;
    try { kept = readDevices(await this.run(session.remote, closeScript(session.id, { device: this.device, everywhere: session.endThere === 'everywhere', polite: ['opencode', 'antigravity', 'claude'].includes(session.agent) }), { timeout: 30_000 })); } catch { return; /* The next collection ends it. */ }
    session.endedAt = Date.now();
    // Another device still has it as a tab: it goes on there, and this one says so.
    const stillOn = kept.length ? kept.map(item => item.name) : undefined;
    if (session.endThere || session.stillOn || stillOn) { session.endThere = undefined; session.stillOn = stillOn; this.sessions.changed(session); }
    if (stillOn) return;
    const entry = this.projects.get(this.key(session.remote));
    if (entry?.live) this.note(session.remote, { live: entry.live.filter(id => id !== session.id) });
    if (entry && !this.closed) await this.collectFrom(entry);
  }

  // OpenCode loads its observer from a file, so those files have to be there first.
  async prepare(session) {
    if (session.agent !== 'opencode') return;
    const files = ['native-context.mjs', 'opencode/observer.mjs', 'opencode/v1.mjs', 'opencode/v2/index.ts'];
    const parts = await Promise.all(files.map(async file => `${file}\n${(await readFile(new URL(file, import.meta.url))).toString('base64')}\n`));
    await this.run(session.remote, `set -e; d="$HOME/mrmak/.run/observer"; mkdir -p "$d/opencode/v2"; while IFS= read -r name && IFS= read -r text; do printf '%s' "$text" | base64 -d > "$d/$name.new"; mv -f "$d/$name.new" "$d/$name"; done`, { input: parts.join('') });
  }
  // The terminal command for a chat: its agent in the project folder on the other computer.
  command(session, { initialPrompt, rejoin } = {}) {
    const { remote, nativeId, agent } = session, choice = { bypass: session.bypass, effort: session.effort };
    const note = `You run on the computer "${remote.host}". The owner works on another computer and may be offline for hours. Only this project folder is copied back to them: keep every result, export and note inside it. node_modules, virtual environments and tool caches are not copied.`;
    // The conversation's own options (which one to resume) come from the script there.
    const args = ({ resumeId, nativeId: fresh, resuming } = {}) => {
      if (agent === 'claude') return [...claudeArguments({ ...choice, model: session.model, settings: HOOKS(session.id), resumeId, nativeId: fresh, initialPrompt: resumeId ? undefined : initialPrompt }), '--append-system-prompt', note].map(posix).join(' ');
      return agentArguments(agent, { ...choice, resumeId, initialPrompt: resuming ? undefined : initialPrompt }).map(posix).join(' ');
    };
    const known = agent === 'claude' ? existsSync(mirrorFile(session)) && statSync(mirrorFile(session)).size > 0 : agent === 'codex' && !!this.rollouts(session).length;
    const script = startScript({ id: session.id, agent, command: CLIS.find(item => item.id === agent).command, label: labelOf(agent), nativeId, host: remote.host, dir: remote.dir, prefix: remote.prefix, message: this.message(remote.host, session.name, agent), cols: session.cols, rows: session.rows, known, args, rejoin, quiet: !!this.self, device: this.presence(session),
      info: { name: session.name, project: remote.project || path.basename(remote.top), group: session.group || null, bypass: session.bypass, effort: session.effort, model: session.model, createdAt: session.createdAt } });
    if (this.self) return { file: '/bin/sh', args: ['-c', `export HOME=${posix(this.self.home)}; unset TMUX NODE_OPTIONS\n${script}`] };
    return { file: this.ssh.file, args: [...this.ssh.args, ...OPTIONS, '-e', 'none', '-tt', `${remote.user}@${remote.host}`, wrapped(script, this.system(remote))] };
  }
  // A Codex chat's copied files, oldest first.
  rollouts(session) { return rolloutCopies(session); }

  // Keeps a byte-exact local copy of the native transcript, so Conversation, the
  // phone and finish notices read it like a local chat's.
  mirror(session) {
    this.mirrors.get(session.id)?.end();
    const { agent, nativeId } = session;
    // Kimi leaves nothing to read along; its terminal is the conversation.
    if (agent === 'kimi') return this.quiet(session);
    let file = agent === 'claude' ? mirrorFile(session) : agent === 'codex' ? this.rollouts(session).at(-1) : agent === 'antigravity' ? antigravityLogPath(this.sessions.stateDir, session.id) : opencodeStatePath(this.sessions.stateDir, session.id);
    mkdirSync(session.mirrorDir, { recursive: true });
    if (file) mkdirSync(path.dirname(file), { recursive: true });
    let ended = false, child = null, timer = null, announced = null;
    // Codex: which conversation the copied file belongs to is written in its first record.
    const announce = async target => {
      if (agent !== 'codex' || announced === target) return;
      const meta = await readCodexMetadata(target);
      if (!meta || ended || announced === target) return;
      announced = target; this.sessions.followRemoteCodex(session, meta.id, target);
    };
    // OpenCode's counter starts over with every start there. Counting here keeps a state
    // read just before that from hiding the new ones.
    let count = Date.now(), usage = null;
    const numbered = text => {
      let state; try { state = JSON.parse(text); } catch { return text; }
      count++;
      if (Number.isInteger(state.contextRevision)) { if (usage?.raw !== state.contextRevision) usage = { raw: state.contextRevision, count }; state.contextRevision = usage.count; }
      return JSON.stringify({ ...state, revision: count });
    };
    // Windows refuses the exchange while the file is being read: try again with the newest state.
    let unsaved = null, retry;
    const save = text => {
      clearTimeout(retry); unsaved = text;
      try { writeFileSync(`${file}.new`, text); renameSync(`${file}.new`, file); unsaved = null; }
      catch { if (!ended && !this.closed) retry = setTimeout(() => { if (unsaved !== null) save(unsaved); }, 60); }
    };
    const connect = () => {
      if (ended || this.closed) return;
      const size = file && existsSync(file) ? statSync(file).size : 0;
      const name = agent === 'antigravity' ? `${session.id}.agy.log` : file && path.basename(file);
      // The reader ends with this connection: closing stdin stops it there.
      child = this.start(session.remote, agent === 'claude' ? `( while :; do f=$(${TRANSCRIPT(nativeId)}); [ -z "$f" ] || break; sleep 1; done; exec tail -c +${size + 1} -F "$f" ) 2>/dev/null &
reader=$!; cat >/dev/null; kill "$reader" 2>/dev/null` : followScript(agent, session.id, { file: name, size }));
      const current = child;
      let head = agent === 'claude' || agent === 'opencode' ? null : Buffer.alloc(0), line = '';
      current.stdout.on('data', data => {
        if (ended || child !== current) return;
        if (agent === 'opencode') {
          const lines = (line + data.toString('utf8')).split('\n'); line = lines.pop();
          const latest = lines.filter(Boolean).at(-1);
          if (latest) save(numbered(latest));
          return;
        }
        if (head) {
          head = Buffer.concat([head, data]);
          const end = head.indexOf(10);
          if (end < 0) return;
          const given = head.subarray(0, end).toString('utf8').trim(); data = head.subarray(end + 1); head = null;
          if (given !== name) {
            if (agent !== 'codex' || !/^rollout-[\w.-]{1,200}\.jsonl$/.test(given)) { current.kill(); return; }
            file = path.join(session.mirrorDir, given); writeFileSync(file, '');
          }
        }
        if (data.length) appendFileSync(file, data);
        void announce(file);
      });
      current.stderr.resume();
      current.once('error', () => {});
      current.once('close', () => { if (!ended && child === current) { timer = setTimeout(connect, 3000); timer.unref(); } });
    };
    if (agent === 'antigravity') this.quiet(session);
    const entry = { end: () => { if (ended) return; ended = true; clearTimeout(timer); child?.stdin.end(); const last = child; setTimeout(() => last?.kill(), 2000).unref(); if (this.mirrors.get(session.id) === entry) this.mirrors.delete(session.id); } };
    this.mirrors.set(session.id, entry);
    connect();
    return entry;
  }

  // Kimi and Antigravity do not report the end of a turn over this connection. Work is
  // exchanged once their screen has been still for a while after something happened.
  quiet(session) {
    const proc = session.process, started = Date.now();
    let seen = started;
    const timer = setInterval(() => {
      if (this.closed || session.process !== proc) { clearInterval(timer); return; }
      const last = Date.parse(session.lastOutputAt || 0) || 0, input = Date.parse(session.lastInputAt || 0) || 0;
      if (last <= seen || input < started || Date.now() - last < (this.stillness ?? 15_000)) return;
      seen = last; this.sessions.emit('turn-ended', session);
    }, Math.min(3000, this.stillness ?? 3000));
    timer.unref();
  }

  async upload(remote, file) {
    const info = await stat(file);
    if (info.size > MAX_REMOTE_FILE) throw new Error(`Files for ${remote.host} can be up to 100 MB.`);
    const name = `${createHash('sha256').update(`${file}:${info.size}:${info.mtimeMs}`).digest('hex').slice(0, 8)}-${path.basename(file).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(-120)}`;
    const target = (await this.run(remote, `set -e; d="$HOME"/${posix(`${remote.dir}/${ATTACHED}`)}; mkdir -p "$d"; cat > "$d/"${posix(name)}; if command -v cygpath >/dev/null 2>&1; then cygpath -m "$d/"${posix(name)}; else echo "$d/"${posix(name)}; fi`, { input: createReadStream(file), timeout: 300_000 })).trim();
    if (!/^([A-Za-z]:)?\//.test(target)) throw new Error(`The file could not be copied to ${remote.host}.`);
    return target;
  }
  // Files are copied; a folder of this project is already there.
  async paths(session, files) {
    const result = [];
    for (const file of files) {
      if (!(await stat(file)).isDirectory()) { result.push(await this.upload(session.remote, file)); continue; }
      if (!session.remote.root || !within(session.remote.top, file)) throw new Error(`Folders outside this project cannot be sent to ${session.remote.host}. Attach single files.`);
      result.push(path.posix.join(session.remote.root, path.relative(session.remote.top, file).split(path.sep).join('/')));
    }
    return result;
  }
  async close() {
    this.closed = true; clearInterval(this.timer); clearTimeout(this.recheck);
    for (const watcher of [...this.watchers.values()]) watcher.end();
    for (const mirror of [...this.mirrors.values()]) mirror.end();
    // The app allows 8 s to quit. What an exchange misses follows when the chat reopens.
    await Promise.race([Promise.allSettled([...this.queues.values()]), new Promise(resolve => setTimeout(resolve, 2500).unref())]);
    for (const child of this.children) child.kill();
    await this.saving?.catch(() => {});
  }
}
