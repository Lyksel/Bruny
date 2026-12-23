import { useEffect, useState } from 'react'
import { api, onServiceEvent, useDesktopPart } from './client'
import type { AccountInfo } from './types'

const sameAs = (a: AccountInfo) => (b: AccountInfo) => a.id === b.id && a.agent === b.agent
/** Every account. The names are known at once; who is signed in and the limits follow. */
export function useAccounts(active = true) {
  const { list } = useDesktopPart(state => ({ list: state.accounts }))
  const [details, setDetails] = useState<AccountInfo[] | null>(null), [error, setError] = useState('')
  useEffect(() => {
    if (!active) return
    let alive = true, run = 0
    const load = () => { const mine = ++run; api<{ accounts: AccountInfo[] }>('/accounts').then(value => { if (alive && mine === run) { setDetails(value.accounts); setError('') } }, problem => { if (alive) setError(problem instanceof Error ? problem.message : String(problem)) }) }
    load()
    const off = onServiceEvent(event => { if (event.type === 'accounts' || event.type === 'connected') load() })
    return () => { alive = false; off() }
  }, [active])
  const refresh = async () => { try { setDetails((await api<{ accounts: AccountInfo[] }>('/accounts?fresh=1')).accounts); setError('') } catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)) } }
  const extra = (details || []).filter(item => item.single)
  return { accounts: [...list.map(item => ({ ...details?.find(sameAs(item)), ...item })), ...extra], loaded: !!details, error, refresh }
}
