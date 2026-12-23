import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import pty from 'node-pty';
import { ptyOptions, quietPty } from '../platform.mjs';

test('a terminal whose connection breaks does not throw into the service', async () => {
  const proc = quietPty(pty.spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], ptyOptions({ cwd: os.tmpdir(), env: process.env, cols: 80, rows: 24 })));
  try { assert.doesNotThrow(() => proc._socket.emit('error', Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }))); }
  finally { try { proc.kill(); } catch { /* Already closed. */ } }
});

test('an unexpected error is logged and the service keeps answering', { timeout: 40_000 }, async () => {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'mrmak-fault-')), main = fileURLToPath(new URL('../main.mjs', import.meta.url));
  await mkdir(path.join(repo, 'workspace')); await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
  await writeFile(path.join(repo, 'index.html'), 'x');
  await writeFile(path.join(repo, 'fault.cjs'), "process.on('SIGUSR2', () => {}); process.stdin.on('data', data => { if (String(data).includes('fault')) { setImmediate(() => { throw new Error('broken terminal'); }); void Promise.reject(new Error('forgotten promise')); } });");
  const child = spawn(process.execPath, ['--require', path.join(repo, 'fault.cjs'), main, '--repo', repo, '--ui', repo], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, MRMAK_PARENT_PID: '' } });
  let log = ''; child.stderr.on('data', data => { log += data; });
  const closed = new Promise(resolve => child.once('exit', resolve));
  try {
    const ready = await new Promise((resolve, reject) => { closed.then(() => reject(new Error(log))); createInterface({ input: child.stdout }).on('line', line => { const event = JSON.parse(line); if (event.type === 'ready') resolve(event); }); });
    const url = new URL(ready.chats), alive = async () => (await fetch(`${url.origin}/api/bootstrap`, { headers: { Authorization: `Bearer ${url.searchParams.get('token')}` } })).status;
    assert.equal(await alive(), 200);
    child.stdin.write('fault\n');
    for (const end = Date.now() + 10_000; !/broken terminal/.test(log) || !/forgotten promise/.test(log);) { assert.ok(Date.now() < end, log); await new Promise(resolve => setTimeout(resolve, 50)); }
    assert.equal(child.exitCode, null); assert.equal(await alive(), 200);
    child.stdin.write('quit\n'); assert.equal(await closed, 0);
  } finally { child.kill('SIGKILL'); await rm(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
