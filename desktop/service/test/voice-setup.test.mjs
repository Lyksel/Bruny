import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolveCommand } from '../platform.mjs';
import { VoiceSetup } from '../voice-setup.mjs';

const python = ['py', 'python3.12', 'python3.11', 'python3.10', 'python3', 'python'].some(name => resolveCommand(name));
async function setup(t, script, options = {}) {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'mrmak-voice-')), file = path.join(repo, 'setup.py'); await writeFile(file, script);
  t.after(() => rm(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const seen = [], value = new VoiceSetup(repo, { script: file, changed: () => { if (value.job) seen.push([value.job.step, value.job.percent]); }, ...options });
  value.installed = async () => { for (const name of process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']) { const found = resolveCommand(name); if (found && !/WindowsApps/i.test(found)) return found; } };
  return { value, seen };
}

test('one click runs the script, shows its progress and reports the end', { skip: !python }, async t => {
  let done = false;
  const { value, seen } = await setup(t, 'import sys\nassert sys.argv[1:] == ["dictation", "--progress"]\nfor line in ["packages", "model 0", "model 55", "check"]: print("PROGRESS " + line, flush=True)\n', { ready: async () => done, finished: async () => { done = true; } });
  assert.deepEqual((await value.status()).items.map(item => item.state), ['missing', 'missing']);
  value.start('dictation'); assert.equal((await value.status()).items[0].state, 'running'); assert.throws(() => value.start('read-aloud'), /Wait for it/); assert.throws(() => value.start('x'), /Choose dictation/);
  await value.job.done; assert.equal((await value.status()).items[0].state, 'ready'); assert.ok(seen.some(([step, percent]) => /voice model/.test(step) && percent === 55));
});

test('a failure is explained and can be tried again; cancel leaves no error', { skip: !python }, async t => {
  const { value } = await setup(t, 'import sys, time\nif sys.argv[1] == "dictation":\n    print("ERROR: No matching distribution"); sys.exit(1)\ntime.sleep(60)\n');
  value.start('dictation'); await value.job.done; const failed = (await value.status()).items[0]; assert.deepEqual([failed.state, failed.error], ['failed', 'No matching distribution']);
  value.start('read-aloud'); while (!value.job?.child) await new Promise(resolve => setTimeout(resolve, 20)); const at = Date.now(); await value.cancel('read-aloud');
  assert.ok(Date.now() - at < 10_000); assert.equal((await value.status()).items[1].state, 'missing');
});

test('without a usable Python a verified copy is fetched, and a changed download is refused', async t => {
  const { value } = await setup(t, '', { find: () => null, fetcher: async () => ({ ok: true, arrayBuffer: async () => new TextEncoder().encode('changed').buffer }) }); value.installed = VoiceSetup.prototype.installed;
  value.start('dictation'); await value.job.done; assert.match((await value.status()).items[0].error, /damaged/);
});
