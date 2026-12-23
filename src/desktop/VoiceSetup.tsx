import { useEffect, useState } from 'react'
import { api, onServiceEvent } from './client'
import { Icon } from './Icons'
import type { VoiceSetupInfo } from './types'

const about: Record<string, string> = { dictation: 'Speak instead of typing. Runs on this computer, free of charge.', 'read-aloud': 'Lets Bruny read replies to you. Runs on this computer, free of charge.' }
const states = { ready: 'Ready', missing: 'Not set up', running: 'Setting up', failed: 'Did not finish' }
/** Sets up dictation and Read aloud with one click. */
export default function VoiceSetup() {
  const [info, setInfo] = useState<VoiceSetupInfo | null>(null), [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    const load = () => api<VoiceSetupInfo>('/voice-setup').then(value => { if (alive) setInfo(value) }, () => {})
    void load()
    const off = onServiceEvent(event => { if (event.type === 'voice-setup' && event.voice) setInfo(event.voice); if (event.type === 'connected') void load() })
    return () => { alive = false; off() }
  }, [])
  const run = (id: string, method?: string) => { setError(''); api<VoiceSetupInfo>('/voice-setup', { id }, method).then(setInfo, problem => setError(problem instanceof Error ? problem.message : String(problem))) }
  if (!info) return null
  const working = info.items.some(item => item.state === 'running')
  return <div className="voice-setup">{info.items.map(item => <article key={item.id} className="setup-item" data-voice={item.id} data-state={item.state}>
    <header><Icon name={item.id === 'dictation' ? 'mic' : 'speaker'} size={18} /><strong>{item.label}</strong><em>{states[item.state]}</em></header>
    <p>{about[item.id]}{item.state !== 'ready' && ` Downloads about ${item.size} MB plus program packages, once.`}</p>
    {item.state === 'running' && <><div className="limit-bar" role="progressbar" aria-label={`${item.label} setup`} aria-valuenow={item.percent ?? undefined} aria-valuemin={0} aria-valuemax={100}><i className={item.percent == null ? 'open-ended' : ''} style={{ width: `${item.percent ?? 100}%` }} /></div><p role="status">{item.step}{item.percent != null && ` ${item.percent}%`} You can keep working.</p></>}
    {item.state === 'failed' && <p className="desk-error-inline" role="alert">{item.error}</p>}
    {item.state !== 'ready' && <div className="setting-actions">{item.state === 'running' ? <button type="button" className="desk-secondary" onClick={() => run(item.id, 'DELETE')}>Cancel</button> : <button type="button" className="desk-primary" disabled={working} onClick={() => run(item.id)}>{item.state === 'failed' ? 'Try again' : 'Set up'}</button>}</div>}
  </article>)}{error && <p className="desk-error-inline" role="alert">{error}</p>}</div>
}
