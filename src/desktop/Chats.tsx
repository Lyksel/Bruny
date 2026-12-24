import ContextUsage from './ContextUsage'
import { lazy, memo, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, desktopState, openSettings, reportError, selectChat, sendEvent, showView as showSurface, useDesktop, windowAction } from './client'
import type { AgentId, ChatSession, Effort, OpenAnswers, OpenQuestion, SettingsPage } from './types'
import OpenQuestionDialog from './OpenQuestionDialog'
import OpenElsewhere from './OpenElsewhere'
import { UpdateNotice } from './AppUpdates'
import { RemoteNews, SyncNotice, SyncStatus } from './RemoteChat'
import { readComputers, useComputers } from './useComputers'
import { placeName, places, usualPlace } from '../lib/places'
import ProjectSelect from './ProjectSelect'
import PlaceQuestion from '../components/PlaceQuestion'
import { useMobileAccess } from './useMobileAccess'
import VoiceDock from './VoiceDock'
import { defaultEffort, effortAgents, efforts } from './effort'
import { Icon, Nose } from './Icons'
import SessionLogo from './SessionLogo'
import { chatActivityLabel } from './chatActivity'
import ChatTabs from './ChatTabs'
import { groupCounts, groupNames, orderedChats, projectKey, projectName } from './chatOrder'
import HandoffOffer from './HandoffOffer'
import DictationComposer from './DictationComposer'
import ProjectPicker from './ProjectPicker'
import AgentSelect from './AgentSelect'
import AccountChoice from '../components/AccountChoice'
import { useAccounts } from './useAccounts'
import { accountsOf, usualAccount } from '../lib/accounts'
import { useChatStats } from './chatModel'
import ModelMenu from './ModelMenu'
import { chatView, hasConversationView, saveChatView, type ChatView } from './chatView'
import { isMac, isWindows, modKey, modLabel, shortcutLabel } from './platform'

import ConversationView from './Conversation'
import TerminalView from './TerminalPane'

const WorkspaceView = lazy(() => import('./WorkspaceView'))
const ChatSettings = lazy(() => import('./ChatSettings'))
// Events of other chats reach this window many times a second. Only the tabs change then.
const Conversation = memo(ConversationView), TerminalPane = memo(TerminalView)

function NewChat({ close, openChat }: { close: () => void; openChat: (id: string) => void }) {
  const state = useDesktop()
  const [agent, setAgent] = useState<AgentId>(state.settings.defaultAgent)
  const [name, setName] = useState('')
  const [cwd, setCwd] = useState(state.repo)
  const [bypass, setBypass] = useState(state.settings.defaultBypass)
  const [effort, setEffort] = useState<Effort>(state.settings.defaultEffort || defaultEffort)
  const [resumeId, setResumeId] = useState('')
  const autoGroup = state.settings.autoGroupTabs !== false
  const [group, setGroup] = useState<string | null | undefined>(() => autoGroup ? undefined : state.sessions.find(item => item.id === state.selectedId)?.group || null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // An agent installed a moment ago is offered without a restart.
  useEffect(() => { api('/agents').catch(() => {}) }, [])
  const info = useComputers(cwd)
  const [chosen, setChosen] = useState<string | null>(null)
  const [question, setQuestion] = useState<OpenQuestion | null>(null)
  const [answers, setAnswers] = useState<OpenAnswers>({})
  // A shell or an existing conversation belongs to this computer.
  const only = agent === 'shell' || !!resumeId.trim()
  // An agent that is only installed elsewhere can still be chosen.
  const agents = state.agents.map(item => ({ ...item, available: item.available || !!info?.computers.some(other => other.reachable && other.agents.includes(item.id)) }))
  const list = places(info, state.agents, agent)
  const place = list.find(item => item.id === (only ? 'local' : chosen && !list.find(other => other.id === chosen)?.problem ? chosen : usualPlace(info, list))) || list[0]
  const elsewhere = place.id !== 'local'
  // Another computer and an existing conversation have their own sign-in.
  const { accounts } = useAccounts(state.accounts.length > new Set(state.accounts.map(item => item.agent)).size), [picked, setPicked] = useState('')
  const mine = elsewhere || resumeId.trim() ? [] : accountsOf(accounts, agent)
  const account = mine.length > 1 ? mine.find(item => item.id === picked)?.id || usualAccount(mine, agent, info, state.settings.defaultAgent, state.settings.defaultAccounts) : undefined
  async function launch(event: React.FormEvent | null, given = answers) {
    event?.preventDefault(); setBusy(true); setError(''); setAnswers(given)
    try {
      // The check may still be running. A chat meant for another computer never starts here unnoticed.
      let location = place.id
      if (!info && !only && state.settings.computers?.length) { const found = await readComputers(cwd); location = usualPlace(found, places(found, state.agents, agent)) }
      const session = await api<ChatSession>('/sessions', { agent, location, account: resumeId.trim() ? 'main' : account, ...given, name: name.trim() || undefined, cwd, bypass, effort: effortAgents.includes(agent) ? effort : undefined, resumeId: resumeId.trim() || undefined, group })
      selectChat(session.id); close()
    } catch (err) {
      const asked = err instanceof ApiError ? err.details : undefined
      setQuestion(asked || null); setBusy(false)
      if (!asked) setError(err instanceof Error ? err.message : String(err))
    }
  }
  const effortName = efforts.find(([value]) => value === effort)?.[1]
  const options = [group, effortAgents.includes(agent) ? effortName : null, resumeId.trim() ? 'resume' : null].filter(Boolean).join(' · ')
  const cancelQuestion = () => { setQuestion(null); setAnswers({}) }
  if (question) return <OpenQuestionDialog question={question} busy={busy} cwd={cwd} open={id => { openChat(id); close() }} answer={given => void launch(null, { ...answers, ...given })} close={close} cancel={cancelQuestion} />
  return <div className="desk-scrim" onClick={close}><form className="desk-dialog new-chat-dialog" onClick={event => event.stopPropagation()} onSubmit={launch}>
    <div className="desk-dialog-heading"><h2>New chat</h2><button type="button" className="desk-icon" onClick={close} aria-label="Close"><Icon name="close" /></button></div>
    <OpenElsewhere cwd={cwd} className="in-dialog" />
    <label className="new-chat-label" htmlFor="new-chat-name">What is it about?</label>
    <input id="new-chat-name" className="new-chat-name" autoFocus aria-label="Chat name, in English" placeholder="A short name, for example: Boss fight" value={name} onChange={event => setName(event.target.value)} maxLength={100} />
    <span className="new-chat-label">Which project?</span>
    <details className="desk-details new-chat-project"><summary><Icon name="folder" size={18} /><span><strong>{projectName(cwd)}</strong><small title={cwd}>{cwd}</small></span><em>Change</em></summary>
      <ProjectPicker cwd={cwd} choose={setCwd} />
      <label className="desk-field">Working folder<input value={cwd} onChange={event => setCwd(event.target.value)} onInvalid={event => { const folded = event.currentTarget.closest('details'); if (folded) folded.open = true }} required spellCheck={false} /></label>
    </details>
    <span className="new-chat-label">Who does the work?</span>
    <AgentSelect agents={agents} value={agent} onChange={setAgent} />
    {!only && !!state.settings.computers?.length && <><span className="new-chat-label">Where?</span>
      <div className="place-choice" role="radiogroup" aria-label="Where the chat runs">{info ? list.map(item => <button key={item.id} type="button" role="radio" aria-checked={place.id === item.id} disabled={!!item.problem} title={item.problem || undefined} onClick={() => setChosen(item.id)}><strong>{item.name}</strong><small>{item.problem || (item.id === 'local' ? 'Works while Bruny is open' : 'Connected')}</small></button>) : <p className="desk-muted">Checking your computers…</p>}</div>
      {elsewhere && <p className="place-note">{place.note}</p>}</>}
    {mine.length > 1 && <><span className="new-chat-label">Which account?</span><AccountChoice accounts={mine} value={account} onChange={setPicked} /></>}
    {agent !== 'shell' && <label className="desk-check"><input type="checkbox" checked={bypass} onChange={event => setBypass(event.target.checked)} /><span>{'Work without asking for permission'}<small>{agent === 'opencode' ? 'Explicit deny rules in OpenCode still apply.' : elsewhere ? `The agent gets full access as your user on ${place.name}.` : `Same ${isMac ? 'macOS' : isWindows ? 'Windows' : 'user'} account and file access as your usual terminal.`}</small></span></label>}
    <details className="desk-details new-chat-advanced">
      <summary><span>More options</span><small>{options}</small></summary>
      <div className="desk-field group-field"><span>Project tabs <small>Tabs of a project sit together</small></span><ProjectSelect value={group} groups={groupNames(state.sessions)} onChange={setGroup} auto="Automatic · by project" /></div>
      {effortAgents.includes(agent) && <label className="desk-field">Reasoning effort <small>For this chat</small><select value={effort} onChange={event => setEffort(event.target.value as Effort)}>{efforts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
      {agent === 'antigravity' && <p className="desk-muted">Sign in to Google in the terminal, then use /model to choose an available model. Access and usage limits come from your Google account or API billing.</p>}
      {agent !== 'shell' && <details className="desk-details"><summary>Resume an existing CLI conversation</summary><p>For a conversation started outside Bruny, copy its ID from your CLI's session details or resume picker. Chats created here return automatically.</p><label className="desk-field">Native session ID<input value={resumeId} onChange={event => setResumeId(event.target.value)} placeholder="Optional session ID" /></label></details>}
    </details>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <button className="desk-primary" disabled={busy || !state.connected}>{busy ? elsewhere ? 'Syncing…' : 'Opening…' : 'Open chat'}<Icon name="arrow" size={16} /></button>
  </form></div>
}

function History({ close, choose, resume }: { close: () => void; choose: (id: string) => void; resume: (id: string) => Promise<boolean> }) {
  const state = useDesktop()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [opening, setOpening] = useState<string | null>(null)
  const [project, setProject] = useState('')
  const projects = [...new Map(state.sessions.map(item => [projectKey(item.cwd), item.cwd])).entries()].map(([key, folder]) => ({ key, folder, name: projectName(folder) })).sort((a, b) => a.name.localeCompare(b.name))
  // Group filters list every group, including one that only History chats still carry, so an old group can be found and deleted here.
  const group = filter.startsWith('group:') ? filter.slice(6) : null
  const counts = group ? groupCounts(state.sessions)[group] || { open: 0, history: 0 } : null
  const items = [...state.sessions].filter(item => (filter === 'all' || (filter === 'pinned' ? item.pinned : group ? item.group === group : item.agent === filter)) && (!project || projectKey(item.cwd) === project) && `${item.name} ${item.agent} ${item.cwd} ${item.group || ''} ${item.preview || ''}`.normalize('NFC').toLowerCase().includes(query.normalize('NFC').toLowerCase())).sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.updatedAt).localeCompare(String(a.updatedAt)))
  const deleteGroup = (name: string) => api('/groups/delete', { name }).then(() => { setFilter('all'); setConfirmDelete(false) }).catch(reportError)
  const endThere = (id: string) => api(`/sessions/${id}?everywhere=1`, {}, 'DELETE').catch(reportError)
  async function open(item: ChatSession) {
    if (opening) return
    setOpening(item.id)
    try { if ((!item.open || item.status !== 'running') && !await resume(item.id)) return; choose(item.id); close() }
    catch (error) { reportError(error) } finally { setOpening(null) }
  }
  return <section className="chat-history" aria-label="Chat history">
    <header><span><Icon name="history" /><strong>History</strong><small>{state.sessions.length} conversations</small></span><button className="desk-icon" aria-label="Close history" onClick={close}><Icon name="close" /></button></header>
    <div className="history-search"><Icon name="search" size={16} /><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="Find a conversation…" aria-label="Search chat history" /></div>
    <div className="history-filters">{[['all', 'All'], ['pinned', 'Pinned'], ...state.agents.filter(item => item.id !== 'shell').map(item => [item.id, item.label]), ...groupNames(state.sessions).map(name => [`group:${name}`, name])].map(([value, label]) => <button key={value} className={filter === value ? 'selected' : ''} onClick={() => { setFilter(value); setConfirmDelete(false) }}>{label}</button>)}{projects.length > 1 && <select className={`history-project ${project ? 'selected' : ''}`} value={project} onChange={event => setProject(event.target.value)} aria-label="Filter by project"><option value="">All projects</option>{projects.map(item => <option key={item.key} value={item.key} title={item.folder}>{item.name}</option>)}</select>}</div>
    {group && counts && <div className="history-group-bar" role="group" aria-label={`${group} project`}><span>{group} · {counts.open} open · {counts.history} in History</span>{confirmDelete ? <><span>Remove the project name from {counts.open + counts.history === 1 ? 'this chat' : `all ${counts.open + counts.history} chats`}? They stay in place.</span><button className="danger" onClick={() => deleteGroup(group)}>Remove project</button><button onClick={() => setConfirmDelete(false)}>Cancel</button></> : <button onClick={() => setConfirmDelete(true)}>Remove project…</button>}</div>}
    <div className="history-list">{items.map(item => <article key={item.id} className="history-item">
      <button className="history-open" onClick={() => open(item)} disabled={!!opening} title={`Open ${item.name} · ${chatActivityLabel(item)}`}><span className="history-agent" style={{ color: state.agents.find(agent => agent.id === item.agent)?.color }}><SessionLogo session={item} size={24} /></span><span><strong>{item.name}</strong><small>{item.group ? `${item.group} · ` : ''}{state.agents.find(agent => agent.id === item.agent)?.label} · {item.open ? 'Open' : item.endThere ? `Closes on ${placeName(item, state.settings.computers)} when it is reached` : item.stillOn ? `Still running, open on ${item.stillOn.join(', ')}` : new Date(item.updatedAt || item.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })} · {item.cwd.split(/[\\/]/).filter(Boolean).slice(-1)[0]}</small>{item.preview && <p>{item.preview}</p>}</span><Icon name={opening === item.id ? 'refresh' : 'arrow'} size={16} /></button>
      {item.stillOn && <button className="desk-secondary history-end" aria-label={`Close ${item.name} everywhere`} onClick={() => void endThere(item.id)}>Close everywhere</button>}
      <button className={`desk-icon history-pin ${item.pinned ? 'active' : ''}`} aria-label={`${item.pinned ? 'Unpin' : 'Pin'} ${item.name}`} onClick={() => api(`/sessions/${item.id}`, { pinned: !item.pinned }, 'PATCH').catch(reportError)}><Icon name="pin" size={15} /></button>
    </article>)}{!items.length && <p className="desk-muted">{query ? 'No matching conversations.' : filter === 'pinned' ? 'Pin a conversation to keep it close at hand.' : 'Closed chats will be here when you need them.'}</p>}</div>
    <footer>Closing a tab puts it away on this device. Its conversation stays here.</footer>
  </section>
}

export default function Chats() {
  const state = useDesktop()
  const [newChat, setNewChat] = useState(false)
  const [switcher, setSwitcher] = useState(false)
  const [history, setHistory] = useState(false)
  const [query, setQuery] = useState('')
  const [phones] = useMobileAccess()
  const [quitting, setQuitting] = useState(false)
  const fontSize = state.settings.terminalFontSize || 13
  // Resuming and the plus of a project ask first when another computer works on the same project or has work to combine.
  const [asked, setAsked] = useState<{ start: (answers: OpenAnswers) => Promise<ChatSession>; cwd: string; question: OpenQuestion; answers: OpenAnswers } | null>(null)
  const [resuming, setResuming] = useState(false), [adding, setAdding] = useState<string | null>(null)
  async function begin(start: (answers: OpenAnswers) => Promise<ChatSession>, cwd: string, answers: OpenAnswers = {}) {
    setResuming(true)
    try { const session = await start(answers); setAsked(null); return session }
    catch (error) {
      if (!(error instanceof ApiError) || !error.details) throw error
      setAsked({ start, cwd, question: error.details, answers }); return null
    } finally { setResuming(false) }
  }
  const resume = async (id: string) => !!await begin(answers => api<ChatSession>(`/sessions/${id}/resume`, answers), state.sessions.find(item => item.id === id)?.cwd || state.repo)
  // The plus of a project asks only where the chat runs and, with several, for the account. The rest comes from the project or the defaults.
  const [placing, setPlacing] = useState<{ group: string; cwd: string } | null>(null), placingInfo = useComputers(placing?.cwd)
  const { accounts } = useAccounts(!!placing)
  const projectAgent = (cwd: string) => { const fixed = state.settings.projects?.[projectKey(cwd)]; return fixed?.fixed && fixed.agent || state.settings.defaultAgent }
  const severalAccounts = (cwd: string) => accountsOf(state.accounts, projectAgent(cwd)).length > 1
  async function addChat(group: string, cwd: string, location?: string, account?: string) {
    if (adding) return
    if (!location && (state.settings.computers?.length || severalAccounts(cwd))) { setPlacing({ group, cwd }); return }
    setAdding(group)
    try { const session = await begin(answers => api<ChatSession>('/sessions', { location, account, ...answers, quick: true, cwd, group }), cwd); if (session) choose(session.id) }
    catch (error) { reportError(error) } finally { setAdding(null); setPlacing(null) }
  }
  const placingTitle = state.settings.computers?.length ? 'Where should it run?' : 'Which account?'
  const [attachmentNotice, setAttachmentNotice] = useState({ id: '', text: '' })
  const attachmentStatus = useCallback((id: string, text: string) => setAttachmentNotice(current => text || current.id === id ? { id, text } : current), [])
  const active = orderedChats(state.sessions)
  const session = active.find(item => item.id === state.selectedId) || active[0]
  const { model, modelName, effort: usedEffort } = useChatStats(session)
  const effort = usedEffort || session?.effort || null
  const agent = state.agents.find(item => item.id === session?.agent)
  const running = session?.status === 'running' || session?.status === 'starting'
  const [, setViewVersion] = useState(0)
  const view: ChatView = session ? chatView(session) : 'terminal', sessionId = session?.id
  const showView = useCallback((value: ChatView, preferred = true) => { if (!sessionId) return; saveChatView(sessionId, value, preferred); setViewVersion(version => version + 1) }, [sessionId])
  const openTerminal = useCallback(() => showView('terminal', false), [showView])
  // Settings lies over the chat or Workspace, whichever was open, and returns to it.
  const inSettings = !!state.settingsPage, inWorkspace = state.view === 'workspace' && !inSettings, covered = inWorkspace || inSettings
  const showSettings = (page: SettingsPage) => { setSwitcher(false); setHistory(false); openSettings(page) }
  // Back in the chat, typing goes to it again.
  const wasCovered = useRef(false)
  useEffect(() => {
    if (wasCovered.current && !covered) document.querySelector<HTMLElement>('.conversation-composer textarea, .xterm-helper-textarea')?.focus()
    wasCovered.current = covered
  }, [covered])
  const filtered = active.filter(item => `${item.name} ${item.agent} ${item.cwd} ${item.group || ''}`.normalize('NFC').toLowerCase().includes(query.normalize('NFC').toLowerCase()))
  const choose = (id: string) => { selectChat(id); showSurface('chat'); setSwitcher(false); setHistory(false) }
  const closeChat = (id: string) => api(`/sessions/${id}`, {}, 'DELETE').catch(reportError)
  // Marked unread while it is open, a chat keeps the mark until it is opened again.
  const [held, setHeld] = useState<string | null>(null)
  if (held && held !== session?.id) setHeld(null)
  const markChat = (item: ChatSession) => {
    if (item.id === session?.id) setHeld(item.unread ? null : item.id)
    api(`/sessions/${item.id}`, { unread: !item.unread }, 'PATCH').catch(reportError)
  }
  const groups = groupNames(state.sessions)
  const historyCounts = Object.fromEntries(Object.entries(groupCounts(state.sessions)).map(([name, counts]) => [name, counts.history]))
  const collapsed = state.settings.collapsedGroups || []
  const setCollapsed = (names: string[]) => api('/settings', { collapsedGroups: names }).catch(reportError)
  const toggleGroup = (name: string) => setCollapsed(collapsed.includes(name) ? collapsed.filter(item => item !== name) : [...collapsed, name])
  const collapseOthers = (name: string) => setCollapsed(groupNames(active).filter(item => item !== name))
  const groupColors = state.settings.groupColors || {}
  const setGroupColor = (name: string, value: string | null) => { const next = { ...groupColors }; if (value) next[name] = value; else delete next[name]; api('/settings', { groupColors: next }).catch(reportError) }
  // The service accepts `seen` only for the chat this window subscribed to. TerminalPane subscribes
  // itself, so the Conversation view does it here.
  const shownId = session?.id
  useEffect(() => {
    if (state.connected && shownId && view === 'conversation') sendEvent({ type: 'subscribe', id: shownId })
  }, [state.connected, shownId, view])
  useEffect(() => {
    if (!state.connected || !session?.unread || held === session.id || history || switcher || newChat || covered) return
    let timer = 0
    const viewed = () => {
      clearTimeout(timer)
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return
      timer = window.setTimeout(() => {
        if (document.visibilityState === 'visible' && document.hasFocus()) sendEvent({ type: 'seen', id: session.id, completionVersion: session.completionVersion })
      }, 600)
    }
    viewed()
    window.addEventListener('focus', viewed)
    window.addEventListener('blur', viewed)
    document.addEventListener('visibilitychange', viewed)
    return () => { clearTimeout(timer); window.removeEventListener('focus', viewed); window.removeEventListener('blur', viewed); document.removeEventListener('visibilitychange', viewed) }
  }, [state.connected, session?.id, session?.unread, session?.completionVersion, held, history, switcher, newChat, covered])
  // Escape closes a question first and leaves Settings behind it open.
  const asking = newChat || quitting || !!asked || !!placing
  useEffect(() => {
    document.title = 'Bruny — Chats'
    const shortcut = (event: KeyboardEvent) => {
      if (modKey(event) && event.shiftKey && event.code === 'KeyT') { event.preventDefault(); setNewChat(true) }
      if (modKey(event) && event.shiftKey && event.code === 'KeyP') { event.preventDefault(); showSurface('chat'); setSwitcher(value => !value) }
      if (event.key === 'Escape') { setSwitcher(false); if (!asking) openSettings(null); setNewChat(false); setHistory(false); setAsked(null); setPlacing(null); setQuitting(false) }
      if (modKey(event) && event.shiftKey && event.code === 'KeyH') { event.preventDefault(); showSurface('chat'); setHistory(value => !value) }
      if (modKey(event) && event.shiftKey && event.code === 'KeyW' && session?.id) { event.preventDefault(); api(`/sessions/${session.id}`, {}, 'DELETE').catch(reportError) }
      const openChats = orderedChats(state.sessions)
      if (event.ctrlKey && event.code === 'Tab' && openChats.length) {
        event.preventDefault()
        const index = openChats.findIndex(item => item.id === session?.id)
        selectChat(openChats[(index + (event.shiftKey ? -1 : 1) + openChats.length) % openChats.length].id); showSurface('chat')
      }
      if ((isMac ? event.metaKey : event.altKey) && /^Digit[1-9]$/.test(event.code)) {
        const target = openChats[Number(event.code.slice(5)) - 1]
        if (target) { event.preventDefault(); selectChat(target.id); showSurface('chat') }
      }
    }
    // macOS: Cmd+1…9 arrive from the native Chats menu (the web view never sees them).
    const menuSelect = (event: Event) => {
      const target = orderedChats(state.sessions)[((event as CustomEvent<{ index: number }>).detail?.index || 0) - 1]
      if (target) { selectChat(target.id); showSurface('chat') }
    }
    window.addEventListener('keydown', shortcut)
    window.addEventListener('mrmak-select-chat', menuSelect)
    return () => { window.removeEventListener('keydown', shortcut); window.removeEventListener('mrmak-select-chat', menuSelect) }
  }, [state.sessions, session?.id, asking])
  const localWork = active.filter(item => item.status === 'running' && item.activity === 'working' && !item.remote).length
  // One computer that cannot be reached is enough to say so; Settings shows which one.
  const computers = state.remote?.computers || [], missing = computers.filter(item => item.reachable === false)
  const connection = !state.connected ? 'Offline' : !computers.length ? 'Computers' : missing.length ? missing.length === computers.length ? 'Offline' : `${missing.length} offline` : 'Connected'
  const calling = !!phones?.pending.length, phoneWaits = calling && state.settingsPage !== 'phone'

  return <div className="chats-surface">
    <header className="chats-header">
      <span className="chats-brand"><Nose size={28} tone="black" /></span>
      <button className="new-chat-button" onClick={() => setNewChat(true)} title={`New chat · ${shortcutLabel('Shift+T')}`} aria-label="New chat"><Icon name="plus" size={17} /><span>New chat</span></button>
      <div className="chats-header-actions">
        <button className={`head-tool ${switcher ? 'active' : ''}`} onClick={() => { showSurface('chat'); setSwitcher(value => !value); setHistory(false) }} title={`Find a chat · ${shortcutLabel('Shift+P')}`} aria-label="Find a chat"><Icon name="search" size={18} /><span>Find</span></button>
        <button className={`head-tool history-button ${history ? 'active' : ''}`} onClick={() => { showSurface('chat'); setHistory(value => !value); setSwitcher(false) }} title={`Closed chats · ${shortcutLabel('Shift+H')}`}><Icon name="history" size={18} /><span>History</span></button>
        <i className="head-gap" />
        <button className="head-tool head-connection" title={computers.length ? computers.map(item => `${item.name}: ${item.reachable === false ? 'not reachable' : item.reachable ? 'connected' : 'checking'}`).join('\n') : 'Run chats on another computer'} aria-label={`Computers: ${connection}`} onClick={() => showSettings('computers')}><Icon name="computer" size={18} />{!!computers.length && <i className={state.connected && !missing.length ? 'connected-dot' : 'disconnected-dot'} />}<span>{connection}</span></button>
        <VoiceDock />
        <button className={`head-tool head-workspace ${inWorkspace ? 'active' : ''}`} title={inWorkspace ? 'Back to the chat' : 'Cards, reports and files'} aria-label={inWorkspace ? 'Back to the chat' : 'Workspace'} onClick={() => { setSwitcher(false); setHistory(false); showSurface(inWorkspace ? 'chat' : 'workspace') }}><Icon name={inWorkspace ? 'chats' : 'home'} size={18} /><span>{inWorkspace ? 'Chat' : 'Workspace'}</span></button>
        <button className={`head-tool ${inSettings ? 'active' : ''}`} title={phoneWaits ? 'A phone wants to connect' : inSettings ? `Back to ${state.view === 'workspace' ? 'Workspace' : 'the chat'}` : 'Settings'} aria-label="Settings" aria-current={inSettings ? 'page' : undefined} onClick={() => phoneWaits ? showSettings('phone') : inSettings ? openSettings(null) : showSettings('chats')}><Icon name="settings" size={18} />{calling && <i className="head-alert" />}<span>Settings</span></button>
        <button className="head-tool head-quit" title="Quit Bruny" onClick={() => setQuitting(true)}><Icon name="quit" size={18} /><span>Quit</span></button>
      </div>
    </header>
    <UpdateNotice />
    <OpenElsewhere />
    <div className="chats-stage">
    <div className="chats-main" inert={covered}>
    {active.length > 0 && <div className="chat-tabs-row"><ChatTabs items={active} selectedId={session?.id} agents={state.agents} groups={groups} collapsed={collapsed} groupColors={groupColors} historyCounts={historyCounts} choose={choose} close={closeChat} mark={markChat} toggleGroup={toggleGroup} collapseOthers={collapseOthers} setGroupColor={setGroupColor} add={addChat} adding={adding} projectSettings={() => showSettings('projects')} /></div>}
    <div className="chat-body">
    {history && <History close={() => setHistory(false)} choose={choose} resume={id => resume(id)} />}
    {switcher && <div className="chat-switcher"><div className="switcher-search"><Icon name="search" size={16} /><input autoFocus placeholder="Find any chat…" value={query} onChange={event => setQuery(event.target.value)} /></div><div className="switcher-list">{filtered.map(item => <button key={item.id} onClick={() => choose(item.id)} className={session?.id === item.id ? 'selected' : ''}><span className="agent-letter" style={{ color: state.agents.find(a => a.id === item.agent)?.color }}><SessionLogo session={item} size={19} /></span><span><strong>{item.name}</strong><small>{item.group ? `${item.group} · ` : ''}{item.cwd}</small></span><span className="switcher-state">{chatActivityLabel(item)}</span></button>)}{!filtered.length && <p className="desk-muted">No matching chats.</p>}</div></div>}
    {session ? <>
      <div className="chat-context"><span className="agent-label" style={{ color: agent?.color }}>{agent?.label}</span><span className="chat-folder" title={session.cwd}><Icon name="folder" size={13} />{session.cwd.split(/[\\/]/).filter(Boolean).slice(-1)[0]}</span>{hasConversationView(session) && <div className="chat-view-toggle" role="group" aria-label="Chat view">{([['conversation', 'chats', 'Conversation'], ['terminal', 'terminal', 'Terminal']] as const).map(([value, icon, label]) => <button key={value} aria-pressed={view === value} onClick={() => showView(value)}><Icon name={icon} size={12} />{label}</button>)}</div>}{view === 'terminal' && <><button className="desk-icon" title={`Attach file paths · drop files or folders · ${modLabel}V for screenshots`} aria-label="Attach files" onClick={() => window.dispatchEvent(new Event('mrmak-attach-file'))}><Icon name="attach" size={16} /></button><DictationComposer key={`dictation-${session.id}`} id={session.id} connected={state.connected} running={session.status === 'running'} /></>}</div>
      {hasConversationView(session) && <HandoffOffer key={`handoff-${session.id}`} session={session} threshold={state.settings.handoffAt ?? 70} agentLabel={agent?.label || session.agent} />}
      {view === 'conversation' ? <Conversation key={session.id} session={session} connected={state.connected} agentLabel={agent?.label || session.agent} openTerminal={openTerminal} systemEvents={state.settings.systemEvents} /> : <TerminalPane key={session.id} id={session.id} agent={session.agent} fontSize={fontSize} appearance={state.settings.terminalAppearance || 'original'} optionMeta={!!state.settings.terminalOptionMeta} onAttachmentStatus={attachmentStatus} />}
      {!running && <div className="terminal-reconnect"><span>{session.restoreError || 'Reconnecting to your conversation…'}</span><button disabled={resuming} onClick={() => resume(session.id).catch(error => { if (desktopState().sessions.find(item => item.id === session.id)?.open) reportError(error) })}>Reconnect</button></div>}
      <RemoteNews session={session} />
      <SyncNotice key={`sync-${session.id}`} session={session} />
      <footer className="chat-status">{attachmentNotice.id === session.id && attachmentNotice.text ? <span className="attachment-status" role="status"><Icon name="attach" size={12} /><span>{attachmentNotice.text}</span></span> : <><span className="status-model">{hasConversationView(session) ? <ModelMenu key={session.id} session={session} model={model} modelName={modelName} effort={effort} running={running} onOpenTerminal={openTerminal} /> : agent?.label}</span><SyncStatus session={session} /><ContextUsage session={session} connected={state.connected} /></>}</footer>
    </> : <div className="chats-empty"><div className="empty-orbit"><Nose size={64} tone="black" /></div><h1>Hi, I am Bruny.</h1><p>Open a chat, pick a project and say what you need.<br />Chats of one project stay together.</p><button className="desk-primary" onClick={() => setNewChat(true)}><Icon name="plus" size={17} />Open your first chat</button><div className="empty-agent-names"><span>Claude</span><span>Codex</span><span>Antigravity</span><span>OpenCode</span><span>Kimi</span></div><small>Your CLI accounts. Your local files.</small><button className="setting-link" onClick={() => showSettings('setup')}>Is an agent missing?</button></div>}
    </div>
    </div>
    {state.view === 'workspace' && <div className="workspace-view workspace-root" inert={inSettings}><Suspense fallback={null}><WorkspaceView /></Suspense></div>}
    {state.settingsPage && <Suspense fallback={null}><ChatSettings page={state.settingsPage} close={() => openSettings(null)} /></Suspense>}
    </div>
    {newChat && <NewChat close={() => setNewChat(false)} openChat={choose} />}
    {quitting && <div className="desk-scrim" onClick={() => setQuitting(false)}><section className="desk-dialog quit-dialog" role="dialog" aria-modal="true" aria-label="Quit Bruny" onClick={event => event.stopPropagation()}>
      <div className="desk-dialog-heading"><h2>Quit Bruny?</h2></div>
      <p>{localWork ? `${localWork === 1 ? '1 chat is' : `${localWork} chats are`} still working on this computer and will stop.` : 'Chats that are running now come back when you start Bruny again.'}{active.some(item => item.remote?.tmux) ? ` Chats on ${active.find(item => item.remote?.tmux)?.remote?.host} keep working.` : ''}</p>
      <div className="quit-actions"><button className="desk-secondary" autoFocus onClick={() => setQuitting(false)}>Cancel</button><button className="desk-primary" onClick={() => windowAction('chats', 'quit')}><Icon name="quit" size={16} />Quit</button></div>
    </section></div>}
    {placing && !asked && <div className="desk-scrim" onClick={() => setPlacing(null)}><section className="desk-dialog new-chat-dialog" role="dialog" aria-modal="true" aria-label={placingTitle} onClick={event => event.stopPropagation()}>
      <div className="desk-dialog-heading"><h2>{placingTitle}</h2><button type="button" className="desk-icon" onClick={() => setPlacing(null)} aria-label="Close"><Icon name="close" /></button></div>
      <PlaceQuestion info={placingInfo} agents={state.agents} defaultAgent={state.settings.defaultAgent} accounts={accounts} busy={!!adding} start={(location, account) => void addChat(placing.group, placing.cwd, location, account)} cancel={() => setPlacing(null)} />
    </section></div>}
    {asked && <OpenQuestionDialog question={asked.question} busy={resuming} cwd={asked.cwd} open={id => { setAsked(null); choose(id) }} answer={given => void begin(asked.start, asked.cwd, { ...asked.answers, ...given }).then(started => { if (started) choose(started.id) }).catch(reportError)} close={() => setAsked(null)} cancel={() => setAsked(null)} />}
  </div>
}
