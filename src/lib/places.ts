import type { AgentId, AgentInfo, ChatSession, Computer, ComputersInfo, OpenQuestion } from '../desktop/types'

export interface Place { id: string; name: string; problem: string | null; note: string }
/** This computer first, then the others, each with the reason why this agent cannot start there. */
export function places(info: ComputersInfo | null, agents: AgentInfo[], agent: string, here = 'This computer'): Place[] {
  const label = agents.find(item => item.id === agent)?.label || agent
  const local = agents.find(item => item.id === agent)
  return [
    { id: 'local', name: here, problem: local?.available ? null : local?.appOnly ? `Only the ${label} app is here. Its terminal program is missing.` : `${label} is not installed here.`, note: '' },
    ...(info?.computers || []).map(item => ({
      id: item.id, name: item.name,
      problem: !item.reachable ? item.error || 'Not reachable.' : !item.agents.includes(agent as AgentId) ? `${label} is not installed there.` : null,
      note: info?.repository === false ? 'This folder has no Git yet. Bruny can set it up, only on your computers.' : item.continues ? 'Keeps running while this computer is off. Work comes back by itself.' : 'Work comes back after each turn. Keep this computer on while it runs there.',
    })),
  ]
}
/** Where a chat starts when nobody chose: the computer fixed for the project, the one from Settings, or here. */
export function usualPlace(info: ComputersInfo | null, list: Place[]) {
  const free = (id?: string) => list.find(item => item.id === id && !item.problem)
  return (free(info?.choice?.place) || info?.repository !== false && free(info?.defaultPlace) || free('local') || list.find(item => !item.problem) || list[0]).id
}
/** The name the person gave the computer a chat runs on. */
export const placeName = (session: ChatSession, computers: Computer[] | undefined, here = 'This computer') => !session.remote ? here : computers?.find(item => item.host.toLowerCase() === session.remote!.host.toLowerCase() && item.user === session.remote!.user)?.name || session.remote.host
export const syncLabels: Record<string, string> = { syncing: 'Syncing…', synced: 'Synced', current: 'Synced', updated: 'Pulled', waiting: 'Sync waits', conflict: 'Conflict', blocked: 'Not synced', offline: 'Offline', error: 'Sync failed', 'other-branch': 'Other branch' }
export const when = (at: string | null) => at ? new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never'
export const questionTitles: Record<OpenQuestion['kind'], string> = { place: 'Start here instead?', parallel: 'Work on both?', uncommitted: 'Commit first?', overlap: 'Combine first?', conflict: 'Combine first?', stale: 'Work may be missing', setup: 'Set up sync' }
