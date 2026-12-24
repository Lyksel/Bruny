import { useKing } from './useKing'
import type { AgentId } from './types'

/** Settings: which agent answers as King. Its model is chosen in King itself. */
export default function KingAgent({ label, disabled }: { label: string; disabled?: boolean }) {
  const { agent, agents, chooseAgent } = useKing()
  return <label>{label}<select aria-label="Agent for King" disabled={disabled} value={agent} onChange={event => chooseAgent(event.target.value as AgentId)}>
    {agents.map(item => <option key={item.id} value={item.id} disabled={!item.available && item.id !== agent}>{item.label}{item.available ? '' : ' · not installed'}</option>)}
  </select></label>
}
