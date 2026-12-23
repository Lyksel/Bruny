import { useCallback, useEffect, useState } from 'react'
import { AgentLogo, Icon } from '../desktop/Icons'
import type { AccountInfo } from '../desktop/types'
import { resets } from '../lib/accounts'
import { mobileApi, useMobile } from './client'

const labels: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' }
const EVERY = 300_000
/** How much of every account's limits is used. The CLIs are asked only while this phone shows it. */
export function useLimits(active: boolean) {
  const { connected } = useMobile(), [accounts, setAccounts] = useState<AccountInfo[] | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const load = useCallback(async (fresh = false) => {
    if (document.visibilityState === 'hidden') return
    setBusy(true)
    try { setAccounts((await mobileApi<{ accounts: AccountInfo[] }>(`/accounts${fresh ? '?fresh=1' : ''}`)).accounts); setError('') }
    catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)) } finally { setBusy(false) }
  }, [])
  useEffect(() => {
    if (!active || !connected) return
    const first = window.setTimeout(() => void load(), 0), timer = window.setInterval(() => void load(), EVERY)
    return () => { clearTimeout(first); clearInterval(timer) }
  }, [active, connected, load])
  return { accounts, error, busy, refresh: () => load(true) }
}
type Usage = ReturnType<typeof useLimits>
const several = (accounts: AccountInfo[], agent: string) => accounts.filter(item => item.agent === agent).length > 1
const level = (used: number) => used >= 90 ? 'full' : used >= 70 ? 'high' : ''

/** One line above the chats. A tap shows everything in Settings. */
export function LimitsStrip({ usage, open }: { usage: Usage; open: () => void }) {
  const items = (usage.accounts || []).filter(item => item.limits?.length)
  if (!items.length) return null
  return <button className="mobile-limits-strip" aria-label="Usage limits" onClick={open}>{items.map(item => <span key={`${item.agent}:${item.id}`} className="mobile-limit-chip"><AgentLogo agent={item.agent} size={15} />{several(items, item.agent) && <em>{item.name}</em>}
    {item.limits!.slice(0, 2).map(limit => <span key={limit.label} className={level(limit.used)}>{limit.label.replace('5 hours', '5h').replace(/^.* · /, '')} <b>{limit.used}%</b></span>)}</span>)}</button>
}
export default function Limits({ usage }: { usage: Usage }) {
  const items = (usage.accounts || []).filter(item => item.state !== 'missing')
  return <section className="mobile-limits" aria-label="Usage limits"><header><strong>Usage limits</strong><button className="mobile-icon" aria-label="Check limits again" disabled={usage.busy} onClick={() => void usage.refresh()}><Icon name="refresh" size={16} /></button></header>
    {usage.error && <p role="alert">{usage.error}</p>}
    {!usage.accounts && !usage.error && <p>Asking your agents…</p>}
    {items.map(item => <article key={`${item.agent}:${item.id}`}><h3><AgentLogo agent={item.agent} size={16} />{labels[item.agent] || item.agent}{several(items, item.agent) && <small>{item.name}</small>}</h3>
      {item.limits?.length ? item.limits.map(limit => <div className="mobile-limit" key={limit.label}><span>{limit.label}</span><b>{limit.used}%</b><div role="meter" aria-label={`${limit.label} used`} aria-valuenow={limit.used} aria-valuemin={0} aria-valuemax={100}><i className={level(limit.used)} style={{ width: `${limit.used}%` }} /></div><small>{resets(limit.resetsAt)}</small></div>)
        : <p>{item.state === 'signed-out' ? 'Not signed in.' : item.state === 'expired' ? 'Its sign-in has expired.' : 'No limits reported.'}</p>}</article>)}
    {usage.accounts && !items.length && <p>No agent with limits is installed there.</p>}</section>
}
