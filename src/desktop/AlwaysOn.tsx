import { useEffect, useState } from 'react'
import { api, onServiceEvent, useDesktop } from './client'
import { PhoneAccess } from './MobileAccess'
import type { MobileState } from './useMobileAccess'
import { Icon } from './Icons'

interface Status { computer: string | null; name?: string; installed?: boolean; running?: boolean; update?: boolean; offline?: boolean; step?: string | null; mobile?: MobileState | null; error?: string }
const text = (error: unknown) => error instanceof Error ? error.message : String(error)

/** Bruny on a computer that stays on, so the phone works while this one is off. */
export default function AlwaysOn() {
  const { settings, connected } = useDesktop()
  const places = (settings.computers || []).filter(item => item.system !== 'windows'), saved = settings.alwaysOn?.computer
  const [chosen, setChosen] = useState(''), id = saved || places.find(item => item.id === chosen)?.id || places[0]?.id
  const [status, setStatus] = useState<Status | null>(null), [step, setStep] = useState<string | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [removing, setRemoving] = useState(false)
  const [checked, setChecked] = useState(0)
  useEffect(() => {
    if (!connected || !id) return
    let alive = true
    api<Status>(`/always-on?computer=${encodeURIComponent(id)}`).then(value => { if (alive) { setStatus(value); setStep(value.step || null) } }).catch(problem => { if (alive) setError(text(problem)) })
    return () => { alive = false }
  }, [connected, id, checked])
  useEffect(() => onServiceEvent(event => { if (event.type === 'always-on') setStep((event as { alwaysOn?: { step?: string | null } }).alwaysOn?.step || null) }), [])
  const run = async (work: () => Promise<Status>) => { setBusy(true); setError(''); try { const value = await work(); setStatus(value); if (value.error) setError(value.error) } catch (problem) { setError(text(problem)) } finally { setBusy(false); setStep(null) } }
  if (!places.length) return <section className="always-on"><h4>When this computer is off</h4><p>Add a Linux computer that stays on under Computers. Then your phone can reach the chats there directly.</p></section>
  const name = places.find(item => item.id === id)?.name || status?.name || 'the server', here = status?.computer === id ? status : null, ready = !!here?.installed && !!here.running
  const install = () => run(() => api<Status>('/always-on/install', { computer: id }))
  return <section className="always-on" aria-label="When this computer is off">
    <h4>When this computer is off</h4>
    {!ready && <p>Bruny can also run on {name}. Your phone then has an address there and works while this computer is off, with the same chats you have open on {name}.</p>}
    {!saved && places.length > 1 && <label>Computer that stays on<select value={id} disabled={busy} onChange={event => { setStatus(null); setChosen(event.target.value) }}>{places.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
    {step ? <p className="always-on-step" role="status"><span className="always-on-spinner" />{step}</p>
      : !here ? !error && <p role="status">Checking {name}…</p>
      : here.offline ? <p role="status">{name} is not reachable right now.</p>
      : !here.installed ? <button className="desk-primary" disabled={busy} onClick={() => void install()}><Icon name="phone" size={17} />Set up on {name}</button>
      : !here.running ? <button className="desk-primary" disabled={busy} onClick={() => void install()}>Start it again on {name}</button>
      : here.update && <button className="desk-secondary" disabled={busy} onClick={() => void install()}>Update Bruny on {name}</button>}
    {(error || here?.error) && <p className="desk-error-inline" role="alert">{error || here?.error}</p>}
    {ready && !step && here.mobile && <><PhoneAccess base="/always-on/mobile" name={name} state={here.mobile} setState={mobile => setStatus(current => current && { ...current, mobile })} />
      {removing ? <div className="setting-confirm" role="alertdialog" aria-label={`Remove Bruny from ${name}`}><p>Remove Bruny from {name}? Phones connected there are signed out. Projects and running chats stay.</p><div className="setting-actions"><button className="desk-primary" disabled={busy} onClick={() => void run(async () => { const value = await api<Status>('/always-on/remove', {}); setRemoving(false); return value }).then(() => setChecked(checked + 1))}>Remove</button><button className="desk-secondary" onClick={() => setRemoving(false)}>Keep</button></div></div>
        : <button className="setting-link" disabled={busy} onClick={() => setRemoving(true)}>Remove Bruny from {name}</button>}</>}
  </section>
}
