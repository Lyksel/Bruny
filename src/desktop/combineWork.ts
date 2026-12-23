import { api, selectChat } from './client'
import type { ChatSession, OverlapQuestion } from './types'

/** Opens a local Claude chat whose task is to combine the work of both computers. */
export async function combineWithClaude(details: OverlapQuestion, cwd: string) {
  const session = await api<ChatSession>('/sessions', { agent: 'claude', cwd, name: `Combine work from ${details.host}`, initialPrompt: details.prompt, location: 'local', stale: true, allowParallel: true })
  selectChat(session.id)
}
