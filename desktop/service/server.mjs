import { randomUUID } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { readFile, stat, realpath } from 'node:fs/promises';
import { watch } from 'node:fs';
import { WebSocketServer, WebSocket } from 'ws';
import { parse as parseEnv } from 'dotenv';
import os from 'node:os';
import { Sessions, sessionNews, surfaceView } from './sessions.mjs';
import { AlwaysOn, clonedProjects } from './always-on.mjs';
import { Coordinator, openChatArguments } from './coordinator.mjs';
import { checkedAnswers, computerId, kingAction, typingActions } from './king-actions.mjs';
import { KingQuestions, kingQuestion } from './king-questions.mjs';
import { coordinatorAgents } from './coordinator-agents.mjs';
import { coordinatorModels, listCoordinatorModels } from './coordinator-models.mjs';
import { Files, serveFile } from './files.mjs';
import { copyFiles, importFile, dragFiles, moveFile, recyclePath, MAX_FILE_BYTES } from './file-transfers.mjs';
import { AGENTS, childEnvironment, inventory } from './agents.mjs';
import { setupInfo } from './setup.mjs';
import { Attachments, attachmentText, MAX_IMAGE_BYTES } from './attachments.mjs';
import { ContextLibrary } from './context.mjs';
import { groupLabel, taskTitle } from './titles.mjs';
import { defaultWorkerEffort, taskEffort, workerEfforts } from './effort.mjs';
import { Workspace, localDay, metadataPatch } from './workspace.mjs';
import { CardDocuments } from './card-documents.mjs';
import { QuickActions } from './quick-actions.mjs';
import { defaultVoiceStyle, voiceSession } from './voice-profile.mjs';
import { NativeSettings } from './native-settings.mjs';
import { McpInventory } from './mcp.mjs';
import { body, conversationReply, equalSecret, expandHome, json, publicError, readJson, realFile, saveJson, secret, sleep } from './util.mjs';
import { ProjectAdapterRegistry } from './project-adapters/registry.mjs';
import { KnowledgeManager, MarkdownKnowledgeProvider } from './knowledge/providers.mjs';
import { IntegrationManager } from './integrations/manager.mjs';
import { MobileDictation } from './mobile-dictation.mjs';
import { MobileGateway } from './mobile.mjs';
import { MobileKing, requestPhone } from './mobile-king.mjs';
import { ConversationTranscripts } from './mobile-transcript.mjs';
import { ConversationMedia } from './conversation-media.mjs';
import { projectKey, recentProjects } from './recent-projects.mjs';
import { answerPrompt, readPrompt } from './terminal-prompt.mjs';
import { FileInsights, folderMap } from './file-insights.mjs';
import { applyChoice, liveStats, modelOptions, switchingModel } from './chat-models.mjs';
import { rewindToMessage } from './message-edit.mjs';
import { LocalReadAloud } from './local-read-aloud.mjs';
import { Handoffs } from './handoff.mjs';
import { chatCommands } from './chat-commands.mjs';
import { isThemePreference } from './appearance.mjs';
import { RemoteComputer, localPath, placeKey, remoteAddress } from './remote.mjs';
import { commitAll, inspect, pullUpstream } from './project-git.mjs';
import { setUpProject, surveyFolder } from './project-setup.mjs';
import { Accounts, accountEnvironment } from './accounts.mjs';
import { VoiceSetup } from './voice-setup.mjs';
import { AppUpdates } from './app-updates.mjs';

const listen = (server, port = 0) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(`http://127.0.0.1:${server.address().port}`); }); });
// A new version takes over the address of the open windows, which can stay taken for a moment.
const listenAgain = async (server, port) => {
  for (let attempt = 0; port; attempt++) try { return await listen(server, port); } catch (error) { if (error.code !== 'EADDRINUSE' || attempt >= 25) throw error; await sleep(200); }
  return listen(server);
};

export async function createService({ repo, uiDir, stateDir, token = secret(), native = () => {}, restoreSessions = false, mcpOptions, mobileOptions, remoteOptions, accountsRoot, voiceSetupOptions, kingOptions, alwaysOn: hub, port, app }) {
  // Tells a window that another start of the service answers, so that it loads the matching interface.
  const instance = randomUUID();
  repo = await realpath(repo);
  stateDir ||= path.join(repo, '.mrmak');
  const dictation = mobileOptions?.dictation || new MobileDictation(repo);
  const files = new Files(repo);
  const attachments = new Attachments(repo);
  const library = new ContextLibrary(repo);
  const knowledgeSources = await readJson(path.join(stateDir, 'knowledge-sources.json'), []);
  const knowledgeProviders = (Array.isArray(knowledgeSources) ? knowledgeSources : []).filter(item => typeof item?.root === 'string').map(item => new MarkdownKnowledgeProvider(item.root, { id: item.id, label: item.label }));
  const knowledge = new KnowledgeManager(library, knowledgeProviders);
  const projects = new ProjectAdapterRegistry();
  const integrations = await new IntegrationManager(stateDir).init();
  const mcp = new McpInventory(repo, mcpOptions);
  const sessions = await new Sessions(repo, stateDir).init();
  const accounts = sessions.accounts = await new Accounts({ stateDir, root: accountsRoot, env: () => childEnvironment(), sessions: () => sessions.list(), changed: () => { followAccounts(); broadcast('accounts', { accounts: accounts.list() }); } }).init();
  // Histories are read from the folder of the account a chat belongs to.
  const followAccounts = () => { for (const session of sessions.items.values()) session.home = sessions.knownHome(session); };
  followAccounts();
  const transcripts = new ConversationTranscripts();
  const fileInsights = new FileInsights();
  const conversationMedia = new ConversationMedia();
  const readAloud = mobileOptions?.readAloud || new LocalReadAloud(repo);
  const environment = parseEnv(await readFile(path.join(repo, '.env'), 'utf8').catch(() => ''));
  const settingsPath = path.join(stateDir, 'settings.json');
  const savedSettings = await readJson(settingsPath, null);
  let settings = { defaultAgent: 'codex', defaultBypass: false, defaultEffort: defaultWorkerEffort, coordinatorModel: environment.MRMAK_COORDINATOR_MODEL?.trim() || null, terminalFontSize: 13, terminalAppearance: 'original', workspaceTheme: 'dark', coordinatorEffort: 'medium', voiceName: 'cedar', voiceStyle: defaultVoiceStyle, handoffAfter: 40, handoffAt: savedSettings?.handoffAfter === 0 ? 0 : 70, groupTabsByProject: false, autoGroupTabs: true, projectOrder: [], systemEvents: 'compact', ...savedSettings };
  // From .env at every start; a saved copy would hide a later change there.
  settings.coordinatorModel = environment.MRMAK_COORDINATOR_MODEL?.trim() || null;
  // Until now one computer could be set up; it becomes the first of the list.
  if (settings.remote) {
    const { host, user, default: preferred } = settings.remote;
    if (!settings.computers?.length) { const id = randomUUID(); settings.computers = [{ id, name: host, host, user }]; settings.defaultPlace = preferred === false ? 'local' : id; }
    delete settings.remote;
    await saveJson(settingsPath, settings);
  }
  // How other devices name this one where they share a chat. The computer that stays on stands for the phone.
  const devicePath = path.join(stateDir, 'device.json'), knownDevice = await readJson(devicePath, null);
  const device = { id: /^[a-f0-9-]{36}$/.test(knownDevice?.id || '') ? knownDevice.id : randomUUID(), name: hub ? 'your phone' : os.hostname() || 'another computer' };
  if (device.id !== knownDevice?.id) await saveJson(devicePath, { id: device.id });
  const remote = sessions.remote = await new RemoteComputer({ sessions, settings: () => settings, self: hub, device, ...remoteOptions }).init();
  sessions.on('turn-ended', session => remote.afterTurn(session));
  if (settings.groupTabsByProject === true) {
    await sessions.groupByProject(settings.projectOrder);
    settings.groupTabsByProject = false;
    await saveJson(settingsPath, settings);
  }
  // Tabs sit with their project by default. Tabs from before this setting join once.
  sessions.autoGroup = () => settings.autoGroupTabs !== false;
  if (savedSettings && savedSettings.autoGroupTabs === undefined) {
    await sessions.groupLooseTabs();
    await saveJson(settingsPath, settings);
  }
  if (await dictation.initializeProvider?.(settings, savedSettings !== null)) await saveJson(settingsPath, settings);
  dictation.providerChoice = () => settings.transcribeProvider || null;
  const chooseDictation = async provider => {
    if (!['local', 'openai', 'openrouter', 'off'].includes(provider)) throw Object.assign(new Error('Choose a supported speech-to-text provider.'), { status: 400 });
    settings.transcribeProvider = provider; await saveSettings();
    const info = await dictation.status();
    broadcast('settings', { settings }); broadcast('dictation', { dictation: info });
    mobile?.broadcast({ type: 'dictation', dictation: info });
    return info;
  };
  const voiceSetup = new VoiceSetup(repo, {
    ready: async id => id === 'dictation' ? !!(await dictation.status()).providers?.find(item => item.id === 'local')?.available : (await readAloud.status()).available,
    changed: () => void voiceSetup.status().then(voice => broadcast('voice-setup', { voice })),
    // Dictation that worked with nothing until now uses the new local model; a working paid choice stays.
    finished: async id => { if (id !== 'dictation') return; const info = await dictation.status(); if (!info.available && info.provider !== 'off') await chooseDictation('local'); else { broadcast('dictation', { dictation: info }); mobile?.broadcast({ type: 'dictation', dictation: info }); } },
    ...voiceSetupOptions,
  });
  // On a computer that stays on for the phone, the projects are the clones there.
  const projectList = () => hub ? clonedProjects(hub.home, new Map([...remote.seen.values()].flatMap(item => item.chats).filter(chat => chat.project).map(chat => [chat.dir, chat.project]))) : recentProjects({ repo, sessions: sessions.list(), pinned: settings.pinnedProjects || [], homes: { claude: accounts.homes('claude'), codex: accounts.homes('codex') } });
  // This computer's window and its phones share the chats, but each can put one away for itself.
  const seenHere = item => surfaceView(item, 'desktop'), listed = () => sessions.list().map(seenHere), tabs = () => listed().filter(item => item.open);
  let selectedId = tabs().some(item => item.id === settings.selectedId) ? settings.selectedId : tabs()[0]?.id || null;
  let workspaceRoute = settings.workspaceRoute || null;
  let settingsTimer;
  let settingsSave = Promise.resolve();
  const saveSettings = () => { settingsSave = settingsSave.catch(() => {}).then(() => saveJson(settingsPath, settings)); return settingsSave; };
  const scheduleSettings = () => { clearTimeout(settingsTimer); settingsTimer = setTimeout(() => saveSettings().catch(() => {}), 500); };
  // Bruny on another computer that stays on, for the phone (always-on.mjs).
  const alwaysOn = new AlwaysOn({ repo, uiDir, remote, settings: () => settings, save: async () => { await saveSettings(); broadcast('settings', { settings }); }, changed: state => broadcast('always-on', { alwaysOn: state }),
    shared: () => ({ defaultAgent: settings.defaultAgent, defaultBypass: settings.defaultBypass, defaultEffort: settings.defaultEffort, groupColors: settings.groupColors || {} }) });
  const transcriptPath = path.join(stateDir, 'voice-transcripts.json');
  let voiceHistory = await readJson(transcriptPath, []);
  let transcriptSave = Promise.resolve();
  let voiceOwner = null;
  let closing = false;
  const clients = new Set();
  let mobile, mobileKing;
  const notices = [];
  const send = (ws, type, value) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, ...value })); };
  const broadcast = (type, value) => { for (const ws of clients) send(ws, type, value); };
  const nativeSettings = new NativeSettings(native, value => broadcast('native-settings', value));
  // Chats is the main window and shows Workspace itself. `navigate` still names what should be seen.
  const show = (window, extra = {}) => { native({ type: 'window', action: 'show', window: 'chats' }); broadcast('navigate', { window, ...extra }); };
  // Agents installed while Bruny runs appear without a restart.
  let knownAgents = '';
  const refreshAgents = () => { const agents = inventory(), value = JSON.stringify(agents); if (knownAgents && value !== knownAgents) broadcast('agents', { agents }); knownAgents = value; return agents; };
  const focus = id => { sessions.get(id); selectedId = id; settings.selectedId = id; scheduleSettings(); show('chats', { sessionId: id }); return { selectedId: id }; };
  const registry = async () => readJson(path.join(repo, 'workspace', 'workspace.json'), { entities: [] });
  const workspace = new Workspace(repo, () => broadcast('workspace-changed', {}));
  const cards = new CardDocuments(workspace);
  const history = query => listed().filter(item => !query || `${item.name} ${item.agent} ${item.cwd} ${item.preview || ''}`.normalize('NFC').toLowerCase().includes(query.normalize('NFC').toLowerCase())).sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const deselect = id => { if (selectedId === id) { selectedId = tabs()[0]?.id || null; settings.selectedId = selectedId; scheduleSettings(); broadcast('selection', { selectedId }); } };
  sessions.on('closed-elsewhere', deselect);
  // Closing puts a chat away on this device. It ends when no other device has it open.
  const closeChat = async (id, { surface = 'desktop', everywhere = false } = {}) => {
    const session = sessions.get(id);
    const other = surface === 'phone' ? !hub && session.closedOn !== 'desktop' : session.closedOn !== 'phone' && !!session.phone && !!session.process && !!mobile?.paired();
    if (!everywhere && other && session.open && session.closedOn !== surface) sessions.closeOn(id, surface); else await sessions.remove(id, { everywhere });
    if (surface === 'desktop' || !seenHere(session).open) deselect(id);
    return { closed: true, savedInHistory: true };
  };
  // The app asks before it does one of these; `details` tells it what to show.
  const question = (message, details) => Object.assign(new Error(message), { status: 409, details });
  const refuseParallel = async (folder, target, id) => {
    const chats = await remote.parallel(folder, target, id);
    if (chats.length) throw question(!chats[0].host ? `"${chats[0].name}" is running on this computer in the same project. Working on both computers at once can cause conflicts.` : `"${chats[0].name}" is running on ${chats[0].host} in the same project. Working on both computers at once can cause conflicts.`, { kind: 'parallel', chats });
  };
  // Work and a person's own changes meet: ask how to go on. `elsewhere` leaves out
  // starting without the work, which the other computer could not send later.
  const overlap = (result, elsewhere) => question(result.message, { ...result.details, elsewhere: !!elsewhere });
  // Before a chat works here, everything from the other computer is brought here.
  // Only the desktop asks (`ask`); the phone and Bruny start and show the state.
  // `except` is the computer a chat is about to run on: it is exchanged right after.
  const bringHere = async (folder, { ask, combine, stale, except } = {}) => {
    const top = await remote.root(folder), entries = remote.entries(top).filter(item => !except || placeKey(item) !== placeKey(except));
    if (!entries.length) return null;
    const before = new Map(entries.map(item => [item.host, item.lastAt || null]));
    const result = stale === true ? { state: entries[0].state, message: entries[0].message, entry: entries[0] } : await remote.collect(top, { combine: combine === true, except });
    const entry = result?.entry, running = !!entry?.live?.length;
    if (!result || result.state === 'missing') return null;
    if (ask && stale !== true) {
      if (result.details) throw overlap(result);
      if (['offline', 'error', 'blocked', 'conflict'].includes(result.state)) throw question(result.message, { kind: 'stale', host: entry.host, lastAt: before.get(entry.host) || null, running, message: result.message });
    }
    return result.state === 'synced' && !result.message ? null : { state: result.state === 'other-branch' ? 'synced' : result.state, message: result.message || null, at: new Date().toISOString() };
  };
  // Every new chat comes through here: warn about work on the other computer, bring its
  // work here, save open changes for a chat there, then start the terminal.
  // On the computer that stays on: straight in the clone, in the terminals all devices share.
  const openThere = async data => {
    const [place] = remote.places(), cwd = expandHome(data.cwd || repo), info = await inspect(cwd), there = await remote.status(place);
    const known = info && (await projectList()).find(item => projectKey(item.path) === projectKey(info.top));
    if (!known) throw new Error('Choose a project from the list.');
    if (!there.reachable) throw new Error(there.error);
    if (!there.agents.includes(data.agent)) throw new Error(`${AGENTS.find(item => item.id === data.agent)?.label || 'This agent'} is not installed on ${place.name}.`);
    const target = remote.location(place, info), result = await remote.sync(target, { title: data.name || 'new chat', opening: true });
    if (!result.root) throw new Error(result.message || 'This project is not here any more.');
    Object.assign(target, { root: result.root, tmux: result.tmux, project: known.name });
    return sessions.create({ ...data, cwd, group: data.group || (settings.autoGroupTabs !== false ? known.name : undefined), account: undefined, remote: target });
  };
  const openChat = async ({ location, commit, alwaysCommit, allowParallel, combine, stale, setup, ask, remote: _remote, sync: _sync, ...data }) => {
    if (hub && data.agent !== 'shell') return openThere(data);
    const elsewhere = !!location && location !== 'local', cwd = expandHome(data.cwd || repo);
    const place = elsewhere ? remote.place(location) : null;
    if (elsewhere && !place) throw new Error('This computer is not set up any more. Choose another one in Settings.');
    if (elsewhere) {
      if (data.agent === 'shell' || data.resumeId) throw new Error('Only a new agent chat can run on another computer.');
      const there = await remote.status(place), wanted = inventory().find(item => item.id === data.agent);
      if (!there.reachable) throw new Error(there.error);
      if (!wanted || !there.agents.includes(wanted.id)) throw new Error(`${wanted?.label || 'This agent'} is not installed on ${place.name}.`);
    }
    if (data.agent !== 'shell' && allowParallel !== true) await refuseParallel(cwd, place);
    let brought = null;
    if (data.agent !== 'shell') {
      brought = await bringHere(cwd, { ask, combine, stale, except: place });
      // Collecting also shows chats that kept running there while this computer was off.
      if (allowParallel !== true) await refuseParallel(cwd, place);
    }
    let project = data.agent === 'shell' ? null : await inspect(cwd).catch(error => { if (elsewhere) throw error; return null; });
    if (elsewhere) {
      if (!project) {
        if (!setup) throw question('This folder has no Git project yet.', { kind: 'setup', host: place.name, ...await surveyFolder(cwd) });
        project = await setUpProject(cwd, { exclude: Array.isArray(setup.exclude) ? setup.exclude.slice(0, 50) : [] });
        remote.roots.clear();
      }
      if (project.unfinished) throw new Error('A merge or rebase is unfinished in this project. Finish it first.');
      if (!project.branch) throw new Error('Check out a branch in this project first.');
      const key = projectKey(project.top), automatic = settings.autoCommitProjects || [];
      if (alwaysCommit === true && !automatic.some(item => projectKey(item) === key)) { settings.autoCommitProjects = [...automatic, project.top].slice(-100); await saveSettings(); broadcast('settings', { settings }); }
      if (project.dirty.length) {
        if (commit === true || (settings.autoCommitProjects || []).some(item => projectKey(item) === key)) await commitAll(project.top, `Save work before running on ${place.host}`);
        else if (commit !== false) throw question(`${project.dirty.length} ${project.dirty.length === 1 ? 'file is' : 'files are'} not committed yet.`, { kind: 'uncommitted', host: place.name, total: project.dirty.length, files: project.dirty.slice(0, 200), held: project.held.slice(0, 50) });
      }
    }
    let sync = brought || undefined;
    // Files are not changed under an agent that is working in this project.
    if (project?.branch && project.head && settings.autoPull !== false && !(await remote.busyHere(project.top))) {
      const pulled = await pullUpstream(project.top).catch(error => ({ state: 'error', message: error.message }));
      if (pulled.message) sync = { state: !sync || pulled.state !== 'updated' ? pulled.state : sync.state, message: [sync?.message, pulled.message].filter(Boolean).join(' '), at: new Date().toISOString() };
    }
    let target;
    if (elsewhere) {
      target = remote.location(place, project);
      const result = await remote.sync(target, { title: data.name || 'new chat', opening: true, combine: combine === true });
      if (result.details && ask) throw overlap(result, true);
      if (['conflict', 'blocked', 'other-branch'].includes(result.state)) throw new Error(result.message);
      if (!result.root) throw new Error(result.message || `${place.host} has no copy of this project yet.`);
      target.root = result.root; target.tmux = result.tmux;
      sync = sync && sync.state !== 'updated' ? sync : { state: result.state, message: [sync?.message, result.message].filter(Boolean).join(' ') || null, at: new Date().toISOString() };
    }
    // Without a choice a chat uses the account from Settings. Other computers have their own sign-in.
    const usual = settings.defaultAccounts?.[data.agent];
    if (!target) await accounts.ready(data.agent, data.account ?? (accounts.find(data.agent, usual) ? usual : undefined));
    return sessions.create({ ...data, cwd, account: target ? undefined : data.account ?? (accounts.find(data.agent, usual) ? usual : undefined), remote: target, sync });
  };
  // How chats of a project start, when that was fixed in Settings. Everything else uses the
  // defaults; older versions also saved what was used last, which no longer counts.
  const projectChoice = folder => { const saved = settings.projects?.[projectKey(folder)]; return saved?.fixed ? saved : {}; };
  const fixProject = async (folder, choice) => {
    const { [projectKey(folder)]: _before, ...others } = settings.projects || {};
    settings.projects = Object.fromEntries([...Object.entries(others), [projectKey(folder), { path: folder, ...choice, fixed: true }]].slice(-200));
    await saveSettings(); broadcast('settings', { settings });
  };
  const mcpFolder = id => { const chat = id && sessions.items.get(id); return [chat?.cwd || repo, chat?.home ? { [chat.agent]: chat.home } : undefined]; };
  const computersFor = async folder => {
    if (hub) return { computers: [], defaultPlace: 'local', accounts: [], defaultAccounts: {} };
    const [computers, top] = await Promise.all([Promise.all(remote.places().map(place => remote.status(place))), folder ? remote.root(folder) : null]);
    return { computers, defaultPlace: settings.defaultPlace || 'local', accounts: accounts.list(), defaultAccounts: settings.defaultAccounts || {}, ...(folder && { repository: !!top, choice: projectChoice(folder) }) };
  };
  // A new chat from a window or the phone. `quick` is the plus of a project: it fills in
  // everything that is not given from the project or the defaults in Settings.
  const startChat = async ({ quick, fill, ...data }) => {
    // `fill` is the phone, which shows only the agent and the computer.
    const cwd = expandHome(data.cwd || repo), choice = quick || fill ? projectChoice(cwd) : {};
    const wanted = { ...data, cwd, agent: data.agent || choice.agent || settings.defaultAgent, effort: data.effort || choice.effort || settings.defaultEffort, bypass: data.bypass ?? choice.bypass ?? settings.defaultBypass };
    if (!wanted.account && choice.account && (choice.agent || settings.defaultAgent) === wanted.agent && accounts.find(wanted.agent, choice.account)) wanted.account = choice.account;
    // Everything else says where it wants to run; without that it stays here.
    if (!data.location && !quick && !fill) wanted.location = 'local';
    else if (!data.location) {
      const id = choice.place || settings.defaultPlace, place = id && id !== 'local' && wanted.agent !== 'shell' ? remote.place(id) : null;
      const there = place && await remote.status(place);
      const problem = !there ? null : !there.reachable ? there.error : !there.agents.includes(wanted.agent) ? `${AGENTS.find(item => item.id === wanted.agent)?.label} is not installed on ${place.name}.` : null;
      // The project's own computer is asked about; the general preference gives way quietly.
      if (problem && choice.place) throw question(problem, { kind: 'place', host: place.name, message: problem });
      wanted.location = place && !problem && (choice.place || await remote.root(cwd)) ? place.id : 'local';
    }
    return openChat({ ...wanted, ask: true });
  };
  // A chat on this computer that combines two versions of the same files.
  const combineWork = async cwd => {
    const entry = remote.entries(await remote.root(cwd)).find(item => item.details?.prompt);
    if (!entry) throw new Error('There is nothing to combine any more. Start the chat again.');
    return startChat({ agent: 'claude', cwd, name: `Combine work from ${entry.host}`.slice(0, 100), initialPrompt: entry.details.prompt, location: 'local', stale: true, allowParallel: true });
  };
  const resumeChat = async (id, { nativeId, allowParallel, combine, stale, ask } = {}, surface = 'desktop') => {
    const session = sessions.get(id); sessions.openOn(id, surface);
    if (!session.process && session.agent !== 'shell') {
      if (allowParallel !== true) await refuseParallel(session.cwd, session.remote, id);
      const brought = await bringHere(session.cwd, { ask, combine, stale, except: session.remote });
      if (allowParallel !== true) await refuseParallel(session.cwd, session.remote, id);
      if (brought) session.sync = brought;
    }
    return sessions.resume(id, nativeId);
  };
  const handoffs = new Handoffs({ repo, sessions, transcripts, opened: id => focus(id), changed: (id, handoff) => broadcast('handoff', { id, handoff }) });
  const attach = async (id, paths, coordinator = false) => {
    const session = sessions.get(id);
    const verified = await attachments.paths(paths);
    sessions.input(id, attachmentText(session.remote ? await remote.paths(session, verified) : verified, session.agent), { coordinator, submit: false });
    return { attached: verified, submitted: false };
  };
  // Before King ends, drops or removes something the person answers yes or no: in the window, or
  // on the phone the request came from.
  const fromWindow = operationId => !requestPhone(operationId);
  const questions = new KingQuestions({ ...kingOptions, changed: () => { broadcast('king-questions', { questions: questions.list(fromWindow) }); mobileKing?.changed(); } });
  const accountName = (agent, id) => accounts.list().find(item => item.agent === agent && item.id === id)?.name || (() => { throw new Error('This account does not exist.'); })();
  const confirmed = async (name, args, operationId) => {
    const question = kingQuestion(name, args, { chat: id => sessions.get(id).name, account: accountName });
    if (!question) return;
    const answer = questions.ask(question, operationId);
    if (fromWindow(operationId)) native({ type: 'window', action: 'show', window: 'chats' });
    await answer;
  };
  // King takes the same routes as the buttons in the window.
  const kingContext = {
    settings: () => settings, kingAgent: () => coordinator.agent,
    api: async (method, route, data) => {
      const response = await fetch(`${origin}/api${route}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(method !== 'GET' && { body: JSON.stringify(data || {}) }) });
      const value = await response.json();
      if (!response.ok) throw Object.assign(new Error(value.error), { status: response.status, details: value.details });
      return value;
    },
  };
  const coordinator = await new Coordinator({
    repo, stateDir, orientation: () => library.orientation(), settings: () => settings,
    context: () => ({ repo, localDate: localDay(), selectedId, workspaceRoute, chats: tabs(), recentNotices: notices.slice(-5), recentRequests: [...coordinator.operations.values(), ...quick.operations.values()].sort((a, b) => a.at.localeCompare(b.at)).slice(-6).map(({ text, result, status }) => ({ text, result, status })) }),
    execute: async (name, args, operationId, requestText) => {
      const latestRequest = requestText || coordinator.operations.get(operationId)?.text || '';
      if (['reopen_chat', 'send_to_chat', 'attach_files', ...typingActions].includes(name)) {
        const target = sessions.get(args.id);
        if (target.agent === 'shell') throw new Error('Use the local shell directly. Bruny can send tasks only to agent chats.');
        if (target.bypass && settings.defaultBypass !== true) throw new Error('This chat uses bypass permissions. Send the task directly, or enable bypass yourself in Settings before using Bruny to control it.');
      }
      await confirmed(name, args || {}, operationId);
      switch (name) {
        case 'list_chats': return tabs();
        case 'search_history': return history(args.query || '').slice(0, 70);
        case 'list_projects': { const query = String(args.query || '').toLowerCase(); return (await projectList()).filter(item => `${item.name} ${item.path}`.toLowerCase().includes(query)).slice(0, 40); }
        case 'reopen_chat': { const { allowParallel, combine, stale } = checkedAnswers(args.answers), session = await resumeChat(args.id, { allowParallel, combine, stale, ask: true }); focus(session.id); return session; }
        case 'close_chat': return closeChat(args.id, { everywhere: args.everywhere === true });
        case 'pin_chat': return sessions.pin(args.id, args.pinned);
        case 'open_chat': {
          args = openChatArguments(args);
          if (args.bypass === true && settings.defaultBypass !== true) throw new Error('To enable bypass, choose it yourself in New chat or Settings. Bruny cannot raise the selected permission level.');
          // Without a place it starts where the plus of the project would start it.
          const session = await startChat({ ...args.answers, fill: true, agent: args.agent, cwd: args.cwd, name: taskTitle(args.name), effort: taskEffort(latestRequest, args.effort), bypass: args.bypass === false ? false : settings.defaultBypass === true, ...(args.computer && { location: computerId(args.computer, settings.computers) }), ...(args.account && { account: args.account }), ...(args.group && { group: args.group }), ...(args.task && { initialPrompt: args.task }) });
          focus(session.id); return session;
        }
        case 'read_chat': return sessions.read(args.id);
        case 'send_to_chat': return sessions.input(args.id, args.text, { coordinator: true, submit: true });
        case 'attach_files': return attach(args.id, args.paths, true);
        case 'focus_chat': return focus(args.id);
        case 'rename_chat': return sessions.rename(args.id, args.name);
        case 'interrupt_chat': sessions.input(args.id, '\x03'); return { delivered: 'Ctrl+C', sessionId: args.id };
        case 'list_workspace': return workspace.list(args);
        case 'read_workspace': return workspace.read(args.entityId, args.step);
        case 'workspace_activity': return workspace.activity(args.date);
        case 'update_workspace': return workspace.update(args.entityId, args);
        case 'show_workspace': {
          if (args.entityId && !(await registry()).entities.some(item => item.id === args.entityId)) throw new Error('Workspace report does not exist');
          workspaceRoute = args.entityId ? `#/${encodeURIComponent(args.entityId)}${Number.isInteger(args.step) ? '/' + args.step : ''}` : null;
          settings.workspaceRoute = workspaceRoute; scheduleSettings();
          show('workspace', { route: workspaceRoute }); return { shown: true, route: workspaceRoute };
        }
        case 'preview_file': { const preview = await files.preview(args.path); show('workspace', { preview }); return { shown: preview.path }; }
        case 'list_files': return files.list(args.path || repo, 'all', args.query || '');
        case 'search_context': return knowledge.searchText(args.query);
        case 'read_context': return knowledge.read(args.path, args.offset);
        case 'list_skills': return knowledge.skills(args.query || '');
        case 'list_mcp': return mcp.list();
        case 'get_app_settings': return { settings, voice: settings.voiceName, style: settings.voiceStyle, agent: coordinator.label, model: coordinator.model || `${coordinator.label} default`, effort: settings.coordinatorEffort, billing: `${coordinator.label} sign-in for the coordinator; OpenAI API for voice` };
        case 'update_voice': {
          if (typeof args.style === 'string' && args.style.trim()) settings.voiceStyle = args.style.trim().slice(0, 1800);
          if (['cedar', 'marin'].includes(args.voice)) settings.voiceName = args.voice;
          await saveSettings(); broadcast('settings', { settings });
          return { saved: true, voice: settings.voiceName, style: settings.voiceStyle, applies: 'Next voice connection. Reconnect to apply the saved voice and personality.' };
        }
        default: {
          const action = kingAction(name, args, kingContext);
          if (!action) throw new Error('Unknown coordinator tool');
          return action;
        }
      }
    },
  }).init();
  const quick = await new QuickActions({ stateDir, workspace, context: () => ({ chats: tabs(), route: workspaceRoute }), execute: (...args) => coordinator.execute(...args), completed: operation => broadcast('coordinator-result', { operation }) }).init();
  const askMak = async data => {
    if (coordinator.operationPromises.has(data.id) || coordinator.operations.has(data.id)) return coordinator.ask(data);
    const images = await attachments.coordinatorImages(data.images);
    if (images.length) return coordinator.ask({ ...data, images });
    return await quick.ask(data) || coordinator.ask({ ...data, images });
  };
  mobileKing = new MobileKing({ coordinator, quick, ask: askMak, gateway: () => mobile, questions, services: { confirmed, settings: () => settings, startChat, resumeChat, closeChat, onPhone: id => sessions.onPhone(id), uploadedImages: paths => attachments.coordinatorImages(paths) } });
  coordinator.on('state', state => broadcast('coordinator-state', { state }));
  coordinator.on('result', operation => questions.end(operation.id));
  coordinator.on('result', operation => broadcast('coordinator-result', { operation }));
  coordinator.on('error-detail', error => broadcast('service-error', { error }));
  const news = sessionNews();
  sessions.on('session', session => { const seen = seenHere(session); if (news(seen)) broadcast('session', { session: seen }); integrations.publish('session', { event: session.status, session }).catch(() => {}); });
  sessions.on('screen-cleared', ({ id }) => broadcast('screen-cleared', { id }));
  sessions.on('service-error', error => broadcast('service-error', { error: publicError(error) }));
  sessions.on('output', output => {
    for (const ws of clients) {
      if (ws.sessionId !== output.id) continue;
      if (ws.bufferedAmount > 2 * 1024 * 1024) { ws.close(1013, 'Reconnect to restore the terminal screen'); continue; }
      send(ws, 'output', output);
    }
  });
  sessions.on('notice', notice => { notices.push(notice); if (notices.length > 100) notices.shift(); broadcast('notice', { notice }); if (notice.kind === 'turn-completed' || notice.kind === 'exit') integrations.publish('completion', notice).catch(() => {}); });

  const contentServer = http.createServer(async (request, response) => {
    try {
      if (request.headers.host !== new URL(files.origin).host || !['GET', 'HEAD'].includes(request.method)) throw Object.assign(new Error('Not allowed'), { status: 403 });
      await files.content(request, response, new URL(request.url, files.origin));
    } catch (error) { if (!response.headersSent) json(response, error.status || 404, { error: publicError(error) }); }
  });
  files.origin = await listen(contentServer);

  function authorize(request) {
    if (request.headers.host !== new URL(origin).host) throw Object.assign(new Error('Unexpected host'), { status: 403 });
    if (request.headers.origin && request.headers.origin !== origin) throw Object.assign(new Error('Unexpected origin'), { status: 403 });
    if (!equalSecret(request.headers.authorization, `Bearer ${token}`)) throw Object.assign(new Error('Open Bruny from its desktop launcher'), { status: 401 });
  }
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, origin);
      if (request.headers.host !== new URL(origin).host) throw Object.assign(new Error('Unexpected host'), { status: 403 });
      if (url.pathname === '/health') return json(response, 200, { service: 'mrmak', version: '0.6.0' });
      // An <img> cannot send the bearer token. Its unguessable, short-lived grant
      // is issued only through an authorized messages request for this chat.
      const media = /^\/media\/([a-f0-9-]{36})\/([a-zA-Z0-9_-]{43})$/.exec(url.pathname);
      if (media && ['GET', 'HEAD'].includes(request.method)) return await conversationMedia.serve(request, response, media[1], media[2], 'desktop', url.searchParams.get('download') === '1');
      if (url.pathname.startsWith('/api/')) {
        authorize(request);
        const method = request.method;
        const cardImage = /^\/api\/workspace\/cards\/([^/]+)\/(\d+)\/images$/.exec(url.pathname);
        if (method === 'POST' && cardImage) return json(response, 201, await cards.image(decodeURIComponent(cardImage[1]), Number(cardImage[2]), request, url.searchParams.get('name')));
        if (method === 'POST' && url.pathname === '/api/files/import') {
          if (Number(request.headers['content-length']) > MAX_FILE_BYTES) throw Object.assign(new Error('Choose files of 1 GB or less.'), { status: 413 });
          const result = await importFile(request, url.searchParams.get('folder'), url.searchParams.get('name'));
          await integrations.publish('artifact', { kind: 'imported', ...result });
          broadcast('workspace-changed', {});
          return json(response, 201, result);
        }
        if (method === 'POST' && url.pathname === '/api/attachments') {
          const chunks = []; let length = 0;
          for await (const chunk of request) { length += chunk.length; if (length > MAX_IMAGE_BYTES) throw Object.assign(new Error('Choose an image smaller than 25 MB.'), { status: 413 }); chunks.push(chunk); }
          return json(response, 201, await attachments.save(Buffer.concat(chunks), decodeURIComponent(request.headers['x-file-name'] || 'Screenshot')));
        }
        if (method === 'GET' && url.pathname === '/api/dictation') return json(response, 200, await dictation.status());
        if (method === 'POST' && url.pathname === '/api/transcribe') return json(response, 200, await dictation.transcribe(request, 'desktop', () => !closing));
        const data = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) ? await body(request, url.pathname === '/api/files/markdown' ? 12 * 1024 * 1024 : url.pathname.startsWith('/api/workspace/cards') ? 2 * 1024 * 1024 : 256 * 1024) : {};
        if (method === 'POST' && url.pathname === '/api/dictation') return json(response, 200, await chooseDictation(data.provider));
        if (method === 'GET' && url.pathname === '/api/mobile') return json(response, 200, mobile.status());
        if (method === 'GET' && url.pathname === '/api/mobile/check') return json(response, 200, await mobile.transport.probe());
        if (method === 'POST' && url.pathname === '/api/mobile/enable') return json(response, 200, await mobile.enable());
        if (method === 'POST' && url.pathname === '/api/mobile/disable') return json(response, 200, await mobile.disable());
        if (method === 'POST' && url.pathname === '/api/mobile/pair') return json(response, 200, await mobile.newPairing());
        if (method === 'POST' && url.pathname === '/api/mobile/approve') return json(response, 200, await mobile.approve(data.id));
        if (method === 'POST' && url.pathname === '/api/mobile/revoke') return json(response, 200, await mobile.revoke(data.id));
        if (url.pathname.startsWith('/api/always-on') && !hub) {
          const action = url.pathname.slice('/api/always-on'.length);
          if (method === 'GET' && !action) return json(response, 200, await alwaysOn.status(url.searchParams.get('computer')));
          if (method === 'POST' && action === '/install') return json(response, 200, await alwaysOn.install(data.computer));
          if (method === 'POST' && action === '/remove') return json(response, 200, await alwaysOn.remove());
          if (method === 'GET' && action === '/mobile') return json(response, 200, await alwaysOn.mobile());
          if (method === 'POST' && action.startsWith('/mobile/')) return json(response, 200, await alwaysOn.mobile(action.slice('/mobile/'.length), data));
        }
        if (method === 'GET' && url.pathname === '/api/bootstrap') {
          const keys = parseEnv(await readFile(path.join(repo, '.env'), 'utf8').catch(() => ''));
          return json(response, 200, { repo, instance, updates: updates?.state, contentBase: `${files.origin}/view/${files.repoGrant}`, agents: refreshAgents(), accounts: accounts.list(), sessions: listed(), settings, remote: remote.overview(), selectedId, notices, kingQuestions: questions.list(fromWindow), coordinator: coordinator.state, coordinatorAgent: coordinator.agent, voice: { configured: !!(keys.OPENAI_API_KEY || keys.OPENAI_KEY || process.env.OPENAI_API_KEY), owner: voiceOwner }, voiceHistory, operations: [...coordinator.operations.values(), ...quick.operations.values()].sort((a, b) => a.at.localeCompare(b.at)).slice(-30) });
        }
        if (updates && method === 'GET' && url.pathname === '/api/updates') return json(response, 200, updates.state);
        if (updates && method === 'POST' && url.pathname === '/api/updates/check') return json(response, 200, await updates.check());
        if (updates && method === 'POST' && url.pathname === '/api/updates/restart') return json(response, 200, updates.restart());
        if (method === 'GET' && url.pathname === '/api/workspace') return json(response, 200, await registry());
        if (method === 'POST' && url.pathname === '/api/workspace/cards') return json(response, 201, await cards.create(data));
        const cardDocument = /^\/api\/workspace\/cards\/([^/]+)\/(\d+)$/.exec(url.pathname);
        if (cardDocument && method === 'GET') return json(response, 200, await cards.read(decodeURIComponent(cardDocument[1]), Number(cardDocument[2])));
        if (cardDocument && method === 'PUT') return json(response, 200, await cards.save(decodeURIComponent(cardDocument[1]), Number(cardDocument[2]), data));
        const cardMetadata = url.pathname.match(/^\/api\/workspace\/entities\/([^/]+)$/);
        if (method === 'PATCH' && cardMetadata) return json(response, 200, await workspace.update(decodeURIComponent(cardMetadata[1]), metadataPatch(data)));
        if (method === 'GET' && url.pathname === '/api/projects') {
          const matches = await projects.detect(url.searchParams.get('path') || repo);
          return json(response, 200, { matches, adapters: projects.adapters.map(item => ({ id: item.id, label: item.label })) });
        }
        if (method === 'GET' && url.pathname === '/api/projects/capabilities') {
          const matches = await projects.detect(url.searchParams.get('path') || repo);
          const selected = matches.find(item => item.adapterId === (url.searchParams.get('adapter') || matches[0]?.adapterId));
          return json(response, 200, selected ? await projects.capabilities(selected) : { matches: [] });
        }
        if (method === 'GET' && url.pathname === '/api/knowledge/providers') return json(response, 200, knowledge.list());
        if (method === 'GET' && url.pathname === '/api/knowledge/search') return json(response, 200, await knowledge.search(url.searchParams.get('q') || '', url.searchParams.get('provider')));
        if (method === 'GET' && url.pathname === '/api/knowledge/document') return json(response, 200, await knowledge.retrieve(url.searchParams.get('provider') || '', url.searchParams.get('ref') || '', url.searchParams.get('offset')));
        if (method === 'GET' && url.pathname === '/api/integrations') return json(response, 200, { providers: integrations.list(), bindings: integrations.bindings.map(({ providerId, externalId, workspaceId, boundAt }) => ({ providerId, externalId, workspaceId, boundAt })) });
        if (method === 'POST' && url.pathname === '/api/integrations/bind') return json(response, 200, await integrations.bind(data));
        if (method === 'GET' && url.pathname === '/api/native/settings') return json(response, 200, nativeSettings.value);
        if (method === 'GET' && url.pathname === '/api/mcp') return json(response, 200, await mcp.list(...mcpFolder(url.searchParams.get('session'))));
        if (method === 'GET' && url.pathname === '/api/agents') return json(response, 200, refreshAgents());
        if (method === 'GET' && url.pathname === '/api/setup') { refreshAgents(); return json(response, 200, await setupInfo({ env: childEnvironment(), settings, remote, accounts })); }
        if (method === 'GET' && url.pathname === '/api/accounts') return json(response, 200, { accounts: await accounts.overview({ fresh: url.searchParams.has('fresh') }) });
        if (method === 'POST' && url.pathname === '/api/accounts') return json(response, 201, await accounts.add(data));
        if (method === 'PATCH' && url.pathname === '/api/accounts') { await accounts.rename(data.agent, data.id, data.name); return json(response, 200, { renamed: true }); }
        if (method === 'DELETE' && url.pathname === '/api/accounts') {
          await accounts.remove(data.agent, data.id);
          if (settings.defaultAccounts?.[data.agent] === data.id) delete settings.defaultAccounts[data.agent];
          for (const item of Object.values(settings.projects || {})) if (item.account === data.id) delete item.account;
          await saveSettings(); broadcast('settings', { settings });
          return json(response, 200, { removed: true });
        }
        if (method === 'POST' && url.pathname === '/api/accounts/default') {
          if (!accounts.find(data.agent, data.id)) throw new Error('This account no longer exists.');
          settings.defaultAccounts = { ...settings.defaultAccounts, [data.agent]: data.id };
          await saveSettings(); broadcast('settings', { settings }); return json(response, 200, settings.defaultAccounts);
        }
        if (method === 'POST' && url.pathname === '/api/accounts/sign-in') return json(response, 200, await accounts.signIn(data.agent, data.id));
        if (method === 'POST' && url.pathname === '/api/accounts/sign-in/window') return json(response, 200, await accounts.openAgain(data.agent, data.id));
        if (method === 'DELETE' && url.pathname === '/api/accounts/sign-in') { await accounts.cancel(data.agent, data.id); return json(response, 200, { cancelled: true }); }
        if (method === 'POST' && url.pathname === '/api/accounts/code') { accounts.code(data.agent, data.id, data.code); return json(response, 200, { sent: true }); }
        if (method === 'GET' && url.pathname === '/api/voice-setup') return json(response, 200, await voiceSetup.status());
        if (method === 'POST' && url.pathname === '/api/voice-setup') { voiceSetup.start(data.id); return json(response, 200, await voiceSetup.status()); }
        if (method === 'DELETE' && url.pathname === '/api/voice-setup') { await voiceSetup.cancel(data.id); return json(response, 200, await voiceSetup.status()); }
        if (method === 'POST' && url.pathname === '/api/mcp/check') return json(response, 200, await mcp.check(data.id, ...mcpFolder(data.session)));
        if (method === 'POST' && url.pathname === '/api/native/settings') return json(response, 200, await nativeSettings.set(data.winKey));
        if (method === 'GET' && url.pathname === '/api/recent-projects') return json(response, 200, await projectList());
        if (method === 'POST' && url.pathname === '/api/recent-projects/pin') {
          const project = (await projectList()).find(item => typeof data.path === 'string' && projectKey(item.path) === projectKey(data.path));
          if (!project || typeof data.pinned !== 'boolean') throw new Error('Choose a project from the list.');
          const others = (settings.pinnedProjects || []).filter(item => projectKey(item) !== projectKey(project.path));
          settings.pinnedProjects = data.pinned ? [...others, project.path].slice(-30) : others;
          await saveSettings(); broadcast('settings', { settings });
          return json(response, 200, await projectList());
        }
        if (method === 'GET' && url.pathname === '/api/read-aloud') return json(response, 200, await readAloud.status());
        if (method === 'POST' && url.pathname === '/api/preview/show') {
          // A link in a chat may be relative to that chat's working folder.
          const chat = typeof data.sessionId === 'string' ? sessions.get(data.sessionId) : null, base = chat?.cwd || repo;
          if (chat) data.path = localPath(chat, data.path);
          if (typeof data.path !== 'string' || !data.path.trim() || /[\x00-\x1f]/.test(data.path)) throw new Error('Choose a local file or folder.');
          const target = await realpath(path.resolve(base, data.path));
          if ((await stat(target)).isDirectory()) { native({ type: 'reveal', path: target }); return json(response, 200, { shown: 'folder', path: target }); }
          const preview = await files.preview(target); show('workspace', { preview });
          return json(response, 200, { shown: 'preview', path: preview.path });
        }
        if (method === 'GET' && url.pathname === '/api/history') return json(response, 200, history(url.searchParams.get('q') || ''));
        if (method === 'POST' && url.pathname === '/api/history/import') return json(response, 201, await sessions.importConversation(data));
        if (method === 'GET' && url.pathname === '/api/files') return json(response, 200, await files.list(url.searchParams.get('path') || repo, url.searchParams.get('mode') || 'main', url.searchParams.get('q') || ''));
        if (method === 'POST' && url.pathname === '/api/files/pick') {
          if (typeof data.requestId !== 'string' || !/^[a-f\d-]{36}$/i.test(data.requestId)) throw new Error('Invalid file picker request.');
          native({ type: 'pick-files', window: 'chats', requestId: data.requestId });
          return json(response, 200, { requested: true });
        }
        if (method === 'POST' && url.pathname === '/api/files/drag') {
          const paths = await dragFiles(data.paths);
          native({ type: 'drag-files', window: 'workspace', paths });
          return json(response, 200, { requested: true });
        }
        if (method === 'POST' && url.pathname === '/api/files/copy') {
          const result = await copyFiles(data.paths, data.folder);
          for (const item of result.copied) await integrations.publish('artifact', { kind: 'imported', ...item });
          if (result.copied.length) broadcast('workspace-changed', {});
          return json(response, 200, result);
        }
        // The app shell reports a finished drag or a move to the trash to the second window only.
        if (method === 'POST' && url.pathname === '/api/native/result') {
          if (!['mrmak-native-drag-result', 'mrmak-recycle-result'].includes(data.name)) throw new Error('Unknown result');
          broadcast('native-result', { name: data.name, detail: data.detail && typeof data.detail === 'object' ? data.detail : {} });
          return json(response, 200, { passed: true });
        }
        if (method === 'POST' && url.pathname === '/api/files/move') {
          const result = await moveFile(data.path, data.folder);
          broadcast('workspace-changed', {});
          return json(response, 200, result);
        }
        if (method === 'POST' && url.pathname === '/api/files/recycle') {
          const file = await recyclePath(data.path, repo);
          native({ type: 'recycle-file', path: file });
          return json(response, 200, { requested: true, path: file });
        }
        // Read-only views for the Files tab: Git state, one file's diff, a folder's size map
        // and what the chosen chat's agent read and wrote.
        if (method === 'GET' && url.pathname === '/api/files/git') return json(response, 200, await fileInsights.status(url.searchParams.get('path') || repo));
        if (method === 'GET' && url.pathname === '/api/files/diff') return json(response, 200, await fileInsights.diff(url.searchParams.get('path') || ''));
        if (method === 'GET' && url.pathname === '/api/files/map') return json(response, 200, await folderMap(url.searchParams.get('path') || repo));
        if (method === 'GET' && url.pathname === '/api/files/activity') { const id = url.searchParams.get('id'); const session = id && sessions.items.get(id); return json(response, 200, { id: session?.id || null, cwd: session?.cwd || null, files: session ? (await transcripts.read(session)).files || [] : [] }); }
        if (method === 'GET' && url.pathname === '/api/preview') return json(response, 200, await files.preview(url.searchParams.get('path') || ''));
        if (method === 'POST' && url.pathname === '/api/files/markdown') {
          const preview = await files.saveMarkdown(data); await integrations.publish('artifact', { kind: 'updated', path: preview.path, name: preview.name }); broadcast('workspace-changed', {});
          return json(response, 200, preview);
        }
        if (method === 'POST' && url.pathname === '/api/settings') {
          if (inventory().some(item => item.id === data.defaultAgent)) settings.defaultAgent = data.defaultAgent;
          if (typeof data.defaultBypass === 'boolean') settings.defaultBypass = data.defaultBypass;
          if (workerEfforts.includes(data.defaultEffort)) settings.defaultEffort = data.defaultEffort;
          if (Number.isInteger(data.terminalFontSize) && data.terminalFontSize >= 10 && data.terminalFontSize <= 24) settings.terminalFontSize = data.terminalFontSize;
          if (['focus', 'original'].includes(data.terminalAppearance)) settings.terminalAppearance = data.terminalAppearance;
          if (typeof data.autoPull === 'boolean') settings.autoPull = data.autoPull;
          if (typeof data.autoUpdate === 'boolean') settings.autoUpdate = data.autoUpdate;
          if (Array.isArray(data.autoCommitProjects)) settings.autoCommitProjects = data.autoCommitProjects.filter(item => typeof item === 'string' && path.isAbsolute(item)).slice(0, 100);
          if (data.defaultPlace === 'local' || remote.place(data.defaultPlace)) settings.defaultPlace = data.defaultPlace;
          if (typeof data.terminalOptionMeta === 'boolean') settings.terminalOptionMeta = data.terminalOptionMeta;
          if (Number.isInteger(data.handoffAfter) && (data.handoffAfter === 0 || (data.handoffAfter >= 10 && data.handoffAfter <= 500))) settings.handoffAfter = data.handoffAfter;
          if (Number.isInteger(data.handoffAt) && (data.handoffAt === 0 || (data.handoffAt >= 30 && data.handoffAt <= 95))) settings.handoffAt = data.handoffAt;
          if (['full', 'compact', 'hidden'].includes(data.systemEvents)) settings.systemEvents = data.systemEvents;
          if (isThemePreference(data.workspaceTheme)) settings.workspaceTheme = data.workspaceTheme;
          if (isThemePreference(data.chatTheme)) settings.chatTheme = data.chatTheme;
          if (['medium', 'high'].includes(data.coordinatorEffort)) settings.coordinatorEffort = data.coordinatorEffort;
          if (coordinatorAgents.includes(data.coordinatorAgent)) settings.coordinatorAgent = data.coordinatorAgent;
          // The complete choice per agent; an agent without one uses its own default.
          if (data.coordinatorModels && typeof data.coordinatorModels === 'object') settings.coordinatorModels = coordinatorModels(data.coordinatorModels);
          if (['cedar', 'marin'].includes(data.voiceName)) settings.voiceName = data.voiceName;
          if (data.groupColors && typeof data.groupColors === 'object' && !Array.isArray(data.groupColors)) settings.groupColors = Object.fromEntries(Object.entries(data.groupColors).filter(([name, value]) => name.length <= 60 && typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)).slice(0, 200).map(([name, value]) => [name, value.toLowerCase()]));
          if (Array.isArray(data.collapsedGroups)) settings.collapsedGroups = [...new Set(data.collapsedGroups.filter(item => typeof item === 'string' && item.length <= 60))].slice(0, 200);
          await saveSettings(); broadcast('settings', { settings });
          if (['defaultAgent', 'defaultBypass', 'defaultEffort', 'groupColors'].some(name => data[name] !== undefined)) void alwaysOn.share().catch(() => {});
          return json(response, 200, settings);
        }
        if (method === 'POST' && url.pathname === '/api/sessions') { const session = await startChat(data); await integrations.publish('session', { event: 'started', session }); focus(session.id); return json(response, 201, session); }
        // Every computer at once: where can a chat for this folder start right now?
        if (method === 'GET' && url.pathname === '/api/computers') {
          const folder = url.searchParams.get('path');
          return json(response, 200, await computersFor(folder && expandHome(folder)));
        }
        // Fixes how a project's chats start, or goes back to the defaults.
        if (method === 'POST' && url.pathname === '/api/projects/defaults') {
          if (typeof data.path !== 'string' || !path.isAbsolute(data.path)) throw new Error('Choose a project folder.');
          if (data.values === null) { const { [projectKey(data.path)]: _removed, ...others } = settings.projects || {}; settings.projects = others; await saveSettings(); broadcast('settings', { settings }); return json(response, 200, projectChoice(data.path)); }
          const { agent, effort, bypass, place, account } = data.values || {};
          if (!AGENTS.some(item => item.id === agent && item.id !== 'shell') || !workerEfforts.includes(effort) || typeof bypass !== 'boolean' || place !== 'local' && !remote.place(place)) throw new Error('Choose an agent, effort and computer from the lists.');
          if (account !== undefined && !accounts.find(agent, account)) throw new Error('Choose an account of this agent.');
          await fixProject(data.path, { agent, effort, bypass, place, ...(account && { account }) });
          return json(response, 200, projectChoice(data.path));
        }
        // Adds a computer, or changes the one named by `id`, after a successful test.
        if (method === 'POST' && url.pathname === '/api/computers') {
          const place = remoteAddress(data), saved = settings.computers || [], existing = saved.find(item => item.id === data.id);
          if (saved.some(item => item !== existing && placeKey(item) === placeKey(place))) throw new Error(`${place.host} is already in the list.`);
          if (!existing && saved.length >= 20) throw new Error('Remove a computer before adding another (20 at most).');
          const result = await remote.test(place), id = existing?.id || randomUUID();
          const name = String(data.name || '').replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 40) || place.host, item = { id, name, ...place, system: result.system };
          settings.computers = existing ? saved.map(other => other.id === id ? item : other) : [...saved, item];
          // The first computer is where new chats start, as long as it is reachable.
          if (!settings.defaultPlace) settings.defaultPlace = id;
          remote.reach.set(placeKey(place), true);
          await saveSettings(); broadcast('settings', { settings }); broadcast('remote', { remote: remote.overview() });
          remote.followAll();
          return json(response, 200, { ...result, ...item });
        }
        if (method === 'DELETE' && url.pathname === '/api/computers') {
          settings.computers = (settings.computers || []).filter(item => item.id !== data.id);
          if (settings.defaultPlace === data.id) settings.defaultPlace = 'local';
          for (const item of Object.values(settings.projects || {})) if (item.place === data.id) delete item.place;
          if (settings.alwaysOn?.computer === data.id) delete settings.alwaysOn;
          await saveSettings(); remote.followAll(); broadcast('settings', { settings }); broadcast('remote', { remote: remote.overview() });
          return json(response, 200, { removed: true });
        }
        // Bring everything here now, or one project with the answer to its question.
        if (method === 'POST' && url.pathname === '/api/remote/collect') {
          if (typeof data.path === 'string') { const result = await remote.collect(await remote.root(data.path), { combine: data.combine === true }); if (!result) throw new Error('This project was never used on another computer.'); }
          else await remote.collectAll(remote.place(data.computer));
          return json(response, 200, remote.overview());
        }
        // The notice about files that were put next to other versions has been read.
        if (method === 'POST' && url.pathname === '/api/remote/seen') return json(response, 200, remote.dismissBeside(String(data.path || ''), remote.place(data.computer), data.at));
        if (method === 'POST' && url.pathname === '/api/groups/by-project') {
          const result = await sessions.toggleProjectGroups();
          settings.autoGroupTabs = sessions.active().length ? sessions.projectGrouped() : settings.autoGroupTabs === false;
          await saveSettings(); broadcast('settings', { settings });
          return json(response, 200, result);
        }
        if (method === 'POST' && url.pathname === '/api/groups/move') return json(response, 200, await sessions.moveGroup(data.group, data.pinned, data.targetId, data.position));
        if (method === 'POST' && url.pathname === '/api/groups/rename') {
          // A renamed group keeps its color and collapsed state; merging into an
          // existing group keeps that group's.
          const from = groupLabel(data.from), to = groupLabel(data.to);
          const merging = sessions.list().some(item => item.group === to);
          const result = await sessions.renameGroup(from, to);
          if (from !== to) {
            const { [from]: color, ...colors } = settings.groupColors || {};
            settings.groupColors = color && !merging ? { ...colors, [to]: color } : colors;
            const collapsed = settings.collapsedGroups || [];
            settings.collapsedGroups = [...new Set(collapsed.filter(item => item !== from).concat(collapsed.includes(from) && !merging ? [to] : []))];
            await saveSettings(); broadcast('settings', { settings });
          }
          return json(response, 200, result);
        }
        if (method === 'POST' && url.pathname === '/api/groups/delete') {
          // The group's color and collapsed state go with it; the chats stay.
          const name = groupLabel(data.name);
          const result = await sessions.deleteGroup(name);
          const colors = { ...(settings.groupColors || {}) }; delete colors[name];
          settings.groupColors = colors;
          settings.collapsedGroups = (settings.collapsedGroups || []).filter(item => item !== name);
          await saveSettings(); broadcast('settings', { settings });
          return json(response, 200, result);
        }
        const sessionRoute = /^\/api\/sessions\/([\w-]+)(?:\/(\w+))?$/.exec(url.pathname);
        if (sessionRoute) {
          const [, id, action] = sessionRoute;
          if (method === 'GET' && action === 'screen') return json(response, 200, await sessions.read(id));
          if (method === 'GET' && action === 'messages') {
            const session = sessions.get(id);
            const value = await conversationMedia.present(await transcripts.read(session), session, 'desktop', grant => `/media/${session.id}/${grant}`);
            // Bruny answers Claude Code's cache warning itself while it applies a footer model change.
            const reply = { ...value, prompt: session.process && !switchingModel(id) ? await readPrompt(sessions, id) : null };
            return json(response, 200, conversationReply(reply, url.searchParams.get('known')));
          }
          if (method === 'GET' && action === 'commands') { const session = sessions.get(id); return json(response, 200, await chatCommands(session.agent, session.cwd, { ...mcpOptions, env: accountEnvironment(session.agent, session.home, mcpOptions?.env) })); }
          if (method === 'GET' && action === 'stats') {
            const session = sessions.get(id);
            const { supported, userMessages = 0, truncated = false, model = null, effort = null, modelName = null } = await liveStats(session, await transcripts.read(session), stateDir);
            return json(response, 200, { supported, userMessages, truncated, model, ...(modelName && { modelName }), effort, handoff: handoffs.state(id) });
          }
          if (method === 'GET' && action === 'models') return json(response, 200, await modelOptions(sessions.get(id)));
          if (method === 'POST' && action === 'model') return json(response, 200, await applyChoice(sessions, stateDir, id, { model: data.model ?? undefined, effort: data.effort ?? undefined }));
          if (method === 'POST' && action === 'handoff') return json(response, 200, handoffs.start(id));
          if (method === 'POST' && action === 'prompt') return json(response, 200, await answerPrompt(sessions, id, data.id, data.choice));
          if (method === 'POST' && action === 'rewind') return json(response, 200, await rewindToMessage(sessions, transcripts, id, String(data.messageId || '')));
          if (method === 'POST' && action === 'speak') {
            const controller = new AbortController(), abort = () => controller.abort();
            sessions.get(id); response.once('close', abort);
            try {
              const audio = await readAloud.synthesize('desktop', data, controller.signal);
              response.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': audio.length, 'Cache-Control': 'no-store' }); response.end(audio); return;
            } finally { response.off('close', abort); }
          }
          if (method === 'POST' && action === 'send') {
            // One prompt: the text and any attached paths are pasted together, then submitted.
            const session = sessions.get(id), text = typeof data.text === 'string' ? data.text : '';
            const verified = Array.isArray(data.paths) && data.paths.length ? await attachments.paths(data.paths) : [];
            const paths = verified.length && session.remote ? await remote.paths(session, verified) : verified;
            if (!text.trim() && !paths.length) throw new Error('Write a message or attach a file.');
            return json(response, 200, sessions.input(id, `${text}${paths.length ? `${text ? '\n' : ''}${attachmentText(paths, session.agent)}` : ''}`, { coordinator: true, submit: true }));
          }
          if (method === 'POST' && action === 'focus') return json(response, 200, focus(id));
          if (method === 'POST' && action === 'stop') return json(response, 200, sessions.stop(id));
          if (method === 'POST' && action === 'resume') { const session = await resumeChat(id, { nativeId: data.nativeId, allowParallel: data.allowParallel, combine: data.combine, stale: data.stale, ask: true }); focus(id); return json(response, 200, session); }
          if (method === 'POST' && action === 'sync') return json(response, 200, await remote.syncSession(sessions.get(id), { combine: data.combine === true }) || {});
          if (method === 'POST' && action === 'attach') return json(response, 200, await attach(id, data.paths));
          if (method === 'POST' && action === 'clear') return json(response, 200, await sessions.clearScreen(id));
          if (method === 'POST' && action === 'reorder') return json(response, 200, await sessions.reorder(id, data.targetId, data.position));
          if (method === 'POST' && action === 'input') return json(response, 200, sessions.input(id, data.text, { coordinator: data.paste !== false, submit: data.submit !== false }));
          if (method === 'PATCH' && !action) return json(response, 200, typeof data.pinned === 'boolean' ? sessions.pin(id, data.pinned) : typeof data.unread === 'boolean' ? sessions.mark(id, data.unread) : 'handoffSnooze' in data ? sessions.snoozeHandoff(id, data.handoffSnooze) : 'tabColor' in data ? sessions.color(id, data.tabColor) : 'group' in data ? await sessions.assign(id, data.group) : sessions.rename(id, data.name));
          if (method === 'DELETE' && !action) return json(response, 200, await closeChat(id, { everywhere: url.searchParams.has('everywhere') }));
        }
        if (method === 'POST' && url.pathname === '/api/window') {
          if (!['chats', 'workspace'].includes(data.window) || !['show', 'hide', 'minimize', 'pin', 'quit'].includes(data.action)) throw new Error('Unknown window action');
          native({ type: 'window', action: data.action, window: data.window, value: !!data.value }); return json(response, 200, { requested: true });
        }
        if (method === 'POST' && url.pathname === '/api/reveal') {
          const file = await realpath(path.resolve(data.path));
          native({ type: 'reveal', path: file }); return json(response, 200, { requested: true });
        }
        if (method === 'POST' && url.pathname === '/api/coordinator/answer') return json(response, 200, questions.answer(data.id, data.yes, fromWindow));
        if (method === 'POST' && url.pathname === '/api/coordinator') return json(response, 200, await askMak(data));
        if (method === 'GET' && url.pathname === '/api/coordinator/models') return json(response, 200, { models: await listCoordinatorModels(url.searchParams.get('agent') || coordinator.agent, { repo, fresh: url.searchParams.get('fresh') === '1' }) });
        if (method === 'POST' && url.pathname === '/api/coordinator/prepare') { await coordinator.start(); return json(response, 200, { ready: true, agent: coordinator.agent, model: coordinator.model }); }
        if (method === 'POST' && url.pathname === '/api/live/transcript') {
          if (typeof data.id !== 'string' || data.id.length > 200 || !Array.isArray(data.captions)) throw new Error('A voice session and captions are required.');
          const captions = data.captions.slice(-50).filter(item => ['user', 'assistant'].includes(item.role) && typeof item.text === 'string').map(item => ({ role: item.role, text: item.text.slice(0, 1000), start: Number(item.start) || 0, end: Number(item.end) || 0 }));
          const transcript = { id: data.id, at: new Date().toISOString(), captions };
          voiceHistory = [...voiceHistory.filter(item => item.id !== data.id), transcript].slice(-12);
          const snapshot = voiceHistory;
          transcriptSave = transcriptSave.catch(() => {}).then(() => saveJson(transcriptPath, snapshot)); await transcriptSave;
          return json(response, 200, { saved: true });
        }
        if (method === 'POST' && url.pathname === '/api/live/release') {
          if (voiceOwner?.clientId === data.clientId) { voiceOwner = null; broadcast('voice-owner', { owner: null }); }
          return json(response, 200, { released: true });
        }
        if (method === 'POST' && url.pathname === '/api/live/session') {
          if (voiceOwner && voiceOwner.clientId !== data.clientId) throw new Error(`Voice is already active in the ${voiceOwner.surface} window`);
          if (typeof data.sdp !== 'string' || !data.sdp.trim() || typeof data.clientId !== 'string') throw new Error('A microphone connection is required');
          const keys = parseEnv(await readFile(path.join(repo, '.env'), 'utf8').catch(() => ''));
          const key = keys.OPENAI_API_KEY || keys.OPENAI_KEY || process.env.OPENAI_API_KEY;
          if (!key) throw new Error('Add OPENAI_API_KEY to the repository .env, then press the nose again.');
          voiceOwner = { clientId: data.clientId, surface: data.surface === 'chats' ? 'chats' : 'workspace' };
          broadcast('voice-owner', { owner: voiceOwner });
          try {
            const result = await fetch('https://api.openai.com/v1/live/sessions', {
              method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(30000),
                body: JSON.stringify({ session: voiceSession(settings), transport: { type: 'webrtc', sdp: data.sdp } }),
            });
            const value = await result.json().catch(() => ({}));
            if (!result.ok) throw new Error(`OpenAI Live (${result.status}): ${value.error?.message || 'Session could not be started'}`);
            return json(response, 201, value);
          } catch (error) { voiceOwner = null; broadcast('voice-owner', { owner: null }); throw error; }
        }
        throw Object.assign(new Error('Endpoint not found'), { status: 404 });
      }
      if (!['GET', 'HEAD'].includes(request.method)) throw Object.assign(new Error('Not allowed'), { status: 405 });
      const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
      const { file, info } = await realFile(uiDir, relative);
      if (!info.isFile()) throw new Error('File not found');
      await serveFile(request, response, file, info, {
        'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
        'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob: ${files.origin}; media-src 'self' blob: ${files.origin}; connect-src 'self' ws://127.0.0.1:* ${files.origin}; frame-src http://127.0.0.1:*; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`,
      });
    } catch (error) { if (!response.headersSent) json(response, error.status || 400, { error: publicError(error), ...(error.details && { details: error.details }) }); }
  });
  const updates = app && !hub ? new AppUpdates({ repo, app, settings: () => settings, busy: () => remote.busyHere(repo), restart: id => native({ type: 'restart', id }), changed: state => broadcast('updates', { updates: state }) }) : null;
  const origin = await listenAgain(server, port);
  files.uiOrigin = origin;
  mobile = await new MobileGateway({ ...mobileOptions, king: mobileKing, transcripts, readAloud, dictation, chooseDictation, projectList, here: hub?.host, agentList: async () => { if (!hub) return inventory(); const { agents } = await remote.status(remote.places()[0]); return inventory().map(item => ({ ...item, available: agents.includes(item.id) })); }, repo, uiDir, stateDir, sessions, attachments, closeChat, startChat, computersFor, accounts, combineWork, resumeChat: (id, given) => resumeChat(id, { ...given, ask: true }, 'phone'), attachmentPaths: async (session, paths) => session.remote ? remote.paths(session, paths) : paths, settings: () => settings, changed: state => broadcast('mobile-state', { mobile: state }) }).init();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url, origin);
    if (request.headers.host !== new URL(origin).host || request.headers.origin !== origin || url.pathname !== '/events') { socket.destroy(); return; }
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws));
  });
  wss.on('connection', ws => {
    news.forget();
    ws.authenticated = false; ws.sessionId = null;
    const authTimer = setTimeout(() => ws.close(1008, 'Authentication required'), 5000);
    ws.on('message', async raw => {
      try {
        const message = JSON.parse(raw.toString());
        if (!ws.authenticated) {
          if (message.type !== 'auth' || !equalSecret(message.token, token)) return ws.close(1008, 'Authentication failed');
          ws.authenticated = true; ws.clientId = message.clientId; ws.surface = message.surface; clients.add(ws); clearTimeout(authTimer);
          send(ws, 'connected', { instance, sessions: listed(), selectedId, coordinator: coordinator.state }); return;
        }
        if (message.type === 'subscribe') {
          ws.sessionId = message.id;
          const snapshot = await sessions.snapshot(message.id);
          if (ws.sessionId === message.id) send(ws, 'snapshot', snapshot);
        } else if (message.type === 'input') sessions.input(message.id, message.data);
        else if (message.type === 'resize') sessions.resize(message.id, message.cols, message.rows);
        else if (message.type === 'selected') { sessions.get(message.id); selectedId = message.id; settings.selectedId = selectedId; scheduleSettings(); }
        else if (message.type === 'seen' && ws.surface === 'chats' && ws.sessionId === message.id && selectedId === message.id) sessions.seen(message.id, message.completionVersion);
        else if (message.type === 'workspace-route') { workspaceRoute = String(message.route || '').slice(0, 500); settings.workspaceRoute = workspaceRoute; scheduleSettings(); }
        else if (message.type === 'ping') send(ws, 'pong', {});
      } catch (error) { send(ws, 'service-error', { error: publicError(error) }); }
    });
    ws.on('close', () => { clearTimeout(authTimer); clients.delete(ws); if (voiceOwner?.clientId === ws.clientId) { voiceOwner = null; broadcast('voice-owner', { owner: null }); } });
    ws.on('error', () => {});
  });
  let watcher;
  try { watcher = watch(path.join(repo, 'workspace', 'workspace.json'), () => broadcast('workspace-changed', {})); watcher.on('error', () => {}); } catch { /* Registry may be created after first setup. */ }
  for (const place of hub ? remote.places() : []) remote.reach.set(placeKey(place), true);
  const reportFault = error => broadcast('service-error', { error: `Something in Bruny failed. Your chats keep running. ${publicError(error)}` });
  remote.changed = value => broadcast('remote', { remote: value });
  if (restoreSessions) remote.watch();
  updates?.watch();
  const restoreTimer = restoreSessions ? setTimeout(() => sessions.restore().catch(error => sessions.emit('service-error', error)), 100) : null;
  return {
    origin, contentOrigin: files.origin, token, sessions, remote, coordinator, quick, workspace, cards, files, projects, knowledge, integrations, mobile, accounts, voiceSetup, alwaysOn,
    urls: { workspace: `${origin}/?desktop=1&surface=workspace&token=${token}`, chats: `${origin}/?desktop=1&surface=chats&token=${token}` },
      nativeMessage: event => nativeSettings.receive(event), reportFault,
      async close() {
        if (closing) return; closing = true; updates?.close(); mcp.close(); nativeSettings.close(); await files.writes.catch(() => {});
      watcher?.close(); clearTimeout(restoreTimer); questions.close(); coordinator.close(); clearTimeout(settingsTimer); await saveSettings(); await transcriptSave; await quick.saves; await workspace.writes;
      await voiceSetup.close(); await accounts.close(); dictation.close(); await mobile.close();
      for (const ws of wss.clients) ws.terminate();
      wss.close(); await sessions.close(); await remote.close();
      server.closeAllConnections(); contentServer.closeAllConnections();
      await Promise.all([new Promise(resolve => server.close(resolve)), new Promise(resolve => contentServer.close(resolve)), files.close()]);
    },
  };
}
