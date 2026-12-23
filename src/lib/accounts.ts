import type { AccountInfo, AccountLimit, ComputersInfo } from '../desktop/types'

export const accountsOf = (list: AccountInfo[] | undefined, agent: string) => (list || []).filter(item => item.agent === agent)
/** The account a chat uses when nobody chose: the project's own, the one from Settings, or the usual one. */
export function usualAccount(list: AccountInfo[], agent: string, info: ComputersInfo | null, defaultAgent: string, defaults?: Record<string, string>) {
  const mine = accountsOf(list, agent), find = (id?: string) => mine.find(item => item.id === id)?.id
  const fixed = (info?.choice?.agent || defaultAgent) === agent ? info?.choice?.account : undefined
  return find(fixed) || find((defaults || info?.defaultAccounts)?.[agent]) || mine[0]?.id
}
export const resets = (at: string | null) => {
  if (!at) return ''
  const date = new Date(at), near = date.getTime() - Date.now() < 20 * 3600_000
  return `resets ${date.toLocaleString('en-GB', near ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`
}
const short = (item: AccountLimit) => `${item.label} ${item.used}%`
/** One line for a choice: how much is used, or what is missing. */
export function accountNote(item: AccountInfo) {
  if (item.state === 'signed-out') return 'Not signed in. The chat will ask you to.'
  if (item.state === 'expired') return 'Its sign-in has expired.'
  if (item.limits?.length) return `${item.limits.slice(0, 2).map(short).join(' · ')} used`
  return item.state === 'ready' && item.agent === 'claude' ? 'Limits show after its first answer.' : item.main ? 'The usual sign-in' : ''
}
