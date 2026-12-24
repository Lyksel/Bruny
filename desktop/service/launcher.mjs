import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { appFolder, buildApart, finished, hasSource } from './app-build.mjs';
import { readJson, saveJson } from './util.mjs';

// Runs between the app shell and the service. It starts the version of Bruny that matches the
// project folder, falls back to the last one that worked, and replaces the service by a newer
// version while the windows stay open. The shell keeps one connection and one address.
const here = path.dirname(fileURLToPath(import.meta.url));
const newer = (a, b) => {
  const [x, y] = [a, b].map(version => String(version || 0).split('.').map(Number));
  for (let index = 0; index < 3; index++) if ((x[index] || 0) !== (y[index] || 0)) return (x[index] || 0) > (y[index] || 0);
  return false;
};

/** `patience` is how long the start waits for a new version before it opens the last one. */
export async function launch(args, { input = process.stdin, output = process.stdout, patience = 20_000, startLimit = 60_000, build = buildApart, exit = code => process.exit(code) } = {}) {
  const option = name => { const index = args.indexOf(name); return index < 0 ? null : args[index + 1]; };
  const repo = path.resolve(option('--repo') || path.join(here, '../..')), record = path.join(appFolder(repo), 'running.json');
  const included = { id: null, main: path.join(here, 'main.mjs'), ui: path.resolve(option('--ui') || path.join(here, '../../dist')) };
  const rest = args.filter((value, index) => !['--repo', '--ui'].includes(value) && !['--repo', '--ui'].includes(args[index - 1]));
  let child = null, current = null, windows = null, shortcut = null, leaving = false, replacing = false;
  const tell = line => { try { child?.stdin.write(`${line}\n`); } catch { /* It has just ended. */ } };

  // Resolves with null once the version is up, or with what went wrong.
  const start = (version, problem) => new Promise(resolve => {
    const proc = child = spawn(process.execPath, [version.main, '--managed', '--repo', repo, '--ui', version.ui, ...rest], { cwd: repo, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, MRMAK_PARENT_PID: String(process.pid) } });
    let up = false, log = '';
    const limit = setTimeout(() => { log += '\nIt did not start in time.'; proc.kill(); }, startLimit);
    proc.stdin.on('error', () => {});
    proc.stderr.on('data', data => { process.stderr.write(data); if (!up) log = (log + data).slice(-4000); });
    proc.once('error', error => { log += error.message; });
    createInterface({ input: proc.stdout }).on('line', line => {
      let event; try { event = JSON.parse(line); } catch { return; }
      if (event.type === 'restart') { void replace(event.id); return; }
      if (event.type !== 'ready') { output.write(`${line}\n`); return; }
      up = true; clearTimeout(limit); current = version;
      // The shell opens its windows once; after that they only connect again.
      if (!windows) { const url = new URL(event.chats); windows = { port: Number(url.port), token: url.searchParams.get('token') }; output.write(`${line}\n`); }
      if (version.id) void saveJson(record, { id: version.id }).catch(() => {});
      if (shortcut) tell(shortcut);
      resolve(null);
    });
    proc.once('close', code => {
      clearTimeout(limit); if (child === proc) child = null;
      if (!up) resolve(log.split('\n').filter(line => line.trim() && !/^\s*at |^Node\.js v/.test(line)).join('\n').trim().slice(-900) || `It ended with code ${code}.`);
      else if (!replacing || leaving) exit(leaving ? 0 : code || 0);
    });
    tell(JSON.stringify({ ...windows, id: version.id, problem }));
  });
  // Tries the versions in order. The first problem is shown in the one that starts.
  const startFirst = async (versions, problem = null) => {
    const tried = new Set();
    for (const version of versions) {
      if (!version || tried.has(version.main) || leaving) continue;
      tried.add(version.main);
      const failure = await start(version, problem);
      if (!failure) return true;
      problem ||= { id: version.id, message: failure };
    }
    return false;
  };
  const stop = async () => {
    const proc = child; if (!proc) return;
    const ended = new Promise(resolve => proc.once('close', resolve));
    tell('quit'); const late = setTimeout(() => proc.kill(), 10_000);
    await ended; clearTimeout(late);
  };
  const replace = async id => {
    if (replacing || leaving) return;
    const next = await finished(repo, id), before = current;
    if (!next || replacing || leaving) return;
    replacing = true;
    try { await stop(); if (!await startFirst([next, before, included])) exit(leaving ? 0 : 1); }
    finally { replacing = false; }
  };
  const quit = () => { leaving = true; if (child) tell('quit'); else exit(0); };

  createInterface({ input }).on('line', line => {
    if (line.trim() === 'quit') { quit(); return; }
    // The shell reports its shortcut before anything runs; every version needs to know it.
    if (line.includes('"native-settings"')) shortcut = line;
    if (current && child) tell(line);
  });
  process.on('SIGINT', quit); process.on('SIGTERM', quit);
  const shell = Number(process.env.MRMAK_PARENT_PID);
  if (shell) setInterval(() => { try { process.kill(shell, 0); } catch { quit(); } }, 2000).unref();

  const versions = [included]; let problem = null;
  // A newer installer wins over a folder whose source was never updated.
  const own = await readJson(path.join(here, 'package.json'), {}), folder = await hasSource(repo) ? await readJson(path.join(repo, 'package.json'), {}) : null;
  if (folder && !newer(own.version, folder.version)) {
    versions.unshift(await finished(repo, (await readJson(record, null))?.id));
    let late; const built = await Promise.race([build(repo, { nearby: here }), new Promise(resolve => { late = setTimeout(resolve, patience); })]);
    clearTimeout(late);
    if (built?.error) problem = { id: null, message: built.error };
    else if (built) versions.unshift(built);
  }
  if (!await startFirst(versions, problem)) exit(leaving ? 0 : 1);
}
