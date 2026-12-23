import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { appendFile, copyFile, mkdir, readFile, realpath, rename, rm, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import { git } from './project-git.mjs';
import { within } from './util.mjs';

// Files Git does not carry, such as exports, renders and .env: what the other computer
// lists, and how its versions are put into the project here. A different file that is
// already here always stays; the other version is written next to it.
export function parseListing(text) {
  const files = [], nested = [];
  for (const item of text.split('\0')) {
    const match = /^(-|\d+)\t(\d+)\t([\s\S]+)$/.exec(item);
    if (!match) continue;
    if (match[1] === '-') nested.push(match[3].replace(/\/$/, ''));
    else files.push({ name: match[3], size: Number(match[1]), mtime: Number(match[2]) });
  }
  return { files, nested };
}
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
// A name this computer can store inside the project.
export function storable(name, windows = process.platform === 'win32') {
  const parts = name.split('/');
  // eslint-disable-next-line no-control-regex
  return parts.every(part => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git' && !(windows && (/[\\:*?"<>|\x00-\x1f]|[. ]$/.test(part) || DEVICE.test(part))));
}
export function besideName(name, host) {
  const folder = path.posix.dirname(name), base = path.posix.basename(name), ext = path.posix.extname(base);
  const file = `${base.slice(0, base.length - ext.length)}.from-${host}${ext}`;
  return folder === '.' ? file : `${folder}/${file}`;
}

// Splits the answer of SEND_FILES into files below `folder`. Returns only complete ones.
export async function receiveFiles(stream, folder, wanted) {
  await mkdir(folder, { recursive: true });
  const received = [];
  let head = Buffer.alloc(0), current = null;
  const finish = async () => { const { out, ...file } = current; await new Promise((resolve, reject) => { out.once('error', reject); out.end(resolve); }); received.push(file); current = null; };
  try {
    for await (let chunk of stream) {
      while (chunk.length || current?.left === 0) {
        if (current) {
          const part = chunk.subarray(0, current.left); chunk = chunk.subarray(part.length); current.left -= part.length;
          if (part.length && !current.out.write(part)) await new Promise((resolve, reject) => { current.out.once('drain', resolve); current.out.once('error', reject); });
          if (!current.left) await finish();
          continue;
        }
        const end = chunk.indexOf(0);
        head = Buffer.concat([head, end < 0 ? chunk : chunk.subarray(0, end)]); chunk = end < 0 ? Buffer.alloc(0) : chunk.subarray(end + 1);
        if (end < 0) { if (head.length > 65536) throw new Error('The file transfer was not readable.'); continue; }
        const match = /^(\d+)\t(\d+)\t([\s\S]+)$/.exec(head.toString('utf8')); head = Buffer.alloc(0);
        if (!match || !wanted.has(match[3])) throw new Error('The file transfer was not readable.');
        const staged = path.join(folder, String(received.length)), out = createWriteStream(staged);
        out.on('error', () => {});
        current = { name: match[3], size: Number(match[1]), mtime: Number(match[2]), left: Number(match[1]), staged, out };
      }
    }
  } finally { current?.out.destroy(); }
  return received;
}

const digest = file => new Promise((resolve, reject) => { const hash = createHash('sha256'); createReadStream(file).on('data', data => hash.update(data)).once('error', reject).once('end', () => resolve(hash.digest('hex'))); });
const same = async (a, b) => (await stat(a)).size === (await stat(b)).size && await digest(a) === await digest(b);
const info = file => stat(file).catch(() => null);

// Puts one received file into the project. `known` is what was copied here before.
async function place(top, file, known, host) {
  const attempt = async name => {
    const target = path.join(top, ...name.split('/'));
    // A linked folder must not lead a file out of the project.
    let parent = path.dirname(target);
    while (!await info(parent)) parent = path.dirname(parent);
    if (!within(await realpath(top), await realpath(parent))) throw new Error('This folder is a link to another place.');
    const existing = await info(target), saved = known?.local?.path === name ? known.local : null;
    const ours = existing && saved && saved.size === existing.size && saved.mtimeMs === existing.mtimeMs;
    if (existing && !ours && (!existing.isFile() || !await same(target, file.staged))) return null;
    if (!existing || ours) {
      await mkdir(path.dirname(target), { recursive: true });
      const part = `${target}.mrmak-part`;
      await rename(file.staged, part).catch(() => copyFile(file.staged, part));
      try { await utimes(part, file.mtime, file.mtime); await rename(part, target); } catch (error) { await rm(part, { force: true }); throw error; }
    }
    const now = await stat(target);
    return { path: name, size: now.size, mtimeMs: now.mtimeMs, written: !existing || ours };
  };
  const direct = await attempt(file.name);
  if (direct) return direct;
  for (let index = 1; index < 50; index++) {
    const beside = await attempt(besideName(file.name, index === 1 ? host : `${host}-${index}`));
    if (beside) return { ...beside, beside: true };
  }
  throw new Error('Too many versions of this file.');
}

// Copied files stay out of commits here, whatever .gitignore says at the moment.
async function keepUntracked(top, names) {
  if (!names.length) return;
  // check-ignore does not support literal pathspecs; "./" keeps a leading ":" plain.
  const ignored = new Set((await git(top, ['check-ignore', '-z', '--stdin'], { env: { GIT_LITERAL_PATHSPECS: '0' }, input: names.map(name => `./${name}`).join('\0'), codes: [0, 1] })).stdout.split('\0').map(name => name.slice(2)));
  const tracked = new Set((await git(top, ['ls-files', '-z'])).stdout.split('\0'));
  const open = names.filter(name => !ignored.has(name) && !tracked.has(name));
  if (!open.length) return;
  const file = path.resolve(top, (await git(top, ['rev-parse', '--git-path', 'info/exclude'])).stdout.trim());
  await mkdir(path.dirname(file), { recursive: true });
  const before = await readFile(file, 'utf8').catch(() => '');
  await appendFile(file, `${before && !before.endsWith('\n') ? '\n' : ''}${open.map(name => `/${name.replace(/[\\*?[\]]/g, '\\$&').replace(/ $/, '\\ ')}`).join('\n')}\n`);
}

export async function placeFiles(top, files, manifest, host) {
  const placed = [], failed = [];
  for (const file of files) {
    try {
      const { written, beside, ...local } = await place(top, file, manifest[file.name], host);
      manifest[file.name] = { size: file.size, mtime: file.mtime, local };
      if (written) placed.push({ path: local.path, beside: !!beside });
    } catch (error) { failed.push({ path: file.name, error: error.message }); }
  }
  await keepUntracked(top, placed.map(item => item.path));
  return { placed, failed };
}
