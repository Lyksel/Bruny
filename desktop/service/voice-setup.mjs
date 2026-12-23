import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { isWindows, resolveCommand, terminateProcessTree } from './platform.mjs';

// Sets up local dictation and Read aloud with one click. The work itself is done by
// scripts/setup-local-voice.py, which also runs from a terminal. It needs Python
// 3.10 to 3.12: one that is installed is used, otherwise uv fetches one for Bruny
// alone, into .cache. Nothing outside the repository changes.
export const VOICE = {
  dictation: { label: 'Dictation', size: 490 },
  'read-aloud': { label: 'Read aloud', size: 145 },
};
const VERSIONS = ['3.12', '3.11', '3.10'];
const UV = '0.14.0';
const UV_FILES = {
  'win32-x64': ['uv-x86_64-pc-windows-msvc.zip', '4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f'],
  'win32-arm64': ['uv-aarch64-pc-windows-msvc.zip', '8499027486706f43a068b484e8ff22cc2eafe84d9207da46de848832544ff404'],
  'darwin-arm64': ['uv-aarch64-apple-darwin.tar.gz', '9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1'],
  'darwin-x64': ['uv-x86_64-apple-darwin.tar.gz', '07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f75f45'],
  'linux-x64': ['uv-x86_64-unknown-linux-gnu.tar.gz', '5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9'],
  'linux-arm64': ['uv-aarch64-unknown-linux-gnu.tar.gz', '8c02faed8eca1fba99194a9ee56c4795ff78d894bb28559cc2898257d7a88fef'],
};
// The path of a usable Python on the last line, or nothing.
const PROBE = 'import sys; print(sys.executable if (3, 10) <= sys.version_info[:2] <= (3, 12) else "")';
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const exists = file => access(file).then(() => true, () => false);

export class VoiceSetup {
  constructor(repo, { env = process.env, script = path.join(repo, 'scripts', 'setup-local-voice.py'), ready = async () => false, changed = () => {}, finished = async () => {}, find = resolveCommand, fetcher = fetch } = {}) {
    Object.assign(this, { repo, env, script, ready, changed, finished, find, fetcher });
    this.tools = path.join(repo, '.cache', 'voice-tools'); this.job = null; this.results = {};
  }
  async status() {
    const items = await Promise.all(Object.entries(VOICE).map(async ([id, item]) => {
      const running = this.job?.id === id;
      return { id, ...item, state: running ? 'running' : await this.ready(id) ? 'ready' : this.results[id] ? 'failed' : 'missing', ...(running && { step: this.job.step, percent: this.job.percent }), ...(!running && this.results[id] && { error: this.results[id] }) };
    }));
    return { items };
  }
  start(id) {
    if (!VOICE[id]) throw fail('Choose dictation or Read aloud.');
    if (this.job) { if (this.job.id === id) return; throw fail(`${VOICE[this.job.id].label} is being set up. Wait for it to finish.`, 409); }
    delete this.results[id];
    const job = this.job = { id, step: 'Looking for Python…', percent: null, child: null, cancelled: false, controller: new AbortController() };
    job.done = this.run(job).catch(error => { if (!job.cancelled) this.results[id] = error.message; }).then(async () => {
      const success = !job.cancelled && !this.results[id];
      if (success) await this.finished(id).catch(() => {});
      this.job = null; this.changed();
    });
    this.changed();
  }
  async cancel(id) {
    const job = this.job; if (!job || job.id !== id) return;
    job.cancelled = true; job.controller.abort();
    if (job.child) await terminateProcessTree(job.child.pid, { force: true });
    await job.done;
  }
  close() { return this.job ? this.cancel(this.job.id) : Promise.resolve(); }
  show(job, step, percent = null) {
    if (job.step === step && job.percent === percent) return;
    job.step = step; job.percent = percent; this.changed();
  }
  // Every line reaches `line`; the last ones explain a failure.
  execute(job, file, args, { env = this.env, line = () => {}, timeout } = {}) {
    if (job.cancelled) return Promise.reject(fail('Cancelled.'));
    return new Promise((resolve, reject) => {
      const child = job.child = spawn(file, args, { cwd: this.repo, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }), last = [];
      const timer = timeout && setTimeout(() => void terminateProcessTree(child.pid, { force: true }), timeout);
      for (const stream of [child.stdout, child.stderr]) createInterface({ input: stream }).on('line', text => { if (text.trim()) { last.push(text.trim()); if (last.length > 4) last.shift(); } line(text); });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', code => { clearTimeout(timer); job.child = null; if (job.cancelled) reject(fail('Cancelled.')); else if (code) reject(fail(last.at(-1)?.slice(0, 400) || `The setup ended with code ${code}.`)); else resolve(last.at(-1) || ''); });
    });
  }
  async installed(job) {
    const candidates = [];
    const launcher = isWindows && this.find('py', this.env);
    if (launcher) candidates.push(...VERSIONS.map(version => [launcher, [`-${version}`]]));
    for (const name of [...VERSIONS.map(version => `python${version}`), 'python3', 'python']) { const file = this.find(name, this.env); if (file) candidates.push([file, []]); }
    for (const [file, args] of candidates) {
      // The Microsoft Store's stand-in for a missing Python only opens the store.
      if (/[\\/]WindowsApps[\\/]/i.test(file)) continue;
      const python = await this.execute(job, file, [...args, '-I', '-c', PROBE], { timeout: 15_000 }).catch(() => '');
      if (job.cancelled) throw fail('Cancelled.');
      if (path.isAbsolute(python) && await exists(python)) return python;
    }
    return null;
  }
  async uv(job) {
    const known = this.find('uv', this.env); if (known) return known;
    const [name, digest] = UV_FILES[`${process.platform}-${process.arch}`] || [];
    if (!name) throw fail('Install Python 3.12 on this computer, then try again.');
    const folder = path.join(this.tools, `uv-${UV}`), program = path.join(folder, isWindows ? 'uv.exe' : 'uv');
    if (await exists(program)) return program;
    this.show(job, 'Getting Python…');
    const response = await this.fetcher(`https://github.com/astral-sh/uv/releases/download/${UV}/${name}`, { signal: job.controller.signal });
    if (!response.ok) throw fail('Python could not be downloaded. Check the internet connection and try again.');
    const archive = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(archive).digest('hex') !== digest) throw fail('The download for Python is damaged. Try again.');
    const unpacked = `${folder}.part`;
    await rm(unpacked, { recursive: true, force: true }); await mkdir(unpacked, { recursive: true });
    const file = path.join(this.tools, name); await writeFile(file, archive);
    // Windows brings its own tar, which also reads zip files.
    const tar = isWindows ? path.join(this.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    try { await this.execute(job, tar, ['-xf', file, '-C', unpacked, ...(isWindows ? [] : ['--strip-components=1'])], { timeout: 60_000 }); } finally { await rm(file, { force: true }); }
    if (!isWindows) await chmod(path.join(unpacked, 'uv'), 0o755);
    await rm(folder, { recursive: true, force: true }); await rename(unpacked, folder);
    return program;
  }
  async fetched(job) {
    const uv = await this.uv(job), folder = path.join(this.tools, 'python');
    const env = { ...this.env, UV_PYTHON_INSTALL_DIR: folder, UV_PYTHON_INSTALL_BIN: '0', UV_PYTHON_INSTALL_REGISTRY: '0', UV_NO_CONFIG: '1', UV_PYTHON_DOWNLOADS: 'automatic' };
    this.show(job, 'Getting Python…');
    await this.execute(job, uv, ['python', 'install', '3.12'], { env, timeout: 10 * 60_000 });
    const python = await this.execute(job, uv, ['python', 'find', '--managed-python', '3.12'], { env, timeout: 30_000 });
    if (!path.isAbsolute(python) || !await exists(python)) throw fail('Python could not be set up. Install Python 3.12, then try again.');
    return python;
  }
  async run(job) {
    if (!await exists(this.script)) throw fail('The setup script is missing in the Bruny folder. Update Bruny, then try again.');
    const python = await this.installed(job) || await this.fetched(job);
    this.show(job, 'Installing packages…');
    let problem = null;
    await this.execute(job, python, ['-u', this.script, job.id, '--progress'], {
      env: { ...this.env, PYTHONUTF8: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1', PIP_NO_INPUT: '1' },
      line: text => {
        const found = /^PROGRESS (packages|model|check)(?: (\d+))?$/.exec(text.trim());
        if (found) this.show(job, { packages: 'Installing packages…', model: 'Downloading the voice model…', check: 'Checking that it works…' }[found[1]], found[2] ? Number(found[2]) : null);
        const error = /^(?:ERROR|.*Error|.*error): (.+)$/.exec(text.trim()); if (error) problem = error[1];
      },
    }).catch(error => { throw job.cancelled || !problem ? error : fail(problem.slice(0, 400)); });
  }
}
