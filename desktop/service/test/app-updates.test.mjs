import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createInterface } from 'node:readline';
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, finished, signature } from '../app-build.mjs';
import { launch } from '../launcher.mjs';
import { AppUpdates } from '../app-updates.mjs';

const put = async (repo, name, text) => { const file = path.join(repo, name); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, text); };
// A stand-in service that speaks the same protocol and says which version it is.
const service = (label, extra = '') => `import { createInterface } from 'node:readline';
${extra}
let first = true;
createInterface({ input: process.stdin }).on('line', line => {
  if (first) { first = false; const start = JSON.parse(line), port = start.port || 4100, token = start.token || 'first-token';
    console.log(JSON.stringify({ type: 'hello', label: '${label}', port, token, id: start.id, problem: start.problem }));
    console.log(JSON.stringify({ type: 'ready', chats: 'http://127.0.0.1:' + port + '/?token=' + token })); return; }
  if (line === 'quit') process.exit(0);
  console.log(JSON.stringify({ type: 'heard', label: '${label}', line }));
});`;
async function project(version = '9.0.0') {
  const repo = await realpath(await mkdtemp(path.join(os.tmpdir(), 'bruny-build-'))), lock = '{"packages":{"":{}}}';
  const files = {
    'index.html': 'x', 'vite.config.ts': '', 'tsconfig.json': '{}', 'package.json': JSON.stringify({ version }), 'package-lock.json': lock, 'node_modules/.package-lock.json': lock,
    'node_modules/vite/bin/vite.js': "const fs = require('fs'); const text = fs.readFileSync('src/main.tsx', 'utf8'); if (text.includes('BROKEN')) { console.error('main.tsx: unexpected token\\n    at deep (stack.js:1:1)'); process.exit(1); } fs.mkdirSync('dist/assets', { recursive: true }); fs.writeFileSync('dist/index.html', text);",
    'src/main.tsx': 'one', 'public/assets/logo.svg': '<svg/>', 'public/workspace/huge.txt': 'never copied', 'workspace/_shared/report.css': '',
    'desktop/service/package.json': '{"type":"module"}', 'desktop/service/package-lock.json': lock, 'desktop/service/node_modules/.package-lock.json': lock, 'desktop/service/node_modules/kept/index.js': '',
    'desktop/service/app-build.mjs': '', 'desktop/service/server.mjs': '', 'desktop/service/main.mjs': service('one'), 'desktop/service/test/x.test.mjs': '',
  };
  for (const [name, text] of Object.entries(files)) await put(repo, name, text);
  return repo;
}
const gone = repo => rm(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

test('the source becomes a complete version once, and its folder is left as it was', async () => {
  const repo = await project();
  try {
    const first = await build(repo);
    assert.equal(await readFile(path.join(first.ui, 'index.html'), 'utf8'), 'one');
    await access(path.join(first.ui, 'assets/logo.svg')); await access(path.join(first.dir, 'desktop/service/node_modules/kept/index.js'));
    assert.deepEqual((await readdir(first.dir)).sort(), ['build.json', 'desktop', 'dist']);
    assert.equal((await readdir(path.join(first.dir, 'desktop/service'))).includes('test'), false);
    assert.equal((await build(repo)).builtAt, first.builtAt, 'an unchanged source is not built again');
    const before = await signature(repo); await put(repo, 'src/main.tsx', 'two, longer'); assert.notEqual(await signature(repo), before);
    assert.notEqual((await build(repo)).id, first.id);
    // Old versions go, the running one stays, and linked packages survive the clearing.
    await writeFile(path.join(repo, '.cache/app/running.json'), JSON.stringify({ id: first.id }));
    for (const text of ['three', 'four', 'five', 'six']) { await put(repo, 'src/main.tsx', text); await build(repo); }
    assert.equal((await readdir(path.join(repo, '.cache/app/builds'))).length, 4); assert.ok(await finished(repo, first.id));
    await access(path.join(repo, 'node_modules/vite/bin/vite.js')); await access(path.join(repo, 'desktop/service/node_modules/kept/index.js')); await access(path.join(first.dir, 'desktop/service/node_modules/kept/index.js'));
    assert.deepEqual((await readdir(path.join(repo, '.cache/app'))).filter(name => name.startsWith('staging')), []);
  } finally { await gone(repo); }
});

test('source with an error gives a short reason and no version', async () => {
  const repo = await project();
  try {
    await put(repo, 'src/main.tsx', 'BROKEN'); await assert.rejects(build(repo), error => /unexpected token/.test(error.message) && !/stack\.js/.test(error.message));
    await put(repo, 'src/main.tsx', 'fine'); await put(repo, 'desktop/service/server.mjs', '<<<<<<< HEAD'); await assert.rejects(build(repo), /service has an error/);
    assert.equal(await finished(repo, '../../../etc'), null);
    assert.equal(await build(os.tmpdir()), null, 'a folder with only Workspace content has nothing to build');
  } finally { await gone(repo); }
});

function shell(repo, options = {}) {
  const input = new PassThrough(), output = new PassThrough(), events = [], waiting = [];
  createInterface({ input: output }).on('line', line => { events.push(JSON.parse(line)); for (const check of [...waiting]) check(); });
  let ended; const exit = new Promise(resolve => { ended = resolve; });
  const until = (type, count = 1) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No ${type}: ${JSON.stringify(events)}`)), 15_000);
    const check = () => { const found = events.filter(event => event.type === type); if (found.length >= count) { clearTimeout(timer); resolve(found[count - 1]); } };
    waiting.push(check); check();
  });
  void launch(['--repo', repo, '--ui', repo], { input, output, exit: ended, build: target => build(target).catch(error => ({ error: error.message })), ...options });
  return { events, until, exit, send: value => input.write(`${typeof value === 'string' ? value : JSON.stringify(value)}\n`) };
}

test('the version of the folder starts, and a new one takes over the open windows', { timeout: 60_000 }, async () => {
  const repo = await project();
  try {
    await put(repo, 'desktop/service/main.mjs', service('one', "setTimeout(() => console.log(JSON.stringify({ type: 'window', action: 'show' })), 50);"));
    const app = shell(repo); app.send({ type: 'native-settings', winKey: true });
    assert.equal((await app.until('hello')).label, 'one'); await app.until('ready');
    assert.match((await app.until('heard')).line, /winKey/, 'the shortcut reported before the start arrives');
    await app.until('window');
    // The next version asks to be replaced by itself, as the service does after a click.
    await put(repo, 'desktop/service/main.mjs', service('two')); const next = await build(repo);
    await put(repo, 'desktop/service/main.mjs', service('three', `setTimeout(() => console.log(JSON.stringify({ type: 'restart', id: '${next.id}' })), 100);`)); await build(repo);
    app.send('quit'); assert.equal(await app.exit, 0);
    const again = shell(repo); const two = await again.until('hello', 2);
    assert.deepEqual([two.label, two.port, two.token, two.id], ['two', 4100, 'first-token', next.id]);
    assert.equal(again.events.filter(event => event.type === 'ready').length, 1, 'the shell opens its windows only once');
    again.send('quit'); assert.equal(await again.exit, 0);
  } finally { await gone(repo); }
});

test('a version that does not start or build leaves the last good one running, with the reason', { timeout: 60_000 }, async () => {
  const repo = await project();
  try {
    const app = shell(repo); const good = await app.until('hello'); await app.until('ready'); app.send('quit'); await app.exit;
    await put(repo, 'desktop/service/main.mjs', "throw new Error('no such table');");
    const second = shell(repo), fallen = await second.until('hello');
    assert.equal(fallen.id, good.id); assert.match(fallen.problem.message, /no such table/); assert.notEqual(fallen.problem.id, good.id);
    second.send('quit'); assert.equal(await second.exit, 0);
    await put(repo, 'src/main.tsx', 'BROKEN');
    const third = shell(repo), kept = await third.until('hello'); assert.equal(kept.id, good.id); assert.match(kept.problem.message, /unexpected token/);
    third.send('quit'); await third.exit;
    // A slow build does not hold up the start.
    const slow = shell(repo, { patience: 50, build: () => new Promise(() => {}) }); assert.equal((await slow.until('hello')).id, good.id); slow.send('quit'); await slow.exit;
  } finally { await gone(repo); }
});

test('a newer installer is not replaced by an older folder', { timeout: 40_000 }, async () => {
  const repo = await project('0.0.1'); await put(repo, 'workspace/workspace.json', '{"entities":[]}');
  try {
    let asked = false; const app = shell(repo, { build: async () => { asked = true; return null; } });
    await app.until('ready'); assert.equal(asked, false); app.send('quit'); assert.equal(await app.exit, 0);
  } finally { await gone(repo); }
});

test('changes are prepared once they are quiet, and nothing restarts without a click', async () => {
  const repo = await project(), states = [], asked = []; let result = { id: 'a'.repeat(16) }, builds = 0, busy = false, pulls = 0;
  try {
    const updates = new AppUpdates({ repo, app: { id: 'a'.repeat(16), problem: null }, settings: () => ({}), busy: async () => busy, restart: id => asked.push(id), changed: state => states.push(state), build: async () => { builds++; return result; }, pull: async () => { pulls++; return { state: 'none' }; } });
    await updates.look(); assert.equal(builds, 0); await updates.look(); assert.equal(builds, 1); await updates.look(); assert.equal(builds, 1);
    assert.equal(updates.state.ready, null); assert.throws(() => updates.restart(), /no new version/);
    await put(repo, 'src/main.tsx', 'changed again'); result = { id: 'b'.repeat(16), version: '9.0.0', builtAt: 'now' };
    await updates.look(); assert.equal(builds, 1, 'a file that just changed may still be written'); await updates.look();
    assert.equal(updates.state.ready.id, result.id); assert.deepEqual(asked, []); updates.restart(); assert.deepEqual(asked, [result.id]);
    result = { error: 'unexpected token' }; await updates.check(); assert.equal(updates.state.error, 'unexpected token'); assert.equal(updates.state.ready, null);
    updates.app = { id: 'a'.repeat(16), problem: { id: 'c'.repeat(16) } }; result = { id: 'c'.repeat(16) }; await updates.check(); assert.equal(updates.state.ready, null, 'a version that failed to start is not offered again');
    busy = true; assert.equal(await updates.fetch(), false); assert.equal(pulls, 0, 'files are not changed under a working agent, and a folder without Git is not pulled');
  } finally { await gone(repo); }
});
