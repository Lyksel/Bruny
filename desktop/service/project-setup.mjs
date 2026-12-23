import { access, appendFile, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { REGENERATED, commitAll, git, inspect } from './project-git.mjs';
import { within } from './util.mjs';

// Gives a folder without Git a repository on this computer, so that its chats can run
// on the other one. Nothing is uploaded: the repository has no remote.
const HEAVY = 20 * 1024 * 1024;
const SKIP = new Set(REGENERATED);
const exists = file => access(file).then(() => true, () => false);

function refuseBroad(folder) {
  const target = path.resolve(folder), home = os.homedir();
  if (target === path.parse(target).root || within(target, home)) throw new Error('Choose one project folder. This one holds your whole account or drive.');
}

// What the first commit would hold: total size, and the large items one may leave out.
export async function surveyFolder(folder, { limit = 8000 } = {}) {
  refuseBroad(folder);
  const end = Date.now() + limit, sizes = new Map(), nested = [];
  let size = 0, files = 0, complete = true;
  const visit = async (directory, parts) => {
    if (Date.now() > end) { complete = false; return; }
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    if (parts.length && entries.some(item => item.name === '.git')) { nested.push(parts.join('/')); return; }
    for (const entry of entries) {
      if (Date.now() > end) { complete = false; return; }
      if (SKIP.has(entry.name) || entry.isSymbolicLink()) continue;
      const file = path.join(directory, entry.name), next = [...parts, entry.name];
      if (entry.isDirectory()) { await visit(file, next); continue; }
      const bytes = (await stat(file).catch(() => null))?.size || 0;
      size += bytes; files++;
      // Large data is usually one folder down, such as data/history.
      for (const depth of [1, 2]) if (next.length >= depth) { const key = next.slice(0, depth).join('/'); const saved = sizes.get(key) || { size: 0, directory: next.length > depth }; saved.size += bytes; sizes.set(key, saved); }
    }
  };
  await visit(path.resolve(folder), []);
  const large = [...sizes].filter(([, item]) => item.size >= HEAVY).map(([name, item]) => ({ path: name, ...item }));
  // A folder whose size comes from one large child is named by that child only.
  const heavy = large.filter(item => !large.some(child => child.path.startsWith(`${item.path}/`) && child.size > item.size * 0.8)).sort((a, b) => b.size - a.size).slice(0, 8);
  return { size, files, complete, heavy, nested: nested.slice(0, 20) };
}

const pattern = file => `/${file.replace(/[\\*?[\]]/g, '\\$&')}`;
export async function setUpProject(folder, { exclude = [] } = {}) {
  const top = path.resolve(folder);
  refuseBroad(top);
  if (await inspect(top)) throw new Error('This folder already belongs to a Git project.');
  for (const item of exclude) if (typeof item !== 'string' || !item || item.includes('\n') || !within(top, path.resolve(top, item)) || path.resolve(top, item) === top) throw new Error('Choose folders inside this project.');
  const ignore = path.join(top, '.gitignore'), before = await readFile(ignore, 'utf8').catch(() => null);
  const present = new Set((before || '').split(/\r?\n/).map(line => line.trim()));
  const lines = [...REGENERATED.map(name => `${name}/`), '.env', '.env.*', '!.env.example', ...exclude.map(pattern)].filter(line => !present.has(line) && !present.has(line.replace(/\/$/, '')));
  const created = !await exists(path.join(top, '.git'));
  try {
    await git(top, ['init', '-q', '-b', 'main']);
    if (process.platform === 'win32') await git(top, ['config', 'core.longpaths', 'true']);
    for (const [key, value] of [['user.name', 'Bruny'], ['user.email', 'mrmak@localhost']]) if (!(await git(top, ['config', key], { codes: [0, 1] })).stdout.trim()) await git(top, ['config', key, value]);
    if (lines.length) {
      const text = `${before === null ? '' : `${before && !before.endsWith('\n') ? '\n' : ''}\n`}# Added by Bruny for project sync\n${lines.join('\n')}\n`;
      await (before === null ? writeFile : appendFile)(ignore, text);
    }
    if (!await commitAll(top, 'Start project sync', { timeout: 1_800_000 })) await git(top, ['commit', '-q', '--allow-empty', '-m', 'Start project sync']);
  } catch (error) {
    // Leave the folder as it was. The repository is seconds old and holds no commit.
    if (created && !(await git(top, ['rev-parse', '-q', '--verify', 'HEAD'], { codes: [0, 1, 128] })).stdout.trim()) {
      await rm(path.join(top, '.git'), { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
      if (before === null) await rm(ignore, { force: true }).catch(() => {}); else await writeFile(ignore, before).catch(() => {});
    }
    throw error;
  }
  return inspect(top);
}
