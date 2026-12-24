import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from './server.mjs';
import { saveJson, sleep } from './util.mjs';
import { chmod, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';

const directory = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const option = name => { const index = args.indexOf(name); return index < 0 ? null : args[index + 1]; };
const repo = path.resolve(option('--repo') || process.env.MRMAK_REPO || path.join(directory, '../..'));
// Started by launcher.mjs, which can replace this process by a newer version. Its first line
// says which address and credential the open windows already have.
const managed = args.includes('--managed');
const uiDir = path.resolve(option('--ui') || path.join(directory, '../../dist'));
const stateDir = path.resolve(option('--state') || path.join(repo, '.mrmak'));
// Without windows, on a computer that stays on for the phone (always-on.mjs). Nobody reads
// the startup pipe there; what goes to it would end up in the system's journal.
const alwaysOn = args.includes('--always-on') ? { home: os.homedir(), host: os.hostname(), user: os.userInfo().username } : undefined;
const writeNative = alwaysOn ? () => {} : value => process.stdout.write(JSON.stringify(value) + '\n');
let receive = null; const early = [];
if (!alwaysOn) createInterface({ input: process.stdin }).on('line', line => { if (receive) receive(line); else early.push(line); });
let start = {};
if (managed) { while (!early.length) await sleep(10); start = JSON.parse(early.shift()); }
const service = await createService({ repo, uiDir, stateDir, native: writeNative, restoreSessions: true, alwaysOn, ...(managed && { port: start.port, token: start.token, app: { id: start.id || null, problem: start.problem || null } }) });
// Diagnostics are readable project state. Window credentials travel only over
// the private startup pipe to the desktop shell, never through this file.
await saveJson(path.join(stateDir, 'runtime.json'), { pid: process.pid, origin: service.origin });
writeNative({ type: 'ready', ...service.urls });
if (alwaysOn) { const file = path.join(stateDir, 'control.json'); await writeFile(file, '', { mode: 0o600 }); await chmod(file, 0o600); await writeFile(file, JSON.stringify({ origin: service.origin, token: service.token })); }
let exiting = false;
async function stop() {
  if (exiting) return; exiting = true;
  const deadline = setTimeout(() => process.exit(1), 8000); deadline.unref();
  // A last save that fails, for example because its folder is gone, must not hold up the end.
  await service.close().catch(error => { try { process.stderr.write(`Service could not close cleanly: ${error?.message || error}\n`); } catch { /* The log is gone too. */ } });
  process.exit(0);
}
process.on('SIGINT', stop); process.on('SIGTERM', stop);
if (process.env.MRMAK_PARENT_PID) {
  const parent = Number(process.env.MRMAK_PARENT_PID);
  const timer = setInterval(() => { try { process.kill(parent, 0); } catch { stop(); } }, 2000); timer.unref();
}
receive = line => {
  if (line.trim() === 'quit') { void stop(); return; }
  try { service.nativeMessage(JSON.parse(line)); } catch { /* Ignore malformed native messages. */ }
};
for (const line of early.splice(0)) receive(line);
// Every chat of the windows and the phone depends on this process, and nothing restarts
// it. After the start, an unexpected error is logged and shown instead of ending it all.
process.on('uncaughtException', error => {
  try { process.stderr.write(`${new Date().toISOString()} Service error: ${error?.stack || error}\n`); } catch { /* The log is gone too. */ }
  if (!exiting) service.reportFault(error);
});
