import { useEffect, useRef } from 'react'
import { AgentLogo, Icon } from './Icons'
import { useKing, useKingModels } from './useKing'

/** Names the agent and model that answer, and opens the choice. */
export function KingModelButton({ open, visible, toggle }: { open: boolean; visible: boolean; toggle: () => void }) {
  const { agent, model, info, modelName } = useKing()
  // The list turns the saved ID into its proper name.
  useKingModels(agent, visible && !!model && !!info?.available)
  return <button type="button" className="king-model-button" aria-expanded={open} aria-haspopup="dialog" aria-label={`Agent and model: ${info?.label || 'none'}, ${modelName || 'default model'}`} title="Choose who answers as King" onClick={toggle}>
    {info && <AgentLogo agent={info.id} size={15} />}<span>{modelName || info?.label || 'Agent'}</span><Icon name="down" size={12} />
  </button>
}

/** Agent, model and reasoning behind King. Native radio buttons bring the arrow keys along. */
export function KingModelSheet({ close }: { close: () => void }) {
  const king = useKing(), { models, error, retry } = useKingModels(king.agent, !!king.info?.available)
  const sheet = useRef<HTMLDivElement>(null), label = king.info?.label || 'the agent'
  useEffect(() => { sheet.current?.querySelector<HTMLInputElement>('input:checked')?.focus() }, [])
  // A model that the agent no longer lists stays visible while it is the choice.
  const listed = !king.model || models?.some(item => item.id === king.model) ? models || [] : [{ id: king.model, name: king.modelName || king.model }, ...models || []]
  const ownReasoning = king.agent === 'antigravity' && !!king.model
  return <div ref={sheet} className="king-sheet" role="dialog" aria-label="Agent and model">
    <header><strong>Who answers as King?</strong><button type="button" className="desk-icon" aria-label="Close agent and model" onClick={close}><Icon name="close" size={15} /></button></header>
    <fieldset className="king-agents"><legend>Agent</legend>{king.agents.map(item => <label key={item.id} style={{ '--agent-color': item.color } as React.CSSProperties} title={item.available ? item.label : `${item.label} is not installed`}>
      <input type="radio" name="king-agent" checked={item.id === king.agent} disabled={!item.available && item.id !== king.agent} onChange={() => king.chooseAgent(item.id)} />
      <AgentLogo agent={item.id} size={20} /><span>{item.label}{!item.available && <small>Not installed</small>}</span>
    </label>)}</fieldset>
    <fieldset className="king-models"><legend>Model</legend>
      <label><input type="radio" name="king-model" checked={!king.model} onChange={() => king.chooseModel(null)} /><span>Default<small>Set in {label}</small></span></label>
      {listed.map(item => <label key={item.id} title={item.id}><input type="radio" name="king-model" checked={item.id === king.model} onChange={() => king.chooseModel(item.id)} /><span>{item.name}</span></label>)}
      {king.info?.available && !models && !error && <p role="status">Loading models…</p>}
      {error && <p role="alert">{error}<button type="button" onClick={retry}>Try again</button></p>}
    </fieldset>
    <fieldset className="king-effort" disabled={ownReasoning}><legend>Reasoning</legend>{(['medium', 'high'] as const).map(value => <label key={value}><input type="radio" name="king-effort" checked={!ownReasoning && value === king.effort} onChange={() => king.chooseEffort(value)} /><span>{value === 'medium' ? 'Medium' : 'High'}</span></label>)}</fieldset>
    <p className="king-note">{ownReasoning ? 'This model sets its own reasoning. ' : ''}Applies from your next request, with your {label} sign-in and limits.</p>
  </div>
}
