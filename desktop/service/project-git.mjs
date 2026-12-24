import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import path from 'node:path';

// The Git steps around opening a chat: what is uncommitted, saving it, and taking
// over new commits. Nothing here discards work: commits are only fast-forwarded or
// merged when Git reports no conflict, and changes are never stashed or reset.
const ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_LITERAL_PATHSPECS: '1', LC_ALL: 'C' };

// New files that look like credentials are never committed automatically.
const PRIVATE = /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]+)?|[^/]+\.(pem|pfx|p12|key)|\.npmrc|\.netrc|id_(rsa|ed25519|ecdsa)|credentials\.json|auth\.json|tokens?\.json)$/i;
// Another computer's version of a file is stored as name.from-host.ext (besideName) and is as private as the file itself.
export const privateFile = file => [file, file.replace(/\.from-[^/]+$/, ''), file.replace(/\.from-[^/]+(\.[^./]+)$/, '$1')].some(name => PRIVATE.test(name));
// Folders a tool writes again by itself. They are neither committed at setup nor copied.
export const REGENERATED = ['node_modules', '.godot', '.import', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.gradle', '.cache', '.parcel-cache', '.next', '.nuxt', '.svelte-kit', '.turbo'];

export function git(cwd, args, { env, input, timeout = 60_000, codes = [0] } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['-c', 'core.quotepath=off', '-C', cwd, ...args], { env: { ...ENV, ...env }, windowsHide: true });
    const out = [], err = [];
    const timer = setTimeout(() => { child.kill(); reject(new Error(`Git did not finish in time (${args[0]}).`)); }, timeout);
    child.stdout.on('data', data => out.push(data));
    child.stderr.on('data', data => { if (err.length < 200) err.push(data); });
    child.stdin.on('error', () => {});
    child.once('error', error => { clearTimeout(timer); reject(error.code === 'ENOENT' ? new Error('Git is not installed on this computer.') : error); });
    child.once('close', code => {
      clearTimeout(timer);
      const stdout = Buffer.concat(out).toString('utf8'), stderr = Buffer.concat(err).toString('utf8').trim();
      if (codes.includes(code)) resolve({ code, stdout, stderr });
      else reject(Object.assign(new Error(stderr.split('\n').filter(item => item.trim() && !/^(warning|hint):/.test(item)).slice(0, 4).join(' ').slice(0, 600) || `Git ${args[0]} failed (${code}).`), { exitCode: code, stderr }));
    });
    child.stdin.end(input);
  });
}
// Combining the work of two computers needs `git merge-tree --write-tree`, new in Git 2.38.
export const NEEDED_GIT = '2.38';
/** The number in the answer of `git --version`, or null. */
export const gitNumber = text => /(\d+\.\d+(?:\.\d+)*)/.exec(text || '')?.[1] || null;
/** True only for a version that is known to be too old. */
export const oldGit = text => {
  const number = gitNumber(text); if (!number) return false;
  const [major, minor] = number.split('.').map(Number), [first, second] = NEEDED_GIT.split('.').map(Number);
  return major < first || major === first && minor < second;
};
export const oldGitNote = (text, where = 'this computer') => `Git ${gitNumber(text)} on ${where} is too old: combining work from two computers needs Git ${NEEDED_GIT} or newer. Update Git there.`;
const line = async (...args) => (await git(...args)).stdout.trim();
const quiet = (...args) => line(...args).catch(() => '');

export const repositoryRoot = async folder => { const top = await quiet(folder, ['rev-parse', '--show-toplevel']); return top ? path.resolve(top) : null; };

// Porcelain v1 -z. `add` marks what still has to be staged; a nested repository
// ("folder/") cannot be committed from here.
export function changes(output) {
  const dirty = [], held = [], add = [], parts = output.split('\0');
  for (let index = 0; index < parts.length; index++) {
    const item = parts[index];
    if (item.length < 4) continue;
    const file = item.slice(3);
    if (item[0] === 'R' || item[0] === 'C') index++;
    if (item[0] === '?' && (privateFile(file) || file.endsWith('/'))) { held.push(file); continue; }
    dirty.push(file);
    if (item[1] !== ' ') add.push(file);
  }
  return { dirty, held, add };
}

async function operation(top) {
  for (const name of ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']) {
    const file = path.resolve(top, await line(top, ['rev-parse', '--git-path', name]));
    if (await access(file).then(() => true, () => false)) return true;
  }
  return false;
}

// The repository holding a folder, or null.
export async function inspect(folder) {
  const top = await repositoryRoot(folder);
  if (!top) return null;
  const [branch, head, prefix, status, unfinished] = await Promise.all([
    quiet(top, ['symbolic-ref', '-q', '--short', 'HEAD']), quiet(top, ['rev-parse', '-q', '--verify', 'HEAD']), quiet(folder, ['rev-parse', '--show-prefix']),
    git(top, ['status', '--porcelain', '-z', '--untracked-files=all']), operation(top),
  ]);
  return { top, prefix, branch: branch || null, head: head || null, unfinished, ...changes(status.stdout) };
}

export async function commitAll(top, message, { timeout = 180_000 } = {}) {
  const { add, dirty } = changes((await git(top, ['status', '--porcelain', '-z', '--untracked-files=all'])).stdout);
  if (!dirty.length) return false;
  if (add.length) await git(top, ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: add.join('\0'), timeout });
  if ((await git(top, ['diff', '--cached', '--quiet'], { codes: [0, 1] })).code === 0) return false;
  await git(top, ['commit', '-q', '-m', message], { timeout });
  return true;
}

const count = async (top, range) => Number(await line(top, ['rev-list', '--count', range]));

const names = text => text.split('\0').filter(Boolean);

// Brings `ref` into the current branch. `state`: current, updated, conflict or blocked.
// `files` names what both sides changed; `combine` first commits the work here.
export async function integrate(top, ref, label, { combine } = {}) {
  if (await operation(top)) return { state: 'blocked', message: 'A merge or rebase is unfinished in this project. Finish it first.' };
  const incoming = await count(top, `HEAD..${ref}`);
  if (!incoming) return { state: 'current', commits: 0 };
  const own = await count(top, `${ref}..HEAD`);
  const commits = `${incoming} new ${incoming === 1 ? 'commit' : 'commits'} from ${label}`;
  if (own) {
    const version = await quiet(top, ['--version']);
    if (oldGit(version)) return { state: 'blocked', commits: incoming, message: `${commits} could not be combined with yours. ${oldGitNote(version)} Nothing was changed.` };
    // A trial merge that touches neither the working files nor the index.
    const trial = await git(top, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', 'HEAD', ref], { codes: [0, 1] });
    if (trial.code) return { state: 'conflict', commits: incoming, files: [...new Set(names(trial.stdout).slice(1))], ref: label, message: `${commits} conflict with yours. Both versions are kept: merge ${label} when you are ready.` };
  }
  // An ignored file here, such as a local database, is work too: never replace it silently.
  try { await git(top, ['merge', '--no-autostash', '--no-overwrite-ignore', '--no-edit', '-q', ...(own ? ['--no-ff', '-m', `Merge ${label}`] : ['--ff-only']), ref], { timeout: 180_000 }); }
  catch (error) {
    // Git refuses before changing anything when uncommitted files overlap.
    if (own && await operation(top)) await git(top, ['merge', '--abort']).catch(() => {});
    if (!/overwritten|local changes/i.test(error.stderr || '')) return { state: 'blocked', commits: incoming, message: `${commits} could not be merged: ${error.message}` };
    const [{ dirty }, theirs] = await Promise.all([inspect(top), git(top, ['diff', '--name-only', '-z', `HEAD...${ref}`])]);
    const changed = new Set(names(theirs.stdout)), files = dirty.filter(file => changed.has(file));
    if (combine && dirty.length && await commitAll(top, combine)) return integrate(top, ref, label);
    return { state: 'blocked', commits: incoming, ...(files.length && { files }), message: files.length ? `${commits} change files you have not committed yet. Commit them, then sync again.` : `${commits} would replace a file here that Git does not track: ${error.message}` };
  }
  return { state: 'updated', commits: incoming, message: `Pulled ${commits}.` };
}

// New commits from the branch's own upstream, such as GitHub.
export async function pullUpstream(top, { timeout = 20_000 } = {}) {
  const upstream = await quiet(top, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);
  const branch = upstream && await quiet(top, ['symbolic-ref', '-q', '--short', 'HEAD']);
  const remote = branch && await quiet(top, ['config', `branch.${branch}.remote`]);
  if (!remote || remote === '.') return { state: 'none' };
  try { await git(top, ['fetch', '--quiet', remote], { timeout }); }
  catch { return { state: 'offline', message: `Could not check ${remote} for new commits. This chat uses the files you have.` }; }
  return integrate(top, upstream, upstream);
}
