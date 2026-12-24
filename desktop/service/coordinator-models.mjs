import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { AGENTS, childEnvironment, codexBinary, commandPath, wrapCommand } from './agents.mjs';
import { claudeModels } from './claude-status.mjs';
import { terminateProcessTree } from './platform.mjs';

// The models King can use, as each CLI itself lists them for the signed-in account:
//   Claude Code: its model catalog, Codex: `model/list` of its app server,
//   Antigravity: `agy models` (https://antigravity.google/docs/cli/headless/).
const agents = ['codex', 'claude', 'antigravity'];
// A model becomes a CLI argument, so it can never look like an option.
export const validCoordinatorModel = value => typeof value === 'string' && /^[a-z0-9][\w.:/@\-[\]]{0,100}$/i.test(value);
/** The saved choice per agent, without anything that is not a model name. */
export const coordinatorModels = value => Object.fromEntries(Object.entries(value && typeof value === 'object' && !Array.isArray(value) ? value : {}).filter(([agent, model]) => agents.includes(agent) && validCoordinatorModel(model)));
/** The model King uses with an agent, or null for the agent's own default. */
export const coordinatorModel = (settings, agent) => coordinatorModels(settings.coordinatorModels)[agent] || (agent === 'codex' && settings.coordinatorModel) || null;

export function antigravityModels(output) {
  return output.split(/\r?\n/).map(line => /^\s*([a-z0-9][a-z0-9.\-]*)(?:\s{2,}|\t)(\S.*)$/.exec(line)).filter(Boolean).map(([, id, name]) => ({ id, name: name.trim() }));
}
async function listAntigravity(env) {
  const command = wrapCommand(commandPath('agy', env), ['models']);
  const { stdout } = await promisify(execFile)(command.file, command.args, { env, windowsHide: true, timeout: 20_000, maxBuffer: 1024 * 1024 });
  return antigravityModels(stdout);
}

// A short-lived app server, so King's own conversation is not touched.
function listCodex(env, timeout = 20_000) {
  const command = codexBinary(env);
  const child = spawn(command.file, [...command.args, 'app-server', '--stdio'], { env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  return new Promise((resolve, reject) => {
    const models = [], send = value => child.stdin.write(JSON.stringify(value) + '\n');
    const timer = setTimeout(() => reject(new Error('Codex did not list its models in time.')), timeout);
    const settle = action => value => { clearTimeout(timer); action(value); };
    child.stdin.on('error', () => {});
    child.once('error', settle(reject)); child.once('exit', () => settle(reject)(new Error('Codex ended before it listed its models.')));
    createInterface({ input: child.stdout }).on('line', line => {
      let message; try { message = JSON.parse(line); } catch { return; }
      if (message.id == null || message.method) return;
      if (message.error) return settle(reject)(new Error(message.error.message || 'Codex could not list its models.'));
      if (message.id === 1) send({ method: 'initialized', params: {} });
      else models.push(...(message.result?.data || []).filter(item => !item.hidden).map(item => ({ id: item.model || item.id, name: item.displayName || item.model || item.id })));
      const cursor = message.id > 1 ? message.result?.nextCursor : null;
      if (message.id === 1 || cursor && message.id < 10) send({ id: message.id + 1, method: 'model/list', params: cursor ? { cursor } : {} });
      else settle(resolve)(models);
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'mrmak_desktop', title: 'Bruny Desktop', version: '0.1.0' }, capabilities: { experimentalApi: true } } });
  }).finally(() => { child.stdin.end(); void terminateProcessTree(child.pid, { force: true }); });
}

const lists = {
  claude: async env => (await claudeModels(env)).map(({ id, name }) => ({ id, name })),
  codex: listCodex, antigravity: listAntigravity,
};
const kept = new Map(), KEEP = 10 * 60_000;
/** The models of one agent. A CLI that has to start for it is asked at most every ten minutes. */
export async function listCoordinatorModels(agent, { repo, env = childEnvironment(repo), fresh = false } = {}) {
  if (!agents.includes(agent)) throw new Error('Choose Codex, Claude Code or Antigravity.');
  const { command, label } = AGENTS.find(item => item.id === agent), file = commandPath(command, env);
  if (!file) throw new Error(`${label} is not installed on this computer.`);
  const known = kept.get(file);
  if (known && !fresh && Date.now() - known.at < KEEP) return known.models;
  const models = Promise.resolve(lists[agent](env)).then(list => {
    const usable = [...new Map(list.filter(item => validCoordinatorModel(item.id)).map(item => [item.id, item])).values()];
    if (!usable.length) throw new Error(`${label} listed no models. Check that it is signed in.`);
    return usable;
  });
  // Claude Code's catalog is a file that it updates itself.
  if (agent !== 'claude') { kept.set(file, { at: Date.now(), models }); models.catch(() => { if (kept.get(file)?.models === models) kept.delete(file); }); }
  return models;
}
