import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { access, chmod, cp, mkdir, readFile, readdir, realpath, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

// Makes a runnable Bruny from the source in the project folder, so nobody has to build it
// by hand after a pull or a change. Each version is complete in a folder of its own:
//   .cache/app/builds/<id>      service and interface; <id> is a hash of the source
//   .cache/app/packages/<name>  npm packages, shared by every version with the same lock file
//   .cache/app/running.json     the version that started last
// Only the source is read; nothing outside .cache/app is written.
const SOURCES = ['index.html', 'vite.config.ts', 'tsconfig.json', 'package.json', 'package-lock.json', 'src', 'public', 'desktop/service', 'workspace/_shared/report.css'];
const SKIP = /(^|\/)(node_modules|__pycache__|\.cache)$|^desktop\/service\/test(-[^/]*)?$|^public\/workspace$/;
const KEEP = 3, LINKS = ['node_modules', 'desktop/service/node_modules'];
const exists = file => access(file).then(() => true, () => false);
const json = async file => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; } };
const hash = (...parts) => { const sum = createHash('sha256'); for (const part of parts) sum.update(part).update('\0'); return sum.digest('hex').slice(0, 16); };
export const appFolder = repo => path.join(repo, '.cache', 'app');
export const buildFolder = (repo, id) => path.join(appFolder(repo), 'builds', id);

/** The finished version with this id, or null. */
export async function finished(repo, id) {
  if (!/^[0-9a-f]{16}$/.test(id || '')) return null;
  const dir = buildFolder(repo, id), info = await json(path.join(dir, 'build.json'));
  return info?.id === id ? { ...info, dir, main: path.join(dir, 'desktop/service/main.mjs'), ui: path.join(dir, 'dist') } : null;
}

/** Whether this folder holds the source of Bruny, not only Workspace content. */
export const hasSource = async repo => (await Promise.all(['src/main.tsx', 'package-lock.json', 'desktop/service/app-build.mjs'].map(file => exists(path.join(repo, file))))).every(Boolean);

async function sourceFiles(repo) {
  const found = [];
  const visit = async name => {
    if (SKIP.test(name)) return;
    const info = await stat(path.join(repo, name)).catch(() => null);
    if (info?.isFile()) found.push({ name, size: info.size, time: info.mtimeMs });
    else if (info?.isDirectory()) for (const item of await readdir(path.join(repo, name), { withFileTypes: true })) if (item.isFile() || item.isDirectory()) await visit(`${name}/${item.name}`);
  };
  for (const name of SOURCES) await visit(name);
  return found.sort((a, b) => a.name < b.name ? -1 : 1);
}
/** Changes when a source file does. Cheap: it reads no contents. */
export const signature = async repo => hash(...(await sourceFiles(repo)).map(({ name, size, time }) => `${name}:${size}:${time}`));

// What went wrong comes first in these programs; the call stack below it helps nobody.
const brief = output => stripVTControlCharacters(output).split('\n').filter(line => line.trim() && !/^\s*at |^\s*(errors: |\})/.test(line)).join('\n').trim().slice(0, 900);
function run(command, args, { cwd, timeout }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_ENV: 'production', NO_COLOR: '1' } });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { if (output.length < 20_000) output += data; });
    const timer = setTimeout(() => child.kill(), timeout);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => { clearTimeout(timer); if (code === 0) resolve(output); else reject(new Error(brief(output) || `${path.basename(command)} ended with code ${code}.`)); });
  });
}
async function npm(args, cwd) {
  // On Windows npm is a script next to node.exe that only a shell can start, so its program is run directly.
  let command = 'npm', first = [];
  if (process.platform === 'win32') {
    const folders = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean).map(folder => folder.replace(/^"|"$/g, ''));
    const places = [...folders, process.env.APPDATA && path.join(process.env.APPDATA, 'npm')].filter(Boolean).map(folder => path.join(folder, 'node_modules/npm/bin/npm-cli.js'));
    let program = null; for (const file of places) if (await exists(file)) { program = file; break; }
    if (!program) throw new Error('This version needs new packages, and npm was not found. Install Node.js from nodejs.org once.');
    command = process.execPath; first = [program];
  }
  // Production mode would leave out the tools that build the interface.
  await run(command, [...first, ...args, '--no-audit', '--no-fund', '--loglevel=error'], { cwd, timeout: 600_000 })
    .catch(error => { throw new Error(error.code === 'ENOENT' ? 'This version needs new packages, and npm was not found. Install Node.js from nodejs.org once.' : `The packages could not be installed: ${error.message}`); });
}

// Links are removed on their own first, so that clearing a folder never reaches what they point to.
async function clear(folder) {
  for (const name of LINKS) await unlink(path.join(folder, name)).catch(() => {});
  await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
// A virus scanner can hold a new folder for a moment.
async function settle(from, to, ready) {
  for (let attempt = 0; ; attempt++) {
    try { return await rename(from, to); }
    catch (error) {
      if (await ready()) return await clear(from);
      if (attempt >= 8) throw error;
      await new Promise(resolve => setTimeout(resolve, 60 * 2 ** attempt));
    }
  }
}

async function packages(root, kind, files, args, nearby = []) {
  const name = `${kind}-${hash(files['package-lock.json'], process.platform, process.arch, process.versions.modules)}`, folder = path.join(root, 'packages', name), modules = path.join(folder, 'node_modules');
  const ready = () => exists(path.join(folder, 'ready'));
  if (await ready()) return modules;
  const staging = path.join(root, `staging-${process.pid}-${randomBytes(4).toString('hex')}`);
  try {
    await mkdir(staging, { recursive: true });
    for (const [file, data] of Object.entries(files)) await writeFile(path.join(staging, file), data);
    // The same packages are often on this computer already: no download, and it works offline.
    let source = null; for (const folder of nearby) source ||= await installed(folder, files['package-lock.json']);
    if (source) await cp(source, path.join(staging, 'node_modules'), { recursive: true });
    else await npm(['ci', ...args], staging);
    // npm can unpack node-pty's macOS helper without its execute bit; terminals then do not start.
    if (process.platform === 'darwin') for (const cpu of ['arm64', 'x64']) await chmod(path.join(staging, `node_modules/node-pty/prebuilds/darwin-${cpu}/spawn-helper`), 0o755).catch(() => {});
    await writeFile(path.join(staging, 'ready'), '');
    await mkdir(path.dirname(folder), { recursive: true });
    if (!await ready()) await rm(folder, { recursive: true, force: true });
    await settle(staging, folder, ready);
  } finally { await clear(staging).catch(() => {}); }
  return modules;
}
/** The packages installed in a folder, when they are the ones of this lock file. */
async function installed(folder, lock) {
  const have = (await json(path.join(folder, 'node_modules/.package-lock.json')))?.packages;
  if (!have) return null;
  for (const [name, wanted] of Object.entries(JSON.parse(lock).packages || {})) if (name && (have[name] ? have[name].version !== wanted.version : !wanted.optional)) return null;
  return path.join(folder, 'node_modules');
}

/** Returns the version of the source as it is now, building it when it does not exist yet. */
export async function build(repo, { nearby = [] } = {}) {
  repo = await realpath(repo);
  if (!await hasSource(repo)) return null;
  const root = appFolder(repo), files = new Map();
  for (const { name } of await sourceFiles(repo)) files.set(name, await readFile(path.join(repo, name)));
  const id = hash(...[...files].flat()), known = await finished(repo, id);
  if (known) return known;
  const staging = path.join(root, `staging-${process.pid}-${randomBytes(4).toString('hex')}`), service = path.join(staging, 'desktop/service');
  try {
    // From here on only this copy counts; an agent may be editing the project meanwhile.
    for (const [name, data] of files) { const file = path.join(staging, name); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, data); }
    const text = name => files.get(name).toString();
    const [ui, needed] = await Promise.all([
      installed(repo, text('package-lock.json')).then(folder => folder || packages(root, 'interface', { 'package.json': text('package.json'), 'package-lock.json': text('package-lock.json') }, ['--ignore-scripts', '--include=dev'])),
      packages(root, 'service', { 'package.json': text('desktop/service/package.json'), 'package-lock.json': text('desktop/service/package-lock.json') }, ['--omit=dev'], [...nearby, path.join(repo, 'desktop/service')]),
    ]);
    await symlink(ui, path.join(staging, 'node_modules'), 'junction');
    await symlink(needed, path.join(service, 'node_modules'), 'junction');
    await Promise.all([
      run(process.execPath, [path.join(staging, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn'], { cwd: staging, timeout: 180_000 }).catch(error => { throw new Error(`The interface could not be built: ${error.message}`); }),
      // Loads every module of the service once, without starting it.
      run(process.execPath, ['--input-type=module', '-e', 'await import("./server.mjs"); process.exit(0)'], { cwd: service, timeout: 60_000 }).catch(error => { throw new Error(`The service has an error: ${error.message}`); }),
    ]);
    await cp(path.join(staging, 'public/assets'), path.join(staging, 'dist/assets'), { recursive: true });
    await unlink(path.join(staging, 'node_modules'));
    for (const name of new Set(SOURCES.map(name => name.split('/')[0]))) if (name !== 'desktop') await rm(path.join(staging, name), { recursive: true, force: true });
    await writeFile(path.join(staging, 'build.json'), JSON.stringify({ id, version: JSON.parse(text('package.json')).version, builtAt: new Date().toISOString() }));
    await mkdir(path.join(root, 'builds'), { recursive: true });
    if (!await finished(repo, id)) await clear(buildFolder(repo, id));
    await settle(staging, buildFolder(repo, id), () => finished(repo, id));
  } finally { await clear(staging).catch(() => {}); }
  await prune(repo, id).catch(() => {});
  return finished(repo, id);
}

/** Keeps the newest versions and the one that runs, with their packages. */
async function prune(repo, newest) {
  const root = appFolder(repo), running = (await json(path.join(root, 'running.json')))?.id, used = new Set();
  const builds = (await Promise.all((await readdir(path.join(root, 'builds'))).map(id => finished(repo, id)))).filter(Boolean).sort((a, b) => b.builtAt.localeCompare(a.builtAt));
  for (const [index, item] of builds.entries()) {
    if (index >= KEEP && item.id !== running && item.id !== newest) await clear(item.dir);
    else used.add(path.basename(path.dirname(await realpath(path.join(item.dir, 'desktop/service/node_modules')).catch(() => '/none/none'))));
  }
  for (const name of await readdir(path.join(root, 'packages'))) if (name.startsWith('service-') && !used.has(name)) await rm(path.join(root, 'packages', name), { recursive: true, force: true });
  // Left behind when a build was cut off. A running one is younger.
  for (const name of await readdir(root)) if (name.startsWith('staging-') && Date.now() - (await stat(path.join(root, name))).mtimeMs > 3_600_000) await clear(path.join(root, name));
}

/** Builds with the recipe of the project folder, which belongs to its source, in a process of its own. */
export function buildApart(repo, { gentle = false, nearby } = {}) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(repo, 'desktop/service/app-build.mjs'), '--repo', repo, ...(gentle ? ['--gentle'] : []), ...(nearby ? ['--packages', nearby] : [])], { cwd: repo, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let output = ''; child.stdout.on('data', data => { output += data; });
    child.once('error', error => resolve({ error: error.message }));
    child.once('close', () => { try { resolve(JSON.parse(output.trim().split('\n').at(-1))); } catch { resolve({ error: 'The new version could not be built.' }); } });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const option = name => { const at = process.argv.indexOf(name); return at < 0 ? null : process.argv[at + 1]; };
  const repo = path.resolve(option('--repo') || '.'), nearby = option('--packages') ? [option('--packages')] : [];
  if (process.argv.includes('--gentle')) try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* Not allowed here. */ }
  try { console.log(JSON.stringify(await build(repo, { nearby }) || { error: 'This folder does not hold the source of Bruny.' })); }
  catch (error) { console.log(JSON.stringify({ error: String(error.message).slice(-1500) })); process.exitCode = 1; }
}
