import { useRef, useSyncExternalStore } from 'react'
import type { DesktopState, OpenQuestion, Preview, ServiceEvent, SettingsPage } from './types'
import { anySignal } from '../lib/abort'

const params = new URLSearchParams(window.location.search)
export const isDesktop = params.get('desktop') === '1'
export const surface = params.get('surface') === 'chats' ? 'chats' : 'workspace'
export const clientId = crypto.randomUUID()
const native = window as Window & { __MRMAK_BOOTSTRAP_TOKEN__?: string }
let token = native.__MRMAK_BOOTSTRAP_TOKEN__ || params.get('token') || ''
delete native.__MRMAK_BOOTSTRAP_TOKEN__
// Remove credentials left by older versions. Authentication now stays in memory.
sessionStorage.removeItem('mrmak.token')
if (isDesktop && token) {
  params.delete('token')
  history.replaceState(null, '', `${location.pathname}?${params}${location.hash}`)
}
const listeners = new Set<() => void>()
const events = new Set<(event: ServiceEvent) => void>()
let state: DesktopState = {
  ready: false, connected: false, error: null, repo: '', contentBase: '', agents: [], accounts: [], sessions: [], selectedId: null, notices: [],
  settings: { defaultAgent: 'codex', defaultBypass: false }, coordinator: 'idle', voice: { configured: false, owner: null }, operations: [], kingQuestions: [], preview: null, voiceHistory: [],
  view: surface === 'chats' ? 'chat' : 'workspace', settingsPage: null, onTop: false,
}
let socket: WebSocket | null = null
let started = false
let reconnectTimer = 0
const update = (values: Partial<DesktopState>) => { state = { ...state, ...values }; listeners.forEach(listener => listener()) }
export const desktopState = () => state
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const useDesktop = () => useSyncExternalStore(subscribe, desktopState)
const sameFields = (a: unknown, b: unknown) => {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b)) return false
  const left = Object.entries(a), right = b as Record<string, unknown>
  return left.length === Object.keys(b).length && left.every(([key, value]) => Object.is(value, right[key]))
}
/** Only the part a component shows. It is drawn again when that part changes, not on every event of every chat. */
export function useDesktopPart<T>(pick: (state: DesktopState) => T): T {
  const last = useRef<{ value: T } | null>(null)
  // The previous object is returned while its fields are the same, as useSyncExternalStore requires.
  return useSyncExternalStore(subscribe, () => {
    const value = pick(state)
    if (!last.current || !sameFields(last.current.value, value)) last.current = { value }
    return last.current.value
  })
}
export const onServiceEvent = (listener: (event: ServiceEvent) => void) => { events.add(listener); return () => { events.delete(listener) } }
export const setPreview = (preview: Preview | null) => update({ preview })
export const dismissError = () => update({ error: null })
export const reportError = (error: unknown) => update({ error: error instanceof Error ? error.message : String(error) })
export const contentUrl = (relative: string) => isDesktop ? `${state.contentBase}${relative}` : relative

/** A refused request; `details` holds a question for the person, when there is one. */
export class ApiError extends Error {
  details?: OpenQuestion
  constructor(message: string, details?: OpenQuestion) { super(message); this.details = details }
}
export async function api<T>(path: string, data?: unknown, method?: string, options: { keepalive?: boolean } = {}): Promise<T> {
  // The browser only says "Failed to fetch" when the service itself does not answer.
  const response = await fetch(`/api${path}`, {
    ...options,
    method: method || (data === undefined ? 'GET' : 'POST'),
    headers: { Authorization: `Bearer ${token}`, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data),
  }).catch(() => { throw new Error('Bruny does not answer on this computer. If this stays, quit Bruny and start it again. Chats on your other computers keep running.') })
  const value = await response.json()
  if (!response.ok) throw new ApiError(value.error || `Request failed (${response.status})`, value.details)
  return value as T
}
export function pickFiles(): Promise<string[]> {
  const requestId = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    const cleanup = () => { window.removeEventListener('mrmak-picked-files', picked); window.removeEventListener('pagehide', closed) }
    const picked = (event: Event) => {
      const detail = (event as CustomEvent<{ requestId: string; paths: string[] }>).detail
      if (detail?.requestId !== requestId) return
      cleanup(); resolve(detail.paths)
    }
    const closed = () => { cleanup(); reject(new Error('The file picker window was closed.')) }
    window.addEventListener('mrmak-picked-files', picked)
    window.addEventListener('pagehide', closed)
    api('/files/pick', { requestId }).catch(error => { cleanup(); reject(error) })
  })
}
export async function uploadImage(file: File): Promise<{ path: string; name: string }> {
  const response = await fetch('/api/attachments', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name || 'Screenshot.png') }, body: file })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || 'Image could not be saved')
  return value
}
export async function uploadFile(file: File, folder: string): Promise<{ path: string; name: string; renamed: boolean }> {
  const response = await fetch(`/api/files/import?folder=${encodeURIComponent(folder)}&name=${encodeURIComponent(file.name)}`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: file,
  })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || 'File could not be copied')
  return value
}
export async function uploadCardImage(entityId: string, step: number, file: File): Promise<{ image: string }> {
  const response = await fetch(`/api/workspace/cards/${encodeURIComponent(entityId)}/${step}/images?name=${encodeURIComponent(file.name)}`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: file,
  })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || 'The image could not be added.')
  return value
}
export function sendEvent(value: unknown) {
  if (socket?.readyState !== WebSocket.OPEN) return false
  socket.send(JSON.stringify(value)); return true
}
export function selectChat(id: string) {
  update({ selectedId: id }); sendEvent({ type: 'selected', id })
  localStorage.setItem('mrmak.selectedChat', id)
}
// The Chats window shows Workspace itself; the second window is only for people who want both side by side.
let routeRestored = false
const restoreRoute = () => {
  const route = state.settings.workspaceRoute
  if (!routeRestored && !location.hash && route?.startsWith('#/')) history.replaceState(null, '', location.pathname + location.search + route)
  routeRestored = true
}
export function showView(view: 'chat' | 'workspace') {
  if (surface !== 'chats') { if (view === 'chat') void windowAction('chats'); return }
  if (view === state.view && !state.settingsPage) return
  if (view === 'workspace') restoreRoute()
  update({ view, settingsPage: null })
}
/** Settings is a view of its own over the chat or Workspace; null returns to what was open before. */
export const openSettings = (settingsPage: SettingsPage | null) => update({ settingsPage })
export const keepOnTop = (onTop: boolean) => { update({ onTop }); void windowAction('chats', 'pin', onTop) }
export const windowAction = (window: 'workspace' | 'chats', action = 'show', value?: boolean) => api('/window', { window, action, value }).catch(reportError)

export async function startDesktop() {
  if (started) return
  started = true
  try {
    const initial = await api<DesktopState>('/bootstrap')
    const selected = localStorage.getItem('mrmak.selectedChat')
    update({ settings: initial.settings })
    if (surface === 'workspace') restoreRoute()
    update({ ...initial, ready: true, error: null, selectedId: initial.sessions.some(item => item.id === selected) ? selected : initial.selectedId })
    connect()
  } catch (error) { started = false; reportError(error) }
}
function connect() {
  socket = new WebSocket(`${location.origin.replace('http:', 'ws:')}/events`)
  socket.onopen = () => socket?.send(JSON.stringify({ type: 'auth', token, clientId, surface }))
  socket.onmessage = ({ data }) => {
    const event = JSON.parse(data) as ServiceEvent
    // A new version took over: its interface has to match, and this window keeps its address.
    if (event.type === 'connected' && event.instance && state.instance && event.instance !== state.instance) { location.reload(); return }
    if (event.type === 'updates' && event.updates) update({ updates: event.updates })
    if (event.type === 'connected') update({ connected: true, sessions: event.sessions || state.sessions, selectedId: event.selectedId ?? state.selectedId, coordinator: event.state || state.coordinator, error: null })
    if (event.type === 'selection') update({ selectedId: event.selectedId || null })
    if (event.type === 'session' && event.session) {
      const next = event.session
      update({ sessions: state.sessions.some(item => item.id === next.id) ? state.sessions.map(item => item.id === next.id ? next : item) : [...state.sessions, next] })
    }
    if (event.type === 'removed') {
      const sessions = state.sessions.filter(item => item.id !== event.id)
      update({ sessions, selectedId: state.selectedId === event.id ? sessions[0]?.id || null : state.selectedId })
    }
    if (event.type === 'service-error') reportError(event.error || 'Connection error')
    if (event.type === 'coordinator-state') update({ coordinator: event.state || 'idle' })
    if (event.type === 'king-questions') update({ kingQuestions: event.questions || [] })
    if (event.type === 'coordinator-result' && event.operation) {
      const operation = event.operation
      update({ operations: [...state.operations.filter(item => item.id !== operation.id), operation].slice(-50) })
    }
    if (event.type === 'settings' && event.settings) update({ settings: event.settings })
    if (event.type === 'agents' && event.agents) update({ agents: event.agents })
    if (event.type === 'accounts' && event.accounts) update({ accounts: event.accounts })
    if (event.type === 'remote' && event.remote) update({ remote: event.remote })
    if (event.type === 'notice' && event.notice) update({ notices: [...state.notices, event.notice].slice(-100) })
    if (event.type === 'voice-owner') update({ voice: { ...state.voice, owner: event.owner || null } })
    if (event.type === 'navigate') {
      if (event.sessionId) { selectChat(event.sessionId); if (surface === 'chats') showView('chat') }
      if (event.window === 'workspace') {
        if (event.route !== undefined) { routeRestored = true; setPreview(null); location.hash = event.route || '' }
        if (surface === 'chats') showView('workspace'); else openSettings(null)
        if (event.preview) setPreview(event.preview)
      }
    }
    // The app shell reports a drag or a move to the trash to the second window only; it passes the result on.
    if (event.type === 'native-result' && surface === 'chats' && ['mrmak-native-drag-result', 'mrmak-recycle-result'].includes(event.name || '')) window.dispatchEvent(new CustomEvent(event.name!, { detail: event.detail }))
    if (event.type === 'workspace-changed') window.dispatchEvent(new Event('mrmak-workspace-changed'))
    events.forEach(listener => listener(event))
  }
  socket.onclose = () => {
    update({ connected: false })
    clearTimeout(reconnectTimer)
    reconnectTimer = window.setTimeout(connect, 1500)
    events.forEach(listener => listener({ type: 'disconnected' }))
  }
  socket.onerror = () => socket?.close()
}

if (isDesktop && surface === 'workspace') for (const name of ['mrmak-native-drag-result', 'mrmak-recycle-result']) {
  window.addEventListener(name, event => { api('/native/result', { name, detail: (event as CustomEvent).detail }).catch(() => {}) })
}

// Exposing a capability through a DOM attribute would give report pages access to it.
// It lives only in this UI origin, which is separate from the report server.
window.addEventListener('pagehide', () => { token = ''; socket?.close(); clearTimeout(reconnectTimer) })

export async function transcribeDesktopAudio(recording: import('../mobile/voice-drafts').VoiceDraft, signal: AbortSignal): Promise<{ text: string }> {
  const response = await fetch('/api/transcribe', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': recording.audio.type, 'X-Transcription-Id': recording.id }, body: recording.audio, signal: anySignal([signal, AbortSignal.timeout(270000)]) })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Could not transcribe this recording.')
  return result
}
export async function speakDesktopText(sessionId: string, voice: string, text: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(`/api/sessions/${sessionId}/speak`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ voice, text }), signal })
  if (!response.ok) { const result = await response.json().catch(() => ({})); throw new Error(result.error || 'Speech generation failed.') }
  return response.arrayBuffer()
}
