import { useEffect, useState } from 'react'
import { api, reportError, useDesktop } from './client'
import { placeName, syncLabels } from '../lib/places'
import { accountsOf } from '../lib/accounts'
import { combineWithClaude } from './combineWork'
import type { ChatSession, OverlapQuestion, RemoteOverview, RemoteProject } from './types'
import { Icon } from './Icons'

export function SyncStatus({ session }: { session: ChatSession }) {
  const { sync, remote } = session, { settings, accounts } = useDesktop()
  // With several accounts it matters which one a chat uses.
  const mine = remote ? [] : accountsOf(accounts, session.agent), account = mine.length > 1 && mine.find(item => item.id === (session.account || 'main'))?.name
  const label = sync ? syncLabels[sync.state] || sync.state : remote ? 'Not synced yet' : ''
  const problem = !!sync && ['conflict', 'blocked', 'offline', 'error'].includes(sync.state)
  const text = `${placeName(session, settings.computers)}${account ? ` · ${account}` : ''}${label ? ` · ${label}` : ''}`
  if (!remote) return <span className={`chat-sync ${problem ? 'problem' : ''}`} title={sync?.message || undefined}>{text}</span>
  return <button type="button" className={`chat-sync ${problem ? 'problem' : ''}`} disabled={sync?.state === 'syncing'} title={`${sync?.message ? `${sync.message}\n` : ''}Sync now`} onClick={() => api(`/sessions/${session.id}/sync`, {}).catch(reportError)}>{text}</button>
}
/** Shown above the footer while something needs a decision. */
export function SyncNotice({ session }: { session: ChatSession }) {
  const { sync } = session, [hidden, setHidden] = useState('')
  if (!sync?.message || !['conflict', 'blocked', 'error'].includes(sync.state) || hidden === sync.message) return null
  return <div className="sync-notice" role="status"><span>{sync.message}</span>{sync.details && <CombineButton details={sync.details} cwd={session.cwd} combine={() => api(session.remote ? `/sessions/${session.id}/sync` : '/remote/collect', { combine: true, path: session.cwd })} />}{session.remote && <button type="button" onClick={() => api(`/sessions/${session.id}/sync`, {}).catch(reportError)}>Sync now</button>}<button type="button" className="desk-icon" aria-label="Dismiss" onClick={() => setHidden(sync.message || '')}><Icon name="close" size={13} /></button></div>
}

function CombineButton({ details, cwd, combine }: { details: OverlapQuestion; cwd: string; combine: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false)
  const conflict = details.kind === 'conflict'
  return <button type="button" disabled={busy} title={details.files.join('\n')} onClick={() => { setBusy(true); (conflict ? combineWithClaude(details, cwd) : combine()).catch(reportError).finally(() => setBusy(false)) }}>{conflict ? 'Let Claude combine' : 'Commit mine & combine'}</button>
}

const FRESH = 30_000
/** What just arrived from the other computer, and projects that need a decision. */
export function RemoteNews({ session }: { session?: ChatSession }) {
  const { remote } = useDesktop()
  const [hidden, setHidden] = useState<string[]>([])
  const [now, setNow] = useState(() => Date.now())
  const projects = remote?.projects || []
  const latest = projects.map(item => item.news?.at || '').sort().slice(-1)[0] || ''
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0), timer = setTimeout(() => setNow(Date.now()), FRESH + 500)
    return () => { clearTimeout(first); clearTimeout(timer) }
  }, [latest])
  // The open chat shows its own state below.
  const own = session?.sync?.details ? session.cwd.toLowerCase() : null
  const seen = (item: RemoteProject) => api<RemoteOverview>('/remote/seen', { path: item.path, computer: item.computer, at: item.beside?.at }).catch(reportError)
  // Only a click takes this away: the next sync says nothing about these files any more.
  const beside = projects.filter(item => item.beside)
  const rows = projects.flatMap((item): { item: RemoteProject; key: string; text: string; details: OverlapQuestion | null }[] => {
    if (item.details && own !== item.path.toLowerCase()) return [{ item, key: `${item.path}:${item.message}`, text: item.message || '', details: item.details }]
    if (item.news && now - Date.parse(item.news.at) < FRESH) return [{ item, key: `${item.path}:${item.news.at}`, text: item.news.text, details: null }]
    return []
  }).filter(row => !hidden.includes(row.key))
  return <>{beside.map(item => <div key={`${item.path}:${item.computer}:beside`} className="sync-notice" role="status"><span title={item.beside!.files.join('\n')}><strong>{item.name}</strong> · {item.beside!.text}</span><button type="button" onClick={() => void seen(item)}>Got it</button></div>)}{rows.map(({ item, key, text, details }) => <div key={key} className={`sync-notice ${details ? '' : 'news'}`} role="status"><span><strong>{item.name}</strong> · {text}</span>{details && <CombineButton details={details} cwd={item.path} combine={() => api('/remote/collect', { path: item.path, combine: true })} />}<button type="button" className="desk-icon" aria-label="Dismiss" onClick={() => setHidden([...hidden, key])}><Icon name="close" size={13} /></button></div>)}</>
}
