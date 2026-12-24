import KingAgent from './KingAgent'
import { useEffect, useState } from 'react'
import { api, onServiceEvent, openSettings, reportError, surface, useDesktop, windowAction } from './client'
import type { AgentId, ChatSession, ComputerStatus, ComputerTest, Effort, ProjectChoice, RemoteOverview, Settings } from './types'
import { defaultEffort, effortAgents, efforts } from './effort'
import { AgentLogo, Icon } from './Icons'
import DictationSettings from '../components/DictationSettings'
import ThemePicker from '../components/ThemePicker'
import { useDictation } from './useDictation'
import { groupColor, groupNames, projectGrouped, projectKey, projectName, tabColors } from './chatOrder'
import { useComputers } from './useComputers'
import { placeName, places, syncLabels, usualPlace, when } from '../lib/places'
import ProjectSelect from './ProjectSelect'
import VoiceSetup from './VoiceSetup'
import { accountsOf, usualAccount } from '../lib/accounts'
import { fileManager, isMac, shellName } from './platform'
import { followsAgent, setFollowsAgent } from './fileInsights'

const message = (error: unknown) => error instanceof Error ? error.message : String(error)
/** Saves settings and keeps the last problem for the section that shows it. */
function useChange() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const run = async (work: () => Promise<unknown>) => { setBusy(true); setError(''); try { await work(); return true } catch (problem) { setError(message(problem)); return false } finally { setBusy(false) } }
  return { busy, error, run, change: (patch: Partial<Settings>) => run(() => api('/settings', patch)) }
}
const Problem = ({ text }: { text: string }) => text ? <p className="desk-error-inline" role="alert">{text}</p> : null
function Toggle({ label, note, checked, disabled, onChange }: { label: string; note?: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return <label className="setting-toggle"><span>{label}{note && <small>{note}</small>}</span><input type="checkbox" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} /></label>
}
export function ColorSwatches({ label, value, onChange }: { label: string; value: string | null; onChange: (value: string | null) => void }) {
  return <div className="swatches" role="group" aria-label={label}>
    <button type="button" className={`tab-color-swatch no-color ${!value ? 'selected' : ''}`} aria-label={`No ${label.toLowerCase()}`} aria-pressed={!value} title={label === 'Project color' ? 'Automatic' : 'No color'} onClick={() => onChange(null)} />
    {tabColors.map(color => <button key={color.value} type="button" className={`tab-color-swatch ${value === color.value ? 'selected' : ''}`} style={{ '--swatch': color.value } as React.CSSProperties} aria-label={`${color.name} ${label.toLowerCase()}`} aria-pressed={value === color.value} title={color.name} onClick={() => onChange(color.value)} />)}
  </div>
}

/* ---- Computers ---- */
const gigabytes = (value: number | null) => value ? `${(value / 1024).toFixed(1)} GB` : null
/** What the test found, and what is still missing there. */
function TestResult({ result }: { result: ComputerTest }) {
  const lines: [boolean, string][] = [
    [true, `Connected as ${result.user}${result.os ? ` · ${result.os}` : ''}`],
    [!!result.git && !result.gitNote, result.gitNote || result.git || 'Git is missing. Install it there, then test again.'],
    [!!result.agents.length, result.agents.length ? result.agents.map(item => item.label).join(', ') : 'No agent found. Install for example Claude Code there and sign in once.'],
    ...(result.agents.some(item => item.id === 'claude' && item.signedIn === false) ? [[false, 'Claude is not signed in there. Open a terminal on it and run: claude'] as [boolean, string]] : []),
    result.system === 'windows' ? [true, 'Windows: a chat there stops when this computer turns off, and continues when you open it again.'] : [!!result.tmux, result.tmux ? 'Chats keep running while this computer is off' : 'tmux is missing. Without it a chat there stops when this computer turns off.'],
    ...(result.memory ? [[result.memory >= 1500, `${gigabytes(result.memory)} memory${result.cores ? ` · ${result.cores} cores` : ''}${result.memory < 1500 ? ' · one chat at a time is best' : ''}`] as [boolean, string]] : []),
  ]
  return <ul className="computer-checks" role="status">{lines.map(([ok, text]) => <li key={text} className={ok ? '' : 'problem'}><i aria-hidden="true">{ok ? '✓' : '!'}</i>{text}</li>)}</ul>
}
function ComputerForm({ value, cancel, saved }: { value?: ComputerStatus; cancel?: () => void; saved: (result: ComputerTest) => void }) {
  const [name, setName] = useState(value?.name || ''), [host, setHost] = useState(value?.host || ''), [user, setUser] = useState(value?.user || '')
  const { busy, error, run } = useChange()
  const save = (event: React.FormEvent) => { event.preventDefault(); void run(async () => saved(await api<ComputerTest>('/computers', { ...(value && { id: value.id }), name, host, user }))) }
  return <form className="computer-form" onSubmit={save}>
    <label>Name<input value={name} maxLength={40} placeholder="For example: Mini server" onChange={event => setName(event.target.value)} /></label>
    <div className="computer-form-row"><label>Address<input value={host} required spellCheck={false} placeholder="Name or IP" onChange={event => setHost(event.target.value)} /></label>
    <label>User there<input value={user} required spellCheck={false} placeholder="Login name" onChange={event => setUser(event.target.value)} /></label></div>
    <Problem text={error} />
    <div className="setting-actions"><button className="desk-primary" disabled={busy}>{busy ? 'Testing…' : 'Test & save'}</button>{cancel && <button type="button" className="desk-secondary" onClick={cancel}>Cancel</button>}</div>
  </form>
}
function ComputerCard({ item, running, others = [], projects }: { item: ComputerStatus; running: number; others?: RemoteOverview['computers'][number]['others']; projects: RemoteOverview['projects'] }) {
  const { agents } = useDesktop()
  const [editing, setEditing] = useState(false), [removing, setRemoving] = useState(false), [result, setResult] = useState<ComputerTest | null>(null), [done, setDone] = useState('')
  const { busy, error, run } = useChange()
  const test = () => run(async () => { setDone(''); setResult(await api<ComputerTest>('/computers', { id: item.id, name: item.name, host: item.host, user: item.user })) })
  const collect = () => run(async () => { setResult(null); await api('/remote/collect', { computer: item.id }); setDone('Everything from there is here now.') })
  return <article className="computer-card" aria-label={item.name}>
    <header><i className={item.reachable ? 'connected-dot' : 'disconnected-dot'} /><span><strong>{item.name}</strong><small>{item.reachable ? running ? `Connected · ${running} ${running === 1 ? 'chat' : 'chats'} running` : 'Connected' : item.error || 'Not reachable'}</small></span><code>{item.user}@{item.host}</code></header>
    {item.reachable && <div className="computer-agents">{agents.filter(agent => agent.id !== 'shell').map(agent => { const there = item.agents.includes(agent.id); return <span key={agent.id} className={there ? '' : 'missing'} title={there ? `${agent.label} is ready` : `${agent.label} is not installed there`}><AgentLogo agent={agent.id} size={14} />{agent.label}</span> })}</div>}
    {editing ? <ComputerForm value={item} cancel={() => setEditing(false)} saved={value => { setResult(value); setEditing(false) }} />
      : removing ? <div className="setting-confirm" role="alertdialog" aria-label={`Remove ${item.name}`}><p>Remove {item.name} from the list? Projects and chats on it stay there.</p><div className="setting-actions"><button className="desk-primary" onClick={() => void run(() => api('/computers', { id: item.id }, 'DELETE'))} disabled={busy}>Remove</button><button className="desk-secondary" onClick={() => setRemoving(false)}>Keep</button></div></div>
      : <div className="setting-actions"><button className="desk-secondary" disabled={busy} onClick={() => void test()}>{busy ? 'One moment…' : 'Test'}</button><button className="desk-secondary" disabled={busy || !item.reachable} onClick={() => void collect()}>Collect now</button><button className="desk-secondary" disabled={busy} onClick={() => { setEditing(true); setResult(null) }}>Edit</button><button className="desk-secondary" disabled={busy} onClick={() => setRemoving(true)}>Remove</button></div>}
    <Problem text={error} />
    {done && <p className="setting-done" role="status">{done}</p>}
    {result && <TestResult result={result} />}
    {!!others.length && <details className="computer-projects" open><summary>{others.length} running in projects this computer does not have</summary><ul>{others.map((chat, index) => <li key={index}><span>{chat.name}</span><small>{chat.project || 'Another project'} · {agents.find(agent => agent.id === chat.agent)?.label || chat.agent}</small></li>)}</ul></details>}
    {!!projects.length && <details className="computer-projects"><summary>{projects.length} {projects.length === 1 ? 'project' : 'projects'} there</summary><ul>{projects.map(project => <li key={project.path} title={project.path}><span>{project.name}{project.running && ' · running'}</span><small className={project.details || ['conflict', 'blocked', 'error'].includes(project.state || '') ? 'problem' : ''}>{project.details || ['conflict', 'blocked', 'error'].includes(project.state || '') ? project.message : `${syncLabels[project.state || ''] || 'Waiting'} · ${when(project.lastAt)}`}</small></li>)}</ul></details>}
  </article>
}
export function ComputersSection() {
  const { settings, remote, agents } = useDesktop()
  const info = useComputers(), [adding, setAdding] = useState(false), [added, setAdded] = useState<ComputerTest | null>(null)
  const { busy, error, change } = useChange()
  const saved = settings.computers || []
  const computers = saved.map(item => info?.computers.find(other => other.id === item.id) || { ...item, reachable: false, agents: [], error: 'Checking the connection…' })
  return <section className="settings-computers"><h3>Computers</h3>
    <p>Chats can run on any of these. Before a chat starts, Bruny brings the newest work together, so every computer continues from the same point.</p>
    <article className="computer-card" aria-label="This computer"><header><i className="connected-dot" /><span><strong>This computer</strong><small>Bruny runs here</small></span></header>
      <div className="computer-agents">{agents.filter(agent => agent.id !== 'shell').map(agent => <span key={agent.id} className={agent.available ? '' : 'missing'} title={agent.available ? `${agent.label} is ready` : `${agent.label} is not installed here`}><AgentLogo agent={agent.id} size={14} />{agent.label}</span>)}</div>
      {agents.some(agent => !agent.available) && <p><button type="button" className="setting-link" onClick={() => openSettings('setup')}>See what is missing and how to add it</button></p>}</article>
    {computers.map(item => <ComputerCard key={item.id} item={item} running={remote?.computers.find(other => other.id === item.id)?.running || 0} others={remote?.computers.find(other => other.id === item.id)?.others} projects={(remote?.projects || []).filter(project => project.computer === item.id)} />)}
    {added && <TestResult result={added} />}
    {adding || !saved.length ? <article className="computer-card"><strong className="computer-new">Add a computer</strong><p>Windows, Linux or macOS. SSH has to be switched on there once, and this computer needs a key for it.</p><ComputerForm cancel={saved.length ? () => setAdding(false) : undefined} saved={value => { setAdded(value); setAdding(false) }} /></article>
      : <button className="desk-secondary computer-add" onClick={() => { setAdding(true); setAdded(null) }}><Icon name="plus" size={15} />Add a computer</button>}
    {!!saved.length && <label>New chats start on <small>Chosen in advance by every plus</small><select disabled={busy} value={settings.defaultPlace || 'local'} onChange={event => void change({ defaultPlace: event.target.value })}><option value="local">This computer</option>{saved.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
    <Toggle label="Pull new commits before a chat starts" note="Also gets work you pushed from elsewhere, for example to GitHub." checked={settings.autoPull !== false} disabled={busy} onChange={autoPull => void change({ autoPull })} />
    <Problem text={error} />
  </section>
}

/* ---- Projects ---- */
/** How the plus of this project opens a chat. */
export function ProjectDefaults({ folder }: { folder: string }) {
  const { settings, agents, accounts } = useDesktop(), info = useComputers(folder)
  const { busy, error, run, change } = useChange()
  if (!info) return <p>Loading…</p>
  const saved: ProjectChoice = info.choice?.fixed ? info.choice : {}
  const agent = saved.agent || settings.defaultAgent, list = places(info, agents, agent)
  const value = { agent, effort: saved.effort || settings.defaultEffort || defaultEffort, bypass: saved.bypass ?? settings.defaultBypass, place: saved.place || usualPlace(info, list), account: usualAccount(accounts, agent, info, settings.defaultAgent, settings.defaultAccounts) }
  const set = (patch: Partial<typeof value>) => void run(() => api('/projects/defaults', { path: folder, values: { ...value, ...patch } }))
  const mine = accountsOf(accounts, agent)
  const automatic = settings.autoCommitProjects || [], commits = automatic.some(item => projectKey(item) === projectKey(folder))
  return <div className="project-defaults">
    <label>Agent<select disabled={busy} value={value.agent} onChange={event => set({ agent: event.target.value as AgentId, account: undefined })}>{agents.filter(item => item.id !== 'shell').map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    <label>Computer<select disabled={busy} value={value.place} onChange={event => set({ place: event.target.value })}>{list.map(item => <option key={item.id} value={item.id}>{item.name}{item.problem ? ' · not available now' : ''}</option>)}</select></label>
    {mine.length > 1 && <label>Account <small>On this computer</small><select disabled={busy} value={value.account} onChange={event => set({ account: event.target.value })}>{mine.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
    {effortAgents.includes(value.agent) && <label>Reasoning effort<select disabled={busy} value={value.effort} onChange={event => set({ effort: event.target.value as Effort })}>{efforts.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>}
    <Toggle label="Work without asking for permission" checked={value.bypass} disabled={busy} onChange={bypass => set({ bypass })} />
    {!!info.computers.length && <Toggle label="Commit open changes automatically" note="Before a chat starts on another computer. Otherwise Bruny asks." checked={commits} disabled={busy} onChange={on => void change({ autoCommitProjects: on ? [...automatic, folder] : automatic.filter(item => projectKey(item) !== projectKey(folder)) })} />}
    <p>{saved.fixed ? <>Fixed for this project. <button type="button" className="setting-link" disabled={busy} onClick={() => void run(() => api('/projects/defaults', { path: folder, values: null }))}>Use my defaults instead</button></> : 'These are your defaults from All chats and Computers. Change something to fix it for this project.'}</p>
    <Problem text={error} />
  </div>
}
export function ProjectsSection() {
  const { settings, sessions } = useDesktop(), { busy, error, run, change } = useChange()
  const byProject = projectGrouped(sessions)
  const list = new Map<string, { folder: string; at: string; group: string | null; chats: number }>()
  for (const item of sessions.filter(item => item.agent !== 'shell')) {
    const key = projectKey(item.cwd), known = list.get(key), at = item.updatedAt || ''
    if (!known) list.set(key, { folder: item.cwd, at, group: item.group, chats: 1 })
    else { known.chats++; if (at > known.at) { known.at = at; known.group = item.group || known.group } }
  }
  const shown = [...list.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40), colors = settings.groupColors || {}
  const color = (name: string, value: string | null) => { const next = { ...colors }; if (value) next[name] = value; else delete next[name]; void change({ groupColors: next }) }
  return <section className="settings-projects"><h3>Projects</h3>
    <p>Tabs of a project sit together. The plus next to a project's name opens a new chat there with your defaults{settings.computers?.length ? ' and asks where it should run' : ''}.</p>
    <Toggle label="Sort tabs into projects" checked={byProject} disabled={busy} onChange={() => void run(() => api('/groups/by-project', {}))} />
    <Problem text={error} />
    {shown.map(item => <details key={item.folder} className="project-settings"><summary><i style={{ background: groupColor(item.group || projectName(item.folder), colors) }} /><span><strong>{item.group || projectName(item.folder)}</strong><small title={item.folder}>{item.folder}</small></span><em>{item.chats} {item.chats === 1 ? 'chat' : 'chats'}</em></summary>
      <ProjectDetails folder={item.folder} group={item.group} colors={colors} color={color} /></details>)}
    {!shown.length && <p>Projects appear here as soon as you open a chat in them.</p>}
  </section>
}
// Asked for only when it is opened: every project would otherwise check every computer.
function ProjectDetails({ folder, group, colors, color }: { folder: string; group: string | null; colors: Record<string, string>; color: (name: string, value: string | null) => void }) {
  const [open, setOpen] = useState(false)
  return <div ref={element => { const details = element?.parentElement as HTMLDetailsElement | undefined; if (details) details.ontoggle = () => setOpen(details.open) }}>
    {open && <>{group && <div className="setting-row"><span>Color</span><ColorSwatches label="Project color" value={colors[group] || null} onChange={value => color(group, value)} /></div>}<ProjectDefaults folder={folder} /></>}
  </div>
}

/* ---- This chat ---- */
export function ThisChatSection({ session, close }: { session: ChatSession; close: () => void }) {
  const { sessions, agents, accounts, settings } = useDesktop(), [name, setName] = useState(session.name)
  const { busy, error, run } = useChange()
  const patch = (value: object) => run(() => api(`/sessions/${session.id}`, value, 'PATCH'))
  const agent = agents.find(item => item.id === session.agent)?.label || session.agent
  return <section><h3>This chat</h3>
    <form className="setting-name" onSubmit={event => { event.preventDefault(); if (name.trim()) void patch({ name: name.trim() }) }}><label>Name<input value={name} maxLength={100} aria-label="English chat name" onChange={event => setName(event.target.value)} /></label><button className="desk-secondary" disabled={busy || !name.trim() || name.trim() === session.name}>Save</button></form>
    <div className="setting-row"><span>Project</span><ProjectSelect value={session.group} groups={groupNames(sessions)} onChange={group => void patch({ group })} /></div>
    <div className="setting-row"><span>Tab color</span><ColorSwatches label="Tab color" value={session.tabColor} onChange={tabColor => void patch({ tabColor })} /></div>
    <Toggle label="Pin in History" note="Keeps it at the top, also in the tabs." checked={session.pinned} disabled={busy} onChange={pinned => void patch({ pinned })} />
    <dl className="setting-facts"><dt>Agent</dt><dd>{agent}</dd><dt>Runs on</dt><dd>{placeName(session, settings.computers)}</dd>{!session.remote && accountsOf(accounts, session.agent).length > 1 && <><dt>Account</dt><dd>{accounts.find(item => item.agent === session.agent && item.id === (session.account || 'main'))?.name || 'Removed'}</dd></>}<dt>Folder</dt><dd title={session.cwd}>{session.cwd}</dd><dt>Permissions</dt><dd>{session.agent === 'shell' ? 'Your terminal' : session.bypass ? 'Full access' : 'Asks for permission'}</dd></dl>
    <div className="setting-actions"><button className="desk-secondary" onClick={() => api('/reveal', { path: session.cwd }).catch(reportError)}>Show working folder</button><button className="desk-secondary" title="Clear visible scrollback; keep the agent conversation" onClick={() => void run(() => api(`/sessions/${session.id}/clear`, {}))}>Clear terminal scrollback</button><button className="desk-secondary" onClick={() => { api(`/sessions/${session.id}`, {}, 'DELETE').catch(reportError); close() }}>Close tab · keep in History</button></div>
    <Problem text={error} />
  </section>
}

/* ---- All chats ---- */
export function ChatsSection() {
  const { settings } = useDesktop(), { busy, error, change } = useChange()
  return <section><h3>All chats</h3>
    <label>Default agent<select disabled={busy} value={settings.defaultAgent} onChange={event => void change({ defaultAgent: event.target.value as AgentId })}><option value="codex">Codex</option><option value="claude">Claude</option><option value="antigravity">Antigravity</option><option value="opencode">OpenCode</option><option value="kimi">Kimi</option><option value="shell">{shellName}</option></select></label>
    <label>Default reasoning effort<select disabled={busy} value={settings.defaultEffort || defaultEffort} onChange={event => void change({ defaultEffort: event.target.value as Effort })}>{efforts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><p>For new Codex, Claude and Antigravity chats. Bruny still chooses effort for the chats it opens.</p>
    <Toggle label="Work without asking for permission" note="Default for new chats." checked={settings.defaultBypass} disabled={busy} onChange={defaultBypass => void change({ defaultBypass })} />
    <label>Suggest a fresh chat<select aria-label="Suggest a fresh chat when context is" disabled={busy} value={settings.handoffAt ?? 70} onChange={event => void change({ handoffAt: Number(event.target.value) })}>{[[0, 'Off'], [50, 'When context is 50% full'], [70, 'When context is 70% full'], [85, 'When context is 85% full']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><p>Claude Code and Codex. A fresh chat with a summary saves tokens.</p>
    <label>CLI events in Conversation<select aria-label="CLI events in Conversation" disabled={busy} value={settings.systemEvents || 'compact'} onChange={event => void change({ systemEvents: event.target.value as Settings['systemEvents'] })}><option value="compact">Compact · open on click</option><option value="full">Expanded</option><option value="hidden">Hidden</option></select></label>
    {isMac && <Toggle label="Use Option as Meta key" note="Sends Meta shortcuts to the CLI. When off, Option types your keyboard layout's characters, such as @ or #." checked={!!settings.terminalOptionMeta} disabled={busy} onChange={terminalOptionMeta => void change({ terminalOptionMeta })} />}
    <Problem text={error} />
  </section>
}

/* ---- Appearance and window ---- */
type NativeSettings = { available: boolean; winKey: boolean; label?: string; error?: string }
export function AppearanceSection({ onTop }: { onTop?: { value: boolean; change: (value: boolean) => void } }) {
  const { settings } = useDesktop(), { busy, error, run, change } = useChange()
  const [native, setNative] = useState<NativeSettings>({ available: false, winKey: false }), [problem, setProblem] = useState('')
  useEffect(() => {
    const refresh = () => api<NativeSettings>('/native/settings').then(setNative).catch(error => setProblem(message(error)))
    void refresh()
    return onServiceEvent(event => { if (event.type === 'native-settings') void refresh() })
  }, [])
  return <section><h3>Appearance</h3>
    <ThemePicker target="chat" />
    <p>Cards and reports have a theme of their own under <button type="button" className="setting-link" onClick={() => openSettings('workspace')}>Workspace</button>.</p>
    <label>Terminal text size<select disabled={busy} value={settings.terminalFontSize || 13} onChange={event => void change({ terminalFontSize: Number(event.target.value) })}>{Array.from({ length: 15 }, (_, i) => i + 10).map(size => <option key={size} value={size}>{size} px</option>)}</select></label>
    <label>Terminal appearance<select disabled={busy} value={settings.terminalAppearance || 'original'} onChange={event => void change({ terminalAppearance: event.target.value as Settings['terminalAppearance'] })}><option value="original">Original CLI colors</option><option value="focus">Bruny Focus · muted colors</option></select></label><p>Applies to all chats at once, without restarting them.</p>
    {onTop && <Toggle label="Keep this window on top" note="Chats stays above other windows until you turn it off." checked={onTop.value} onChange={onTop.change} />}
    <Toggle label={`${native.label || (isMac ? '⌃⌥⌘Space' : 'Win key')} shows Bruny`} note={native.available ? isMac ? 'Bring back open windows from any app.' : 'Bring back open windows. Win shortcuts keep working; Ctrl+Esc opens Start.' : native.error || 'Available in the Windows and macOS desktop app.'} checked={native.winKey} disabled={busy || !native.available} onChange={winKey => void run(async () => setNative(await api<NativeSettings>('/native/settings', { winKey })))} />
    <Problem text={error || problem} />
  </section>
}

/* ---- Workspace ---- */
export function WorkspaceSection() {
  const { repo } = useDesktop(), [follow, setFollow] = useState(followsAgent)
  return <section><h3>Workspace</h3>
    <p>Your cards, reports and files. Open it with <strong>Workspace</strong> at the top of the chat.</p>
    <ThemePicker target="workspace" />
    <Toggle label="Follow the agent in Files" note="Opens the files of the selected chat as it reads and writes them." checked={follow} onChange={value => { setFollowsAgent(value); setFollow(value) }} />
    <div className="setting-row"><span>Bruny folder</span></div><p className="settings-repo">{repo}</p>
    <div className="setting-actions"><button className="desk-secondary" onClick={() => api('/reveal', { path: repo }).catch(reportError)}>Show in {fileManager}</button>{surface === 'chats' && <button className="desk-secondary" onClick={() => void windowAction('workspace')}>Open in its own window</button>}</div>
  </section>
}

/* ---- Speech ---- */
export function SpeechSection() {
  const { settings, repo } = useDesktop(), dictation = useDictation(), { busy, error, change } = useChange()
  return <section className="settings-speech"><DictationSettings info={dictation.info} onChange={dictation.choose} />
    <VoiceSetup />
    <h3>King</h3>
    <KingAgent label="Agent" disabled={busy} /><p>King answers what you type or say and runs Bruny for you: chats, computers, projects, files and settings. The agent uses its usual sign-in and limits.</p>
    <label>Voice<select disabled={busy} value={settings.voiceName || 'cedar'} onChange={event => void change({ voiceName: event.target.value })}><option value="cedar">Cedar</option><option value="marin">Marin</option></select></label>
    <label>Coordinator reasoning<select disabled={busy} value={settings.coordinatorEffort || 'medium'} onChange={event => void change({ coordinatorEffort: event.target.value as Settings['coordinatorEffort'] })}><option value="medium">Medium</option><option value="high">High</option></select></label><p>Voice changes apply to your next conversation.</p>
    <Problem text={error} /><p className="settings-repo" title={repo}>Skills, knowledge and processes belong to {repo}</p>
  </section>
}
