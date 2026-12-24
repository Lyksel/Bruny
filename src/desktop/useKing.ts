import { useCallback, useEffect, useState } from 'react'
import { api, reportError, useDesktop } from './client'
import { modelLabel } from './chatModel'
import type { AgentId } from './types'

export const kingAgents: AgentId[] = ['codex', 'claude', 'antigravity']
export interface KingModel { id: string; name: string }
// Kept while the window is open, so the picker does not load the same list twice.
const lists = new Map<AgentId, KingModel[]>()

/** Who answers as King: the agent, its model and its reasoning, with one function to change them. */
export function useKing() {
  const { agents, settings, coordinatorAgent } = useDesktop()
  const agent = settings.coordinatorAgent || coordinatorAgent || 'codex'
  const model = settings.coordinatorModels?.[agent] || null
  const change = (values: { coordinatorAgent?: AgentId; coordinatorEffort?: 'medium' | 'high'; coordinatorModels?: Partial<Record<AgentId, string>> }) => { api('/settings', values).catch(reportError) }
  return {
    agent, model, effort: settings.coordinatorEffort || 'medium',
    agents: agents.filter(item => kingAgents.includes(item.id)), info: agents.find(item => item.id === agent),
    modelName: model ? lists.get(agent)?.find(item => item.id === model)?.name || modelLabel(model) : null,
    chooseAgent: (value: AgentId) => change({ coordinatorAgent: value }),
    chooseModel: (value: string | null) => {
      const models = { ...settings.coordinatorModels }
      if (value) models[agent] = value; else delete models[agent]
      change({ coordinatorModels: models })
    },
    chooseEffort: (value: 'medium' | 'high') => change({ coordinatorEffort: value }),
  }
}

/** The models an agent offers, as its own CLI lists them. */
export function useKingModels(agent: AgentId, available: boolean) {
  const [read, setRead] = useState<{ agent: AgentId; models?: KingModel[]; error?: string } | null>(null)
  const load = useCallback((fresh = false) => api<{ models: KingModel[] }>(`/coordinator/models?agent=${agent}${fresh ? '&fresh=1' : ''}`)
    .then(({ models }) => { lists.set(agent, models); setRead({ agent, models }) }, error => setRead({ agent, error: error instanceof Error ? error.message : String(error) })), [agent])
  useEffect(() => { if (available && !lists.has(agent)) void load() }, [agent, available, load])
  const current = read?.agent === agent ? read : null
  return { models: lists.get(agent) || current?.models || null, error: current?.error || '', retry: () => { setRead(null); void load(true) } }
}
