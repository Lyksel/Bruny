import { useSyncExternalStore } from 'react'
import { mobileApi, onMobileEvent } from './client'
import type { KingQuestion } from '../desktop/types'

export interface KingLink { kind: 'chat' | 'card'; id: string; name: string; step?: number }
export interface KingExchange { id: string; text: string; result?: string; status: 'queued' | 'running' | 'completed' | 'failed' | 'interrupted'; at: string; images?: number; links: KingLink[] }
interface KingState { loaded: boolean; error: string; agent: string; exchanges: KingExchange[]; questions: KingQuestion[]; seen: string | null }

const SEEN = 'mrmak.mobile.king-seen'
let state: KingState = { loaded: false, error: '', agent: '', exchanges: [], questions: [], seen: localStorage.getItem(SEEN) }
const listeners = new Set<() => void>()
const update = (value: Partial<KingState>) => { state = { ...state, ...value }; listeners.forEach(listener => listener()) }
export const useKing = () => useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => state)

export const kingBusy = (exchanges: KingExchange[]) => exchanges.some(item => item.status === 'running' || item.status === 'queued')
export const lastAnswer = (exchanges: KingExchange[]) => [...exchanges].reverse().find(item => item.result)
/** The newest answer has been on the screen. */
export function kingSeen() {
  const id = lastAnswer(state.exchanges)?.id
  if (!id || id === state.seen) return
  localStorage.setItem(SEEN, id); update({ seen: id })
}

let loading = false, again = false
/** Reads the conversation. Signals that arrive meanwhile lead to one more read, not to one each. */
export async function loadKing() {
  if (loading) { again = true; return }
  loading = true
  try {
    do {
      again = false
      const { agent, exchanges, questions } = await mobileApi<Pick<KingState, 'agent' | 'exchanges' | 'questions'>>('/king')
      const first = !state.loaded
      update({ agent, exchanges, questions: questions || [], loaded: true, error: '' })
      // Answers from before this phone knew King are not news.
      if (first && !state.seen) kingSeen()
    } while (again)
  } catch (error) { update({ error: error instanceof Error ? error.message : String(error) }) }
  finally { loading = false }
}
/** Hands King a message. The answer arrives later, also after the phone was locked. */
export async function askKing(message: { requestId: string; text: string; images: string[]; selectedId?: string }) {
  const accepted = await mobileApi<KingExchange>('/king', message)
  if (!state.exchanges.some(item => item.id === accepted.id)) update({ exchanges: [...state.exchanges, accepted] })
}
/** Yes or no to what King asks before he ends or removes something. */
export async function answerKing(id: string, yes: boolean) { try { await mobileApi('/king/answer', { id, yes }) } finally { void loadKing() } }
onMobileEvent(event => { if (event.type === 'connected' || event.type === 'king') void loadKing() })
