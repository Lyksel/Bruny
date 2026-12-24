import { lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { AgentLogo, Icon, Nose } from '../desktop/Icons'
import SystemEvent, { type SystemEventData } from './SystemEvent'
import type { ChatSession } from '../desktop/types'
import { groupColor, groupedChats } from '../desktop/chatOrder'
import { placeName } from '../lib/places'
import NewChat, { PlacePicker } from './NewChat'
import { useStartChat } from './useStartChat'
import { chatActivityLabel } from '../desktop/chatActivity'
import { chooseMobileDictation, disconnectMobile, mobileApi, mobileEvent, reconnectMobile, onMobileEvent, selectMobileChat, startMobile, useMobile } from './client'
import { closeMobileSettings, installMobileBack, mobileChatPosition, openMobileSettings, saveMobileChatPosition, selectMobileWorkspace, setMobileHistory, setMobileView, useMobileNavigation } from './app-state'
import Composer from './Composer'
import ConversationImages from './ConversationImages'
import { spokenText, useReadAloud } from './useReadAloud'
import ReadingVoiceSettings from './ReadingVoiceSettings'
import DictationSettings from '../components/DictationSettings'
import Results from './Results'
import KingView, { KingCard } from './KingView'
import ActivityStatus from './ActivityStatus'
import BackgroundWork, { type BackgroundCommand, type WorkingAgent } from './BackgroundWork'
import { useInstall } from './useInstall'
import NotificationSettings, { MuteChat } from './NotificationSettings'
import { visibleUserMessage } from './workspace-context'
import TerminalPrompt, { type PromptChoice, type TerminalPromptData } from '../components/TerminalPrompt'
import Limits, { LimitsStrip, useLimits } from './Limits'
import './mobile.css'

// The terminal is the largest part of the app. The chats show without it; it follows once they are there.
const loadTerminal = () => import('./Terminal')
const Terminal = lazy(() => loadTerminal().catch(() => ({ default: TerminalMissing })))
function TerminalMissing({ id }: { id: string }) {
  return <div className="mobile-terminal" data-chat={id}><p className="mobile-terminal-hint">The terminal could not be loaded. Check the connection.<button onClick={() => location.reload()}>Try again</button></p></div>
}
const markdownParts: Components = { img: () => null, a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }
// The conversation is checked every two seconds; only a message that changed is drawn again.
const MessageText = memo(function MessageText({ text, user }: { text: string; user: boolean }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownParts}>{user ? visibleUserMessage(text) : text}</ReactMarkdown>
})

interface Pending { id: string; claim: string; code: string }
interface ToolActivity { id: string; name: string; status: 'running' | 'completed' | 'failed'; at: string }
interface Message { id: string; role: 'user' | 'assistant' | 'system'; event?: SystemEventData; text: string; at: string; images?: { url?: string; name: string; unavailable?: boolean; kind?: 'image' | 'video'; type?: string }[] }
function getPairToken() {
  const token = new URLSearchParams(location.hash.slice(1)).get('pair')
  if (token) { sessionStorage.setItem('mrmak.mobile.pair', token); history.replaceState(null, '', location.pathname) }
  return sessionStorage.getItem('mrmak.mobile.pair') || ''
}
function Connect() {
  const state = useMobile()
  const [pairToken, setPairToken] = useState(getPairToken)
  const [name, setName] = useState('My phone'), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [code, setCode] = useState('')
  const [pending, setPending] = useState<Pending | null>(() => { try { return JSON.parse(sessionStorage.getItem('mrmak.mobile.pending') || 'null') } catch { return null } })
  useEffect(() => {
    if (!pending) return
    let stopped = false, working = false
    const poll = async () => {
      if (working || document.visibilityState === 'hidden') return
      working = true
      try {
        const result = await mobileApi<{ status: string }>('/pair/finish', pending)
        if (stopped) return
        if (result.status === 'connected') { sessionStorage.removeItem('mrmak.mobile.pending'); sessionStorage.removeItem('mrmak.mobile.pair'); setPairToken(''); setPending(null); void startMobile() }
      } catch (err) { if (!stopped) setError(err instanceof Error ? err.message : String(err)) }
      finally { working = false }
    }
    void poll(); const timer = window.setInterval(poll, 2500)
    return () => { stopped = true; clearInterval(timer) }
  }, [pending])
  async function connect(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try { const result = await mobileApi<Pending>('/pair', { token: pairToken || code.replace(/\s/g, ''), name }); sessionStorage.setItem('mrmak.mobile.pending', JSON.stringify(result)); setPending(result) }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  return <main className="mobile-connect"><Nose size={64} /><span className="mobile-eyebrow">YOUR AGENTS, CLOSE AT HAND</span><h1>Bruny<br /><span>on your phone.</span></h1>
    {pending ? <div className="mobile-connect-card"><Icon name="phone" size={28} /><h2>Confirm on your computer</h2><p>Open the phone button in Bruny Chats. Check this code, then choose Connect phone.</p><code className="mobile-pair-code">{pending.code}</code><span className="mobile-waiting">Waiting for confirmation…</span><button onClick={() => { sessionStorage.removeItem('mrmak.mobile.pending'); setPending(null); setError('Scan a new QR code in Chats to try again.') }}>Cancel</button></div>
    : pairToken ? <form className="mobile-connect-card" onSubmit={connect}><h2>Connect this phone</h2><p>Your agents and files stay on your computer.</p><label>Device name<input autoComplete="off" maxLength={60} value={name} onChange={event => setName(event.target.value)} /></label><button className="mobile-primary" disabled={busy}>{busy ? 'Connecting…' : 'Request connection'}<Icon name="arrow" size={17} /></button></form>
    : <form className="mobile-connect-card" onSubmit={connect}><h2>Start in Bruny Chats</h2><p>On your computer, press the phone icon. Scan the QR code or enter its connection code below. Keep Tailscale connected on both devices.</p><label>Connection code<input inputMode="numeric" autoComplete="off" maxLength={8} value={code} onChange={event => setCode(event.target.value.replace(/[^0-9]/g, ''))} placeholder="8 digits" /></label><button className="mobile-primary" disabled={busy || code.length !== 8}>Request connection<Icon name="arrow" size={17} /></button><button type="button" onClick={() => void startMobile()}>Check existing connection</button></form>}
    {(error || state.error) && <p className="mobile-error" role="alert">{error || state.error}</p>}<p className="mobile-connect-foot">Your conversations. Your computer.<br />A little more room to move.</p>
  </main>
}

function Conversation({ session, active }: { session: ChatSession; active: boolean }) {
  const speech = useReadAloud(session.id), stopReading = speech.stop
  const [mode, setMode] = useState<'messages' | 'terminal'>(() => mobileChatPosition(session.id).mode || (['codex', 'claude', 'antigravity', 'opencode'].includes(session.agent) ? 'messages' : 'terminal'))
  useEffect(() => saveMobileChatPosition(session.id, { mode }), [session.id, mode])
  useEffect(() => { if (mode === 'terminal' || !active) stopReading() }, [mode, active, stopReading])
  const [messages, setMessages] = useState<Message[]>([]), [supported, setSupported] = useState(true), [error, setError] = useState('')
  let readStart = 0
  for (let index = 0; index < messages.length; index++) if (messages[index].role === 'user') readStart = index
  const readEnd = messages.length - 1, latestUserId = messages[readStart]?.role === 'user' ? messages[readStart].id : null
  useEffect(() => () => stopReading(), [latestUserId, stopReading])
  const [initialPosition] = useState(() => mobileChatPosition(session.id))
  const scroller = useRef<HTMLDivElement>(null), restored = useRef(false), follow = useRef(initialPosition.follow !== false), state = useMobile(), starting = useStartChat(selectMobileChat)
  const [activity, setActivity] = useState<ToolActivity[]>([]), [background, setBackground] = useState<{ agents?: WorkingAgent[]; commands?: BackgroundCommand[] }>({})
  const reloadConversation = useRef<(() => Promise<void>) | null>(null)
  const [prompt, setPrompt] = useState<TerminalPromptData | null>(null), [answering, setAnswering] = useState(false)
  const [showJump, setShowJump] = useState(false)
  function jumpToLatest() { follow.current = true; setShowJump(false); const box = scroller.current; if (box) box.scrollTop = box.scrollHeight }
  function showConversation() { if (mode !== 'messages') restored.current = false; setMode('messages'); void reloadConversation.current?.() }
  const modeGesture = useRef<{ x: number; y: number; id: number } | null>(null), suppressModeClick = useRef(false)
  const [checkedAt, setCheckedAt] = useState(0), [changedAt, setChangedAt] = useState(() => Date.now()), [readError, setReadError] = useState(''), [now, setNow] = useState(() => Date.now())
  const transcriptFingerprint = useRef(''), revision = useRef('')
  useEffect(() => {
    if (!active) return
    let stopped = false, working = false
    const load = async () => {
      if (working || document.visibilityState === 'hidden') return
      working = true
      try {
        const result = await mobileApi<{ unchanged?: boolean; revision?: string; messages: Message[]; supported: boolean; activity?: ToolActivity[]; agents?: WorkingAgent[]; commands?: BackgroundCommand[]; prompt?: TerminalPromptData | null }>(`/sessions/${session.id}/messages${revision.current ? `?known=${revision.current}` : ''}`)
        if (!stopped && result.unchanged) { const at = Date.now(); setCheckedAt(at); setNow(at); setReadError('') }
        else if (!stopped) {
          revision.current = result.revision || ''
          const at = Date.now(), fingerprint = JSON.stringify(result.messages)
          if (fingerprint !== transcriptFingerprint.current) { transcriptFingerprint.current = fingerprint; setChangedAt(at) }
          setMessages(result.messages); setPrompt(result.prompt || null); setActivity(result.activity || []); setBackground({ agents: result.agents, commands: result.commands }); setSupported(result.supported); setCheckedAt(at); setNow(at); setReadError('')
        }
      } catch { if (!stopped) { setReadError('Conversation could not refresh. Your previous messages are still shown.'); setNow(Date.now()) } }
      finally { working = false }
    }
    reloadConversation.current = load
    void load(); const timer = window.setInterval(load, 2200)
    const seen = () => { mobileEvent({ type: 'subscribe', id: session.id }); if (document.visibilityState === 'visible') mobileEvent({ type: 'seen', id: session.id, completionVersion: session.completionVersion }) }
    seen(); const visible = () => { if (document.visibilityState === 'visible') { seen(); void load() } }
    document.addEventListener('visibilitychange', visible)
    const off = onMobileEvent(event => { if (event.type === 'connected') { seen(); void load() } else if (event.type === 'transcript-changed' && event.id === session.id) void load() })
    return () => { stopped = true; reloadConversation.current = null; clearInterval(timer); off(); document.removeEventListener('visibilitychange', visible) }
  }, [session.id, session.completionVersion, active])
  useLayoutEffect(() => {
    const box = scroller.current
    if (!active || mode !== 'messages' || !box || !messages.length) return
    if (!restored.current) {
      const saved = mobileChatPosition(session.id); follow.current = saved.follow !== false
      box.scrollTop = follow.current ? box.scrollHeight : saved.top || 0; restored.current = true
      requestAnimationFrame(() => { if (scroller.current === box) { const nearEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 100; follow.current = nearEnd; setShowJump(!nearEnd) } })
    }
    else if (follow.current) box.scrollTop = box.scrollHeight
  }, [messages, prompt?.id, mode, active, session.id])
  const running = session.status === 'running'
  async function answer(choice: PromptChoice) {
    if (!prompt || answering) return
    setAnswering(true)
    try { await mobileApi(`/sessions/${session.id}/prompt`, { id: prompt.id, choice }); follow.current = true; setError('') }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setAnswering(false); void reloadConversation.current?.() }
  }
  return <>
    <div className="mobile-chat-tools"><div className="mobile-segment" role="group" aria-label="Conversation view"
      onPointerDown={event => { suppressModeClick.current = false; modeGesture.current = event.isPrimary ? { x: event.clientX, y: event.clientY, id: event.pointerId } : null }}
      onPointerCancel={() => { modeGesture.current = null }}
      onPointerUp={event => {
        const start = modeGesture.current; modeGesture.current = null
        if (!start || start.id !== event.pointerId) return
        const dx = event.clientX - start.x, dy = event.clientY - start.y
        if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return
        suppressModeClick.current = true
        if (dx < 0) setMode('terminal'); else showConversation()
      }}
      onClickCapture={event => { if (suppressModeClick.current) { event.preventDefault(); event.stopPropagation(); suppressModeClick.current = false } }}
    ><button className={mode === 'messages' ? 'active' : ''} onClick={showConversation}>Conversation</button><button className={mode === 'terminal' ? 'active' : ''} onClick={() => { speech.stop(); setMode('terminal') }}>Terminal</button></div><MuteChat id={session.id} onError={setError} /><ActivityStatus session={session} connected={state.connected} /></div>
    {mode === 'terminal' ? <Suspense fallback={<div className="mobile-terminal"><p className="mobile-terminal-hint">Opening the terminal…</p></div>}><Terminal id={session.id} /></Suspense> : <div className="mobile-message-pane"><div className="mobile-messages" ref={scroller} onScroll={() => { const box = scroller.current; if (box) { const nearEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 100; if (!restored.current) return; follow.current = nearEnd; saveMobileChatPosition(session.id, { top: box.scrollTop, follow: nearEnd }); setShowJump(!nearEnd) } }}>
      <div className="mobile-history-note">{checkedAt ? `Transcript checked ${new Date(checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Loading conversation…'}{messages[messages.length - 1]?.at && ` · Last message ${new Date(messages[messages.length - 1].at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}</div>
      {(readError || (session.activity === 'working' && now - changedAt >= 45000)) && <div className="mobile-transcript-status" role="status"><p>{readError || 'Conversation has not updated recently. The terminal may have newer output.'}</p><button onClick={() => { speech.stop(); setMode('terminal') }}>Open terminal<Icon name="arrow" size={15} /></button></div>}
      {messages.map((message, index) => message.role === 'system' ? message.event && <SystemEvent key={message.id} event={message.event} time={message.at ? new Date(message.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : undefined} /> : <article className={`mobile-message ${message.role}`} key={message.id}><header>{message.role === 'user' ? 'You' : <><AgentLogo agent={session.agent} size={15} />{session.agent === 'claude' ? 'Claude' : session.agent === 'antigravity' ? 'Antigravity' : session.agent === 'opencode' ? 'OpenCode' : 'Codex'}</>}{message.at && <time>{new Date(message.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>}</header><div className="mobile-message-copy"><MessageText text={message.text} user={message.role === 'user'} /></div><ConversationImages images={message.images} />{index === readEnd && message.role === 'assistant' && messages.slice(readStart).some(item => item.text.trim()) && <div className="mobile-read-aloud"><button type="button" disabled={!speech.supported} aria-label={speech.activeId ? speech.paused ? 'Resume reading' : 'Pause reading' : 'Read aloud'} title={!speech.supported ? 'Read aloud is unavailable in this browser' : speech.activeId ? speech.paused ? 'Resume reading' : 'Pause reading' : 'Read from your last message to this reply'} onClick={() => { if (speech.activeId) speech.togglePause(); else speech.read(message.id, Array.from(scroller.current?.querySelectorAll<HTMLElement>('.mobile-message-copy') || []).slice(readStart, readEnd + 1).map(spokenText).filter(Boolean).join('\n\n')) }}><Icon name={speech.activeId ? speech.paused ? 'play' : 'pause' : 'speaker'} size={19} /></button>{speech.activeId && <button type="button" aria-label="Stop reading" title="Stop reading" onClick={speech.stop}><Icon name="stop" size={17} /></button>}{speech.loading && <span role="status">Preparing audio…</span>}</div>}</article>)}
      {!messages.length && <div className="mobile-chat-empty"><Icon name="chats" size={30} /><h2>{supported ? 'Ready for your next thought' : 'This chat is in the terminal'}</h2><p>{supported ? 'Messages will appear here as your agent writes its conversation history.' : 'Open the live terminal to read the conversation or respond to a CLI prompt.'}</p><button onClick={() => { speech.stop(); setMode('terminal') }}>Open terminal<Icon name="arrow" size={15} /></button></div>}
      {!!activity.length && <details className="mobile-tool-activity" aria-label="Recent tool activity"><summary>Recent activity</summary>{activity.map(item => <div key={item.id}><Icon name={item.status === 'running' ? 'terminal' : item.status === 'failed' ? 'bell' : 'history'} size={14} /><span>{item.name}</span><small>{item.status === 'running' && !running ? 'Interrupted' : item.status}{item.at && ` · ${new Date(item.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}</small></div>)}</details>}
      {prompt && <TerminalPrompt prompt={prompt} answering={answering} onAnswer={choice => void answer(choice)} onOpenTerminal={() => { speech.stop(); setMode('terminal') }} />}
      {session.activity === 'working' && <p className="mobile-agent-working"><i />Agent is working on {state.here || placeName(session, state.computers, 'your PC')}…</p>}
    </div>{showJump && <button className="mobile-jump-latest" onClick={jumpToLatest}><Icon name="down" size={16} />Jump to latest</button>}</div>}
    {mode === 'messages' && <BackgroundWork agents={background.agents} commands={background.commands} now={now} />}
    {!session.open && session.stillOn ? <div className="mobile-resume"><span>{starting.error || `Closed here. Still running, open on ${session.stillOn.join(', ')}.`}</span><button disabled={!state.connected || starting.busy} onClick={() => void starting.resume(session)}>Open here</button><button disabled={!state.connected} onClick={() => void mobileApi(`/sessions/${session.id}/close`, { everywhere: true }).catch(problem => setError(problem instanceof Error ? problem.message : String(problem)))}>End everywhere</button></div>
      : !running && <div className="mobile-resume"><span>{starting.error || 'This conversation is saved.'}</span><button disabled={!state.connected || starting.busy} onClick={() => void starting.resume(session)}>{starting.busy ? 'Getting ready…' : 'Resume chat'}</button></div>}
    {starting.question}
    {speech.error && <p className="mobile-error" role="alert">{speech.error}</p>}
    {error && <p className="mobile-error" role="alert">{error}</p>}
    <Composer key={session.id} id={session.id} connected={state.connected} running={running} active={active} />
  </>
}

export default function MobileApp() {
  const installation = useInstall()
  const [resultsHeader, setResultsHeader] = useState<HTMLDivElement | null>(null)
  const { view, history, before } = useMobileNavigation()
  const state = useMobile(), [query, setQuery] = useState(''), [creating, setCreating] = useState(() => location.hash === '#new')
  const [closing, setClosing] = useState(false), [closeError, setCloseError] = useState('')
  const [refreshing, setRefreshing] = useState(false), refreshTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(refreshTimer.current), [])
  function refreshPage() {
    if (refreshTimer.current !== undefined) return
    setRefreshing(true)
    void reconnectMobile()
    refreshTimer.current = window.setTimeout(() => { setRefreshing(false); refreshTimer.current = undefined }, 500)
  }
  useEffect(() => {
    document.title = 'Bruny Mobile'; document.documentElement.dataset.makTheme = 'dark'
    const manifest = document.createElement('link'); manifest.rel = 'manifest'; manifest.href = '/mobile/manifest.webmanifest'; document.head.append(manifest)
    const icon = document.createElement('link'); icon.rel = 'apple-touch-icon'; icon.href = '/assets/bruny-mobile-192.png'; document.head.append(icon)
    const theme = document.createElement('meta'); theme.name = 'theme-color'; theme.content = '#1b1330'; document.head.append(theme)
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]'), previousViewport = viewport?.content
    if (viewport) viewport.content = 'width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content'
    // Keep the composer above iOS/Android keyboards without changing desktop geometry.
    const resize = () => document.documentElement.style.setProperty('--mobile-height', `${window.visualViewport?.height || innerHeight}px`)
    resize(); window.visualViewport?.addEventListener('resize', resize); window.addEventListener('resize', resize)
    void startMobile()
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/mobile/sw.js', { scope: '/mobile/' }).catch(() => {})
    return () => { manifest.remove(); icon.remove(); theme.remove(); if (viewport && previousViewport) viewport.content = previousViewport; window.visualViewport?.removeEventListener('resize', resize); window.removeEventListener('resize', resize); document.documentElement.style.removeProperty('--mobile-height') }
  }, [])
  const session = state.sessions.find(item => item.id === state.selectedId)
  useEffect(() => { if (state.ready && state.authenticated && view === 'chat' && !session) setMobileView('list') }, [state.ready, state.authenticated, view, session])
  useEffect(() => state.authenticated ? installMobileBack() : undefined, [state.authenticated])
  function open(id: string) { selectMobileChat(id); setCloseError(''); setMobileView('chat') }
  useEffect(() => { if (!state.connected) return; const timer = window.setTimeout(() => void loadTerminal().catch(() => {}), 3000); return () => clearTimeout(timer) }, [state.connected])
  const [placing, setPlacing] = useState<{ group: string; cwd: string } | null>(null)
  const [adding, setAdding] = useState<string | null>(null), starting = useStartChat(open)
  const openRef = useRef(open)
  useEffect(() => { openRef.current = open })
  // A tapped notification opens its chat: a new window by its address, an open one by message.
  useEffect(() => {
    const chat = new URLSearchParams(location.hash.slice(1)).get('chat')
    if (chat) { window.history.replaceState(null, '', location.pathname); openRef.current(chat) }
    // The shortcuts of the installed app.
    if (['#new', '#workspace'].includes(location.hash)) { const page = location.hash; window.history.replaceState(null, '', location.pathname); if (page === '#workspace') setMobileView('results') }
    const message = (event: MessageEvent) => { if (event.data?.type === 'open-chat' && typeof event.data.chat === 'string') openRef.current(event.data.chat) }
    navigator.serviceWorker?.addEventListener('message', message)
    return () => navigator.serviceWorker?.removeEventListener('message', message)
  }, [])
  // The service skips a notification for the chat a visible phone shows.
  const viewingId = view === 'chat' ? session?.id ?? null : null
  useEffect(() => {
    const report = () => mobileEvent({ type: 'viewing', id: document.visibilityState === 'visible' ? viewingId : null })
    report()
    document.addEventListener('visibilitychange', report)
    const off = onMobileEvent(event => { if (event.type === 'connected') report() })
    return () => { document.removeEventListener('visibilitychange', report); off() }
  }, [viewingId])
  const usage = useLimits(view === 'settings' || view === 'list' && !history)
  // Closed here while another device still has it open: it goes on there, and this says so.
  const [closedId, setClosedId] = useState(''), left = state.sessions.find(item => item.id === closedId && !item.open && item.stillOn)
  const endEverywhere = (id: string) => mobileApi(`/sessions/${id}/close`, { everywhere: true }).then(() => setClosedId(''), problem => setCloseError(problem instanceof Error ? problem.message : String(problem)))
  async function closeChat() {
    if (!session || closing || !state.connected) return
    if (!window.confirm(`Close "${session.name}"? It is closed on this phone and keeps running if it is still open on another device. The conversation stays in History.`)) return
    setClosing(true); setCloseError('')
    try { await mobileApi(`/sessions/${session.id}/close`, {}); setClosedId(session.id); setMobileView('list') }
    catch (err) { setCloseError(err instanceof Error ? err.message : String(err)) }
    finally { setClosing(false) }
  }
  if (!state.ready) return <div className="mobile-app mobile-loading"><Nose size={52} /><p>Connecting to Bruny…</p></div>
  if (!state.authenticated) return <div className="mobile-app"><Connect /></div>
  const items = [...state.sessions].filter(item => (history || item.open) && `${item.name} ${item.agent}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => Number(b.pinned) - Number(a.pinned) || (history ? b.updatedAt.localeCompare(a.updatedAt) : a.tabOrder - b.tabOrder))
  const card = (item: ChatSession) => <button className={`mobile-chat-card ${item.activity === 'working' ? 'working' : ''}`} key={item.id} onClick={() => open(item.id)} style={{ '--chat-color': item.tabColor || state.agents.find(agent => agent.id === item.agent)?.color || '#d7aabd' } as React.CSSProperties}><span className="mobile-agent-icon"><AgentLogo agent={item.agent} size={24} />{item.unread && <i />}</span><span className="mobile-card-copy"><strong>{item.name}{item.pinned && <Icon name="pin" size={12} />}</strong><small><span className={`mobile-state ${item.status !== 'running' ? 'ended' : item.activity || ''}`}>{chatActivityLabel(item)}</span>{state.agents.find(agent => agent.id === item.agent)?.label || item.agent}{item.remote && !state.here && ` · ${placeName(item, state.computers)}`}</small>{item.preview && <p>{item.preview}</p>}</span><Icon name="arrow" size={15} /></button>
  const several = (state.accounts || []).filter(item => item.agent === state.defaultAgent).length > 1
  const placingTitle = state.computers?.length ? 'Where should it run?' : 'Which account?'
  const addTo = (group: string, cwd: string, location?: string, account?: string) => { setAdding(group); return starting.create({ ...(location && { location }), ...(account && { account }), quick: true, group, cwd }, cwd).finally(() => { setAdding(null); setPlacing(null) }) }
  // Open chats sit under their project, as on the PC. A search or History is one plain list.
  const list = history || query ? items.map(card) : groupedChats(items, state.projectColors).map(group => !group.name ? group.items.map(card)
    : <section key={`${group.pinned}:${group.name}:${group.items[0].id}`} className="mobile-project" aria-label={group.name} style={{ '--project-color': groupColor(group.name, state.projectColors) } as React.CSSProperties}>
      <header><i /><strong>{group.name}</strong><button className="mobile-icon" aria-label={`New chat in ${group.name}`} disabled={!state.connected || starting.busy} onClick={() => state.computers?.length || several ? setPlacing({ group: group.name!, cwd: group.items[0].cwd }) : void addTo(group.name!, group.items[0].cwd)}>{adding === group.name ? <span className="mobile-spinner" aria-label="Starting" /> : <Icon name="plus" size={18} />}</button></header>
      {group.items.map(card)}</section>)
  const tab = (label: string, text: string, icon: string, active: boolean, action: () => void) => <button className={active ? 'active' : ''} aria-label={label} aria-current={active ? 'page' : undefined} onClick={action}><Icon name={icon} size={21} /><span>{text}</span></button>
  const title = view === 'chat' && session ? session.name : view === 'king' ? 'King' : view === 'results' ? 'Workspace' : view === 'settings' ? 'Settings' : history ? 'History' : 'Chats'
  return <div className="mobile-app"><header className={`mobile-header ${view === 'chat' || view === 'king' ? 'mobile-header-chat' : ''}`}>
    {(view === 'chat' || view === 'king') && <button className="mobile-icon" aria-label="Back to chats" onClick={() => setMobileView('list')}><Icon name="back" /></button>}
    {view === 'settings' && (before === 'chat' || before === 'king') && <button className="mobile-icon" aria-label="Leave settings" onClick={closeMobileSettings}><Icon name="back" /></button>}
    <button className={`mobile-nose-refresh ${refreshing ? 'refreshing' : ''}`} aria-label="Reconnect" title="Reconnect without leaving this page" onClick={refreshPage} disabled={refreshing}><span className={`mobile-connection-logo ${state.connected ? 'online' : ''}`} role="status" aria-label={state.connected ? 'Connected to your computer' : 'Reconnecting · your agents keep working'} title={state.connected ? 'Connected to your computer' : 'Reconnecting · your agents keep working'}><Nose size={26} /></span></button>
    <div className="mobile-header-title" ref={setResultsHeader} id={view === 'results' ? 'mobile-results-header' : undefined}>{view !== 'results' && <h1>{title}</h1>}{view === 'list' && <span className="mobile-header-count" aria-label={`${items.length} ${items.length === 1 ? 'chat' : 'chats'}`}>· {items.length}</span>}</div>
    {view === 'chat' && session?.open && <button className="mobile-icon" aria-label="Close chat" title="Close chat" disabled={!state.connected || closing} onClick={() => void closeChat()}><Icon name="trash" size={19} /></button>}
    {view === 'chat' && <button className="mobile-icon" aria-label="Results" title="Workspace" onClick={() => setMobileView('results')}><Icon name="workspace" size={19} /></button>}
    {view === 'chat' && <button className="mobile-icon" aria-label="Phone settings" title="Phone settings" onClick={openMobileSettings}><Icon name="settings" size={19} /></button>}
  </header>
    {installation.available && !installation.dismissed && <aside className="mobile-install" aria-label="Install Bruny"><div><strong>Keep Bruny on your phone</strong><p>Add Bruny to your Home Screen and open it as an app.</p></div><button onClick={() => void installation.install()} disabled={installation.busy}>Install</button><button className="mobile-icon" aria-label="Not now" title="Not now" onClick={installation.dismiss}><Icon name="close" size={17} /></button></aside>}
    {installation.error && <p className="mobile-error" role="alert">{installation.error}</p>}
    {!state.connected && <div className="mobile-offline" role="status"><span>{state.error || 'Reconnecting… Keep Tailscale connected and your computer awake.'}</span></div>}
    {closeError && <div className="mobile-error" role="alert">{closeError}<button className="mobile-icon" aria-label="Dismiss close error" onClick={() => setCloseError('')}><Icon name="close" size={15} /></button></div>}
    {left && view === 'list' && <div className="mobile-left" role="status"><span><strong>{left.name}</strong> keeps running: still open on {left.stillOn!.join(', ')}.</span><button onClick={() => void endEverywhere(left.id)}>End everywhere</button><button className="mobile-icon" aria-label="Dismiss" onClick={() => setClosedId('')}><Icon name="close" size={15} /></button></div>}
    <div className="mobile-view-host"><div className="mobile-persistent-view" aria-hidden={view !== 'results'} inert={view !== 'results'}><Results header={view === 'results' ? resultsHeader : null} active={view === 'results'} /></div>{session && <div className="mobile-persistent-view" aria-hidden={view !== 'chat'} inert={view !== 'chat'}><Conversation key={session.id} session={session} active={view === 'chat'} /></div>}{view === 'king' && <KingView openLink={link => { if (link.kind === 'chat') open(link.id); else { selectMobileWorkspace(link.id, link.step); setMobileView('results') } }} />}{view === 'list' && <main className="mobile-chat-list"><label className="mobile-search"><Icon name="search" size={17} /><input aria-label="Find a chat" placeholder="Find a conversation…" value={query} onChange={event => setQuery(event.target.value)} /></label>{!history && !query && <LimitsStrip usage={usage} open={openMobileSettings} />}{!history && !query && <KingCard open={() => setMobileView('king')} />}<div className="mobile-chat-cards">{list}{!items.length && <p className="mobile-list-empty">{query ? 'No matching chats.' : 'Open a chat to give your next idea a place.'}</p>}</div><p className="mobile-list-foot">A thought on your phone.<br />A task on your computers.</p></main>}{view === 'settings' && <main className="mobile-settings" aria-label="Phone settings">
      <section className="mobile-settings-card"><h2>{state.device?.name || 'This phone'}</h2>{state.here ? <p>Connected to {state.here}, which stays on. Its chats are here whether your PC is on or off.</p> : <p>Your PC starts the chats and keeps them in sync. Switching views here leaves your desktop view alone.</p>}{installation.installed ? <p>Bruny is installed on this phone.</p> : installation.available ? <button onClick={() => void installation.install()} disabled={installation.busy}>Install Bruny</button> : <p>To add Bruny to your Home Screen, open your browser’s menu and choose Install app or Add to Home Screen. On iPhone, use Safari’s Share menu.</p>}</section>
      <Limits usage={usage} /><NotificationSettings disabled={!state.connected} /><ReadingVoiceSettings /><DictationSettings info={state.dictation} onChange={chooseMobileDictation} disabled={!state.connected} />
      <button className="mobile-settings-disconnect" onClick={() => { if (window.confirm('Disconnect this phone from Bruny?')) void disconnectMobile() }}>Disconnect this phone</button></main>}</div>
    {starting.error && <div className="mobile-error" role="alert">{starting.error}<button className="mobile-icon" aria-label="Dismiss start error" onClick={() => starting.setError('')}><Icon name="close" size={15} /></button></div>}
    {starting.question}
    {placing && !starting.question && <div className="mobile-modal-backdrop"><section className="mobile-modal" role="dialog" aria-modal="true" aria-label={placingTitle}><header><h2>{placingTitle}</h2><button type="button" className="mobile-icon" aria-label="Close question" onClick={() => setPlacing(null)}><Icon name="close" /></button></header>
      <PlacePicker cwd={placing.cwd} busy={starting.busy} start={(location, account) => void addTo(placing.group, placing.cwd, location, account)} cancel={() => setPlacing(null)} /></section></div>}
    {view !== 'chat' && view !== 'king' && <nav className="mobile-main-nav" aria-label="Mobile sections">{tab('Chats', 'Chats', 'chats', view === 'list' && !history, () => { setMobileHistory(false); setMobileView(session ? 'chat' : 'list') })}{tab('History', 'History', 'history', view === 'list' && history, () => { setMobileHistory(true); setMobileView('list') })}
      <button className="mobile-nav-new" aria-label="New chat" title="New chat" onClick={() => setCreating(true)} disabled={!state.connected}><Icon name="plus" size={24} /></button>
      {tab('Results', 'Workspace', 'workspace', view === 'results', () => setMobileView('results'))}{tab('Phone settings', 'Settings', 'settings', view === 'settings', view === 'settings' ? closeMobileSettings : openMobileSettings)}</nav>}
    {creating && <NewChat close={() => setCreating(false)} opened={open} />}
  </div>
}
