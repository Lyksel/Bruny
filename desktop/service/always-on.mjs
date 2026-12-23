import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { FIND, posix, values } from './remote-scripts.mjs';
import { inspect } from './project-git.mjs';

// Keeps Bruny running on another computer of the owner, such as a small home server, so
// that a phone reaches the chats there while this computer is off. The service there is
// this same program without windows (main.mjs --always-on). It works in the clones under
// ~/mrmak, joins the same terminals and has an address of its own for the phone.
//   ~/mrmak/.bruny/app      the program and its packages, replaced by every update
//   ~/mrmak/.bruny/state    settings, paired phones; control.json is private to the user
const HOME = 'mrmak/.bruny', UNIT = 'bruny.service', here = path.dirname(fileURLToPath(import.meta.url));
const ACTIONS = ['enable', 'disable', 'pair', 'approve', 'revoke'];
const SESSION = 'export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"\n';
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

/** A plain tar archive; `tar` there unpacks it. Every name is short and from this program. */
export function archive(files) {
  const parts = [];
  for (const { name, data } of files) {
    let prefix = '', short = name;
    if (Buffer.byteLength(short) > 100) { const cut = name.lastIndexOf('/', 155); prefix = name.slice(0, cut); short = name.slice(cut + 1); }
    if (Buffer.byteLength(short) > 100 || Buffer.byteLength(prefix) > 155) throw new Error(`The file name is too long: ${name}`);
    const head = Buffer.alloc(512);
    head.write(short, 0); head.write('0000644\0', 100); head.write('0000000\0', 108); head.write('0000000\0', 116);
    head.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124); head.write('00000000000\0', 136); head.write('        ', 148);
    head.write('0', 156); head.write('ustar\0' + '00', 257); head.write(prefix, 345);
    head.write(`${head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
    parts.push(head, data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}
async function collect(folder, base, skip = () => false) {
  const found = [];
  for (const item of await readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, item.name), name = `${base}/${item.name}`;
    if (skip(name)) continue;
    if (item.isDirectory()) found.push(...await collect(file, name, skip));
    else if (item.isFile()) found.push({ name, data: await readFile(file) });
  }
  return found;
}

export class AlwaysOn {
  /** `shared` gives the settings that also apply to chats a phone starts there. */
  constructor({ repo, uiDir, remote, settings, save, shared = () => ({}), changed = () => {} }) {
    Object.assign(this, { repo, uiDir, remote, settings, save, shared, changed }); this.job = null;
  }
  // The program as it runs here, without tests and packages: those are installed there.
  program() {
    this.packed ||= (async () => {
      // The packaged app has the pictures in its interface already; a checkout keeps them apart.
      const ui = await collect(this.uiDir, 'dist'), assets = await collect(path.join(here, '../../public/assets'), 'dist/assets').catch(() => []);
      const files = [
        ...await collect(here, 'desktop/service', name => /\/(node_modules|test|__pycache__)$|\/test-[^/]+$/.test(name)),
        ...ui, ...assets.filter(({ name }) => !ui.some(item => item.name === name)),
      ].sort((a, b) => a.name.localeCompare(b.name));
      const sum = createHash('sha256'); for (const { name, data } of files) sum.update(`${name}\0${data.length}\0`).update(data);
      return { files, version: sum.digest('hex').slice(0, 16) };
    })().catch(error => { this.packed = null; throw error; });
    return this.packed;
  }
  place(id = this.settings().alwaysOn?.computer) {
    const place = id && this.remote.place(id);
    if (!place) throw fail('Choose one of your computers first.');
    if (place.system === 'windows') throw fail(`${place.name} runs Windows. This needs a Linux computer.`);
    return place;
  }
  async status(id) {
    const chosen = id || this.settings().alwaysOn?.computer;
    if (!chosen || !this.remote.place(chosen)) return { computer: null };
    const place = this.place(chosen), base = { computer: place.id, name: place.name, step: this.job?.step || null };
    if (this.job) return { ...base, installed: false };
    try {
      const found = values(await this.remote.run(place, `${SESSION}${FIND}echo "version=$(cat "$HOME/${HOME}/app/version" 2>/dev/null)"; echo "active=$(systemctl --user is-active ${UNIT} 2>/dev/null)"`, { timeout: 20_000 }));
      if (!found.version) return { ...base, installed: false };
      const { version } = await this.program(), running = found.active === 'active';
      return { ...base, installed: true, running, update: found.version !== version, mobile: running ? await this.call(place, 'GET', '/api/mobile').catch(error => ({ enabled: false, origin: '', devices: [], pending: [], error: error.message })) : null };
    } catch (error) { return { ...base, installed: this.settings().alwaysOn?.computer === place.id, running: false, offline: !!error.offline, error: error.message }; }
  }
  show(step) { if (this.job) { this.job.step = step; this.changed({ step }); } }
  async install(id) {
    if (this.job) throw fail('This is already being set up.', 409);
    const place = this.place(id); this.job = { step: 'Checking the computer…' }; this.changed({ step: this.job.step });
    try {
      const found = values(await this.remote.run(place, `${SESSION}${FIND}find_cli node; echo "node=$([ -z "$cli" ] || "$cli" --version)"; echo "path=$cli"; echo "npm=$(command -v npm)"; echo "system=$(command -v systemctl)"; echo "tailscale=$(command -v tailscale)"; echo "tmux=$(command -v tmux)"; echo "os=$(uname -s)"`, { timeout: 30_000 }));
      const [major, minor] = (found.node || '').replace(/^v/, '').split('.').map(Number);
      if (found.os !== 'Linux' || !found.system) throw fail(`This needs Linux with systemd on ${place.name}.`);
      if (!found.tmux) throw fail(`Install tmux on ${place.name} first.`);
      if (!found.npm || !(major > 22 || major === 22 && minor >= 6)) throw fail(`Install Node.js 22.6 or newer with npm on ${place.name} first${found.node ? ` (${found.node} is there)` : ''}.`);
      if (!found.tailscale) throw fail(`Install Tailscale on ${place.name} first and sign in with the account of your phone.`);
      const { files, version } = await this.program();
      // The clone of this Bruny folder there has the Workspace cards; without one it starts empty.
      const info = await inspect(this.repo).catch(() => null), clone = info && this.remote.location(place, info).dir;
      this.show('Copying Bruny…');
      await this.remote.run(place, `set -e; umask 077; b="$HOME/${HOME}"; mkdir -p "$b/state" "$b/home/workspace"; [ -e "$b/home/workspace/workspace.json" ] || echo '{"entities":[]}' > "$b/home/workspace/workspace.json"; rm -rf "$b/new"; mkdir "$b/new"; tar -xzf - -C "$b/new"; echo ${version} > "$b/new/version"`, { input: gzipSync(archive(files)), timeout: 300_000 });
      this.show('Installing its packages…');
      // Packages of the same version are kept, so an update takes seconds.
      await this.remote.run(place, `${FIND}find_cli node; set -e; b="$HOME/${HOME}"; s=desktop/service
if [ -d "$b/app/$s/node_modules" ] && cmp -s "$b/app/$s/package-lock.json" "$b/new/$s/package-lock.json" && [ "$(cat "$b/app/node" 2>/dev/null)" = "$("$cli" --version)" ]; then cp -a "$b/app/$s/node_modules" "$b/new/$s/node_modules"
else cd "$b/new/$s"; npm ci --omit=dev --no-audit --no-fund --loglevel=error >&2; fi
"$cli" --version > "$b/new/node"`, { timeout: 900_000 });
      this.show('Starting it…');
      await this.remote.run(place, `${SESSION}${FIND}find_cli node; set -e; b="$HOME/${HOME}"
repo="$b/home"; ${clone ? `[ ! -f "$HOME"/${posix(clone)}/workspace/workspace.json ] || repo="$HOME"/${posix(clone)}` : ':'}
rm -rf "$b/old"; [ ! -d "$b/app" ] || mv "$b/app" "$b/old"; mv "$b/new" "$b/app"; rm -rf "$b/old" "$b/state/control.json"
mkdir -p "$HOME/.config/systemd/user"; cat > "$HOME/.config/systemd/user/${UNIT}" <<END
[Unit]
Description=Bruny, always on for the phone
After=network-online.target

[Service]
ExecStart="$cli" "$b/app/desktop/service/main.mjs" --always-on --repo "$repo" --ui "$b/app/dist" --state "$b/state"
Restart=always
RestartSec=5
# Only the service ends with an update. The chats in tmux keep running.
KillMode=process

[Install]
WantedBy=default.target
END
loginctl enable-linger >/dev/null 2>&1 || :
n=0; while [ ! -S "$XDG_RUNTIME_DIR/bus" ] && [ $n -lt 20 ]; do sleep 0.3; n=$((n + 1)); done
systemctl --user daemon-reload; systemctl --user enable -q ${UNIT}; systemctl --user restart ${UNIT}
n=0; while [ ! -s "$b/state/control.json" ]; do n=$((n + 1)); [ $n -lt 60 ] || { journalctl --user -u ${UNIT} -n 5 -o cat --no-pager >&2; echo "Bruny did not start there." >&2; exit 1; }; sleep 0.5; done
[ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null)" = yes ] || { echo "It would end when nobody is signed in there. Run once on that computer: sudo loginctl enable-linger $(id -un)" >&2; exit 1; }`, { timeout: 120_000 });
      this.settings().alwaysOn = { computer: place.id, name: place.name }; await this.save();
      await this.share().catch(() => {});
      this.show('Opening the private address…');
      let problem = null; await this.mobile('enable').catch(error => { problem = error.message; });
      this.job = null; this.changed({ step: null });
      const status = await this.status(); return problem ? { ...status, error: problem } : status;
    } finally { this.job = null; this.changed({ step: null }); }
  }
  async remove() {
    const place = this.place();
    await this.call(place, 'POST', '/api/mobile/disable', {}).catch(() => {});
    await this.remote.run(place, `${SESSION}${FIND}systemctl --user disable --now ${UNIT} 2>/dev/null; rm -f "$HOME/.config/systemd/user/${UNIT}"; systemctl --user daemon-reload; rm -rf "$HOME/${HOME}"`, { timeout: 60_000 });
    delete this.settings().alwaysOn; await this.save(); this.changed({ step: null });
    return { computer: null };
  }
  // One request to the service there. Its address and token never leave that computer.
  async call(place, method, route, data) {
    const text = await this.remote.run(place, `${FIND}find_cli node; exec "$cli" "$HOME/${HOME}/app/desktop/service/always-on-call.mjs" "$HOME/${HOME}/state/control.json" ${posix(method)} ${posix(route)}`, { input: data === undefined ? '' : JSON.stringify(data), timeout: 45_000 });
    const { status, value } = JSON.parse(text.trim().split('\n').at(-1));
    if (status >= 400) throw fail(value?.error || `${place.name} could not do this.`, status);
    return value;
  }
  async mobile(action, data = {}) {
    const place = this.place();
    if (action && !ACTIONS.includes(action)) throw fail('Not found', 404);
    const value = await this.call(place, action ? 'POST' : 'GET', `/api/mobile${action ? `/${action}` : ''}`, action ? data : undefined);
    if (value.origin !== undefined && value.origin !== this.settings().alwaysOn.origin) { this.settings().alwaysOn = { ...this.settings().alwaysOn, origin: value.origin }; await this.save(); }
    return value;
  }
  /** Chats the phone starts there use the same defaults as here. */
  share() { return this.settings().alwaysOn ? this.call(this.place(), 'POST', '/api/settings', this.shared()) : Promise.resolve(); }
}

// ---- On the computer that stays on -------------------------------------------------
/** The projects there: every clone under ~/mrmak, the last used first. */
export async function clonedProjects(home, names = new Map()) {
  const root = path.join(home, 'mrmak'), found = await Promise.all((await readdir(root, { withFileTypes: true }).catch(() => [])).filter(item => item.isDirectory() && !item.name.startsWith('.')).map(async item => {
    const folder = path.join(root, item.name), git = await stat(path.join(folder, '.git')).catch(() => null); if (!git) return null;
    const used = await stat(path.join(folder, '.git', 'index')).catch(() => git);
    return { path: folder, name: names.get(`mrmak/${item.name}`) || item.name.replace(/-[0-9a-f]{8}$/, ''), sources: ['mrmak'], pinned: false, lastUsedAt: used.mtime.toISOString() };
  }));
  return found.filter(Boolean).sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
}
