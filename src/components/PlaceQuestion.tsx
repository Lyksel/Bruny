import { useEffect, useRef, useState } from 'react'
import type { AccountInfo, AgentInfo, ComputersInfo } from '../desktop/types'
import { AgentLogo, Icon } from '../desktop/Icons'
import { places, usualPlace } from '../lib/places'
import { accountsOf, usualAccount } from '../lib/accounts'
import AccountChoice from './AccountChoice'

/** The short question of a project's plus. The usual computer and account are already chosen, so Enter starts. */
export default function PlaceQuestion({ info, agents, defaultAgent, accounts, here, busy, start, cancel }: { accounts?: AccountInfo[]; info: ComputersInfo | null; agents: AgentInfo[]; defaultAgent: string; here?: string; busy: boolean; start: (location: string, account?: string) => void; cancel: () => void }) {
  const [picked, setPicked] = useState(''), [chosen, setChosen] = useState(''), button = useRef<HTMLButtonElement>(null), ready = !!info
  const agent = agents.find(item => item.id === (info?.choice?.agent || defaultAgent)), list = places(info, agents, agent?.id || defaultAgent, here)
  const free = (id?: string) => list.find(item => item.id === id && !item.problem)
  const place = free(picked) || free(info?.choice?.place) || free(info?.defaultPlace) || free(usualPlace(info, list))
  // Another computer has its own sign-in.
  const mine = place?.id === 'local' && agent ? accountsOf(accounts || info?.accounts, agent.id) : [], several = mine.length > 1
  const account = several ? mine.find(item => item.id === chosen)?.id || usualAccount(mine, agent!.id, info, defaultAgent) : undefined
  useEffect(() => { if (ready) button.current?.focus() }, [ready])
  return <form className="open-question place-question" onSubmit={event => { event.preventDefault(); if (place && ready && !busy) start(place.id, account) }}>
    {info ? <>
      {(list.length > 1 || !several) && <div className="place-choice" role="radiogroup" aria-label="Where the chat runs">{list.map(item => <button key={item.id} type="button" role="radio" aria-checked={place?.id === item.id} disabled={!!item.problem} title={item.problem || undefined} onClick={() => { setPicked(item.id); button.current?.focus() }} onDoubleClick={() => { if (!busy) start(item.id) }}><strong>{item.name}</strong><small>{item.problem || (item.id === 'local' ? 'Works while Bruny is open' : 'Connected')}</small></button>)}</div>}
      {several && <>{list.length > 1 && <span className="new-chat-label">Which account?</span>}<AccountChoice accounts={mine} value={account} onChange={setChosen} /></>}
      {place?.note && <p className="place-note">{place.note}</p>}
    </> : <p className="place-checking" role="status">Checking your computers…</p>}
    <button ref={button} type="submit" className="desk-primary" disabled={!ready || busy || !place}>{agent && <AgentLogo agent={agent.id} size={16} />}{busy ? 'Starting…' : `Start ${agent?.label || 'chat'}`}<Icon name="arrow" size={16} /></button>
    <div className="open-question-actions"><button type="button" onClick={cancel}>Cancel</button></div>
  </form>
}
