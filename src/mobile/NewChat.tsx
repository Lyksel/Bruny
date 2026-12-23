import { useEffect, useState } from 'react'
import type { AccountInfo, ComputersInfo, RecentProject } from '../desktop/types'
import { Icon } from '../desktop/Icons'
import { places, usualPlace } from '../lib/places'
import { accountNote, accountsOf, usualAccount } from '../lib/accounts'
import PlaceQuestion from '../components/PlaceQuestion'
import { mobileApi, useMobile } from './client'
import { useStartChat } from './useStartChat'

/** The accounts with their limits, when there is something to choose. */
function useAccounts() {
  const { accounts = [] } = useMobile(), [details, setDetails] = useState<AccountInfo[]>([]), several = accounts.length > new Set(accounts.map(item => item.agent)).size
  useEffect(() => { if (!several) return; let alive = true; mobileApi<{ accounts: AccountInfo[] }>('/accounts').then(value => { if (alive) setDetails(value.accounts) }).catch(() => {}); return () => { alive = false } }, [several])
  return accounts.map(item => ({ ...item, ...details.find(other => other.agent === item.agent && other.id === item.id) }))
}
/** The plus of a project on the phone: only the computer and the account are chosen. */
export function PlacePicker({ cwd, busy, start, cancel }: { cwd: string; busy: boolean; start: (location: string, account?: string) => void; cancel: () => void }) {
  const state = useMobile(), accounts = useAccounts(), [info, setInfo] = useState<ComputersInfo | null>(null)
  useEffect(() => { let alive = true; mobileApi<ComputersInfo>(`/computers?path=${encodeURIComponent(cwd)}`).then(value => { if (alive) setInfo(value) }).catch(() => { if (alive) setInfo({ computers: [], defaultPlace: 'local' }) }); return () => { alive = false } }, [cwd])
  return <PlaceQuestion info={info} agents={state.agents} defaultAgent={state.defaultAgent || 'claude'} accounts={accounts} here="Your PC" busy={busy} start={start} cancel={cancel} />
}

export default function NewChat({ close, opened }: { close: () => void; opened: (id: string) => void }) {
  const state = useMobile(), known = state.agents, accounts = useAccounts(), [chosen, setChosen] = useState('')
  const [info, setInfo] = useState<{ cwd: string; value: ComputersInfo } | null>(null)
  const [projects, setProjects] = useState<RecentProject[]>([]), [cwd, setCwd] = useState('')
  const [picked, setPicked] = useState(''), [place, setPlace] = useState(''), [name, setName] = useState('')
  const { busy, error, create, question } = useStartChat(id => { opened(id); close() })
  useEffect(() => { let alive = true; mobileApi<RecentProject[]>('/projects').then(value => { if (alive) { setProjects(value); setCwd(current => current || value[0]?.path || '') } }).catch(() => {}); return () => { alive = false } }, [])
  useEffect(() => { let alive = true; mobileApi<ComputersInfo>(`/computers${cwd ? `?path=${encodeURIComponent(cwd)}` : ''}`).then(value => { if (alive) setInfo({ cwd, value }) }).catch(() => { if (alive) setInfo({ cwd, value: { computers: [], defaultPlace: 'local' } }) }); return () => { alive = false } }, [cwd])
  const current = info?.cwd === cwd ? info.value : null
  const agents = known.filter(item => item.available || current?.computers.some(other => other.reachable && other.agents.includes(item.id)))
  const agent = agents.find(item => item.id === (picked || current?.choice?.agent || state.defaultAgent))?.id || agents[0]?.id || ''
  const list = places(current, known, agent, 'Your PC')
  const where = place && !list.find(item => item.id === place)?.problem && list.some(item => item.id === place) ? place : usualPlace(current, list)
  const mine = where === 'local' ? accountsOf(accounts, agent) : [], account = mine.length > 1 ? mine.find(item => item.id === chosen)?.id || usualAccount(mine, agent, current, state.defaultAgent || 'claude') : undefined
  // Until the computers are known the PC decides, with the same rule.
  const submit = (event: React.FormEvent) => { event.preventDefault(); void create({ agent, name, ...(cwd ? { cwd } : {}), ...(current && list.length > 1 ? { location: where } : {}), ...(account && current ? { account } : {}) }, cwd) }
  if (question) return question
  return <div className="mobile-modal-backdrop"><form className="mobile-modal" onSubmit={submit}><header><h2>New chat</h2><button type="button" className="mobile-icon" aria-label="Close new chat" onClick={close}><Icon name="close" /></button></header>
    <label>Chat name · English<input value={name} onChange={event => setName(event.target.value)} maxLength={100} required placeholder="e.g. Video ideas" /></label>
    {projects.length > 1 && <label>Project<select value={cwd} onChange={event => { setCwd(event.target.value); setPicked(''); setPlace('') }}>{projects.map(item => <option key={item.path} value={item.path}>{item.name}{projects.some(other => other !== item && other.name === item.name) && ` · ${item.path}`}</option>)}</select></label>}
    <label>Agent<select value={agent} onChange={event => setPicked(event.target.value)}>{agents.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    {!!state.computers?.length && <fieldset className="mobile-places"><legend>Where?</legend>{current ? list.map(item => <label key={item.id} className={item.problem ? 'blocked' : ''}><input type="radio" name="place" checked={where === item.id} disabled={!!item.problem} onChange={() => setPlace(item.id)} /><span><strong>{item.name}</strong><small>{item.problem || (item.id === 'local' ? 'Works while Bruny is open' : 'Connected')}</small></span></label>) : <p>Checking your computers…</p>}</fieldset>}
    {mine.length > 1 && <label>Account<select value={account} onChange={event => setChosen(event.target.value)}>{mine.map(item => <option key={item.id} value={item.id}>{[item.name, accountNote(item)].filter(Boolean).join(' · ')}</option>)}</select></label>}
    <p>Permissions and effort come from the settings {state.here ? `on ${state.here}` : 'on your PC'}.</p>
    {error && <p className="mobile-error" role="alert">{error}</p>}
    <button className="mobile-primary" disabled={busy || !agent || !state.connected}>{busy ? 'Getting everything ready…' : 'Open chat'}<Icon name="arrow" size={17} /></button></form></div>
}
