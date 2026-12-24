import { execFile } from 'node:child_process';
import { accountAgents } from './accounts.mjs';
import { AGENTS, commandPath, inventory, wrapCommand } from './agents.mjs';
import { isMacOS, isWindows } from './platform.mjs';
import { oldGit, oldGitNote } from './project-git.mjs';

// How each agent's terminal program is installed and signed in, from its official
// guide. Settings shows these lines and types them into a terminal; Bruny never runs
// them by itself. `status` ends with 0 when an account is signed in.
const GUIDES = {
  codex: { guide: 'https://developers.openai.com/codex/cli', install: { windows: 'npm install -g @openai/codex', other: 'npm install -g @openai/codex' }, signIn: 'codex login', status: ['login', 'status'] },
  claude: { guide: 'https://code.claude.com/docs/en/setup', install: { windows: 'irm https://claude.ai/install.ps1 | iex', other: 'curl -fsSL https://claude.ai/install.sh | bash' }, signIn: 'claude auth login', status: ['auth', 'status'] },
  antigravity: { guide: 'https://www.antigravity.google/docs/cli/install/', install: { windows: 'irm https://antigravity.google/cli/install.ps1 | iex', other: 'curl -fsSL https://antigravity.google/cli/install.sh | bash' }, signIn: 'agy login', status: ['login', '--status'] },
  opencode: { guide: 'https://opencode.ai/docs/', install: { windows: 'npm install -g @opencode/cli', other: 'npm install -g @opencode/cli' }, signIn: 'opencode', hint: 'Connect a provider with /connect in the first chat.' },
  kimi: { guide: 'https://moonshotai.github.io/kimi-code/', install: { windows: 'irm https://code.kimi.com/kimi-code/install.ps1 | iex', other: 'curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash' }, signIn: 'kimi', hint: 'Sign in with /login in the first chat.' },
};
const system = isWindows ? 'windows' : 'other';

function runs(file, args, env, timeout = 15_000) {
  const command = wrapCommand(file, args);
  return new Promise(resolve => execFile(command.file, command.args, { env, windowsHide: true, timeout, maxBuffer: 512_000 }, error => resolve(!error ? 'yes' : typeof error.code === 'number' ? 'no' : 'unknown')));
}

const answer = (file, args, env) => { const command = wrapCommand(file, args); return new Promise(resolve => execFile(command.file, command.args, { env, windowsHide: true, timeout: 15_000 }, (error, stdout) => resolve(error ? '' : stdout.trim()))); };

// The full path is used, so a line also works in a terminal opened before the install.
const typed = (file, line) => {
  const rest = line.split(' ').slice(1).join(' '), quoted = isWindows ? `& '${file.replaceAll("'", "''")}'` : `'${file.replaceAll("'", "'\\''")}'`;
  return `${quoted}${rest ? ` ${rest}` : ''}`;
};

/** What this computer and the others still need before every agent can be used. */
export async function setupInfo({ env, settings, remote, accounts }) {
  const agents = inventory(env).filter(item => item.id !== 'shell');
  const local = agents.map(async item => {
    const guide = GUIDES[item.id], base = { id: item.id, agent: item.id, label: item.label, guide: guide.guide, optional: item.id !== settings.defaultAgent };
    if (!item.available) return { ...base, state: 'missing', command: guide.install[system], note: item.appOnly ? `The ${item.label} app is installed, but its terminal program is missing. Bruny needs the terminal program.` : 'Not installed on this computer.' };
    const file = commandPath(AGENTS.find(agent => agent.id === item.id).command, env), signIn = typed(file, guide.signIn);
    const signedIn = guide.status ? await runs(file, guide.status, env) : 'unknown';
    // Settings > Accounts can start the sign-in of these; the others need their terminal.
    base.account = accountAgents.includes(item.id);
    const expired = signedIn === 'yes' && item.id === 'codex' && (await accounts?.check('codex'))?.state === 'expired';
    return expired ? { ...base, state: 'sign-in', signIn, note: 'Installed, but its saved sign-in has expired. Sign in again.' }
      : signedIn === 'yes' ? { ...base, state: 'ready', note: 'Installed, with a saved sign-in. The first chat may ask a few setup questions; answer them in its terminal.' }
      : signedIn === 'no' ? { ...base, state: 'sign-in', signIn, note: 'Installed, but no account is signed in.' }
      : { ...base, state: 'unknown', signIn, note: `Installed. ${guide.hint || 'Its sign-in could not be checked.'}` };
  });
  const git = commandPath('git', env);
  const version = git ? await answer(git, ['--version'], env) : '', old = oldGit(version);
  const tools = [Promise.resolve({ id: 'git', label: 'Git', guide: 'https://git-scm.com/downloads', optional: !settings.computers?.length, state: old ? 'outdated' : git ? 'ready' : 'missing', note: old ? oldGitNote(version) : git ? 'Installed.' : 'Needed to run chats on another computer and to show changes in Files.', ...(!git && isWindows && { command: 'winget install --id Git.Git -e' }), ...(old && isWindows && { command: 'winget upgrade --id Git.Git -e' }), ...(!git && isMacOS && { command: 'xcode-select --install' }) })];
  const computers = remote.places().map(async place => {
    const there = await remote.status(place), found = agents.filter(item => there.agents.includes(item.id)).map(item => item.label), absent = agents.filter(item => !there.agents.includes(item.id)).map(item => item.label);
    const ready = there.reachable, old = ready && oldGit(there.git), usual = ready && !there.agents.includes(settings.defaultAgent) && AGENTS.find(item => item.id === settings.defaultAgent && item.id !== 'shell');
    return { id: `computer:${place.id}`, label: place.name, optional: !usual && !old && ready, state: ready ? usual ? 'missing' : old ? 'outdated' : 'ready' : 'missing',
      note: !ready ? there.error : [`Installed there: ${found.join(', ')}.`, usual && `Your default agent, ${usual.label}, is missing there.`, old && oldGitNote(there.git, place.name), absent.length && `Not there: ${absent.join(', ')}. Install them in a terminal on that computer.`, !there.continues && place.system !== 'windows' && 'Install tmux there to keep chats running while this computer is off.'].filter(Boolean).join(' ') };
  });
  return { items: await Promise.all([...local, ...tools, ...computers]), checkedAt: new Date().toISOString() };
}
