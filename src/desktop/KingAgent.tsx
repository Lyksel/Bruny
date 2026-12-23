import { api, reportError, useDesktop } from './client'
import type { AgentId } from './types'

const kingAgents: AgentId[] = ['codex', 'claude', 'antigravity']
/** Which agent answers as King: one of those that can, with its own sign-in. */
export default function KingAgent({ label, disabled }: { label: string; disabled?: boolean }) {
  const { agents, settings, coordinatorAgent } = useDesktop(), value = settings.coordinatorAgent || coordinatorAgent || 'codex'
  return <label>{label}<select aria-label="Agent for King" disabled={disabled} value={value} onChange={event => api('/settings', { coordinatorAgent: event.target.value }).catch(reportError)}>
    {agents.filter(item => kingAgents.includes(item.id)).map(item => <option key={item.id} value={item.id} disabled={!item.available && item.id !== value}>{item.label}{item.available ? '' : ' · not installed'}</option>)}
  </select></label>
}
