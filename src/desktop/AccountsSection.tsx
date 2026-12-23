import { useState } from 'react'
import { api, useDesktop } from './client'
import { AgentLogo, Icon } from './Icons'
import type { AccountInfo, AgentId } from './types'
import { useAccounts } from './useAccounts'
import { accountsOf, resets } from '../lib/accounts'

const labels: Partial<Record<AgentId, string>> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' }
const text = (problem: unknown) => problem instanceof Error ? problem.message : String(problem)
const states: Record<string, string> = { ready: 'Signed in', 'signed-out': 'Not signed in', expired: 'Sign in again', missing: 'Not installed', unknown: 'Installed' }

function Limits({ item }: { item: AccountInfo }) {
  if (!item.limits?.length) return item.state === 'ready' ? <p>{item.agent === 'claude' ? 'Claude did not report its limits. Check again, or see them after the next answer in a chat with this account.' : 'No limits reported.'}</p> : null
  return <div className="account-limits">{item.limits.map(limit => <div key={limit.label}><span>{limit.label}</span><div className="limit-bar" role="meter" aria-label={`${limit.label} used`} aria-valuenow={limit.used} aria-valuemin={0} aria-valuemax={100}><i className={limit.used >= 90 ? 'full' : ''} style={{ width: `${limit.used}%` }} /></div><b>{limit.used}% used</b><small>{resets(limit.resetsAt)}</small></div>)}
    {item.measuredAt && <small className="limits-at">As of {new Date(item.measuredAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small>}</div>
}
/** The CLI's own sign-in is running; the person finishes it in the browser. */
function SigningIn({ item, run }: { item: AccountInfo; run: (work: () => Promise<unknown>) => Promise<boolean> }) {
  const [code, setCode] = useState(''), [copied, setCopied] = useState(false), key = { agent: item.agent, id: item.id }, url = item.signIn?.url
  return <div className="account-sign-in" role="status">{!url || item.signIn?.browser === undefined ? <p><strong>Opening the sign-in page…</strong></p>
      : item.signIn.browser ? <p><strong>Finish signing in in the new {item.signIn.browser} window.</strong> It is separate from your usual browser and remembers no account. Bruny deletes it when you close it.</p>
      : <p><strong>Open the sign-in page yourself.</strong> Bruny found no Chrome, Edge, Brave, Chromium or Firefox for a clean window. Copy the link into a private window: your usual browser would take the account it is still signed in to.</p>}
    <div className="setting-actions">{url && <>{item.signIn?.browser && <button type="button" className="desk-secondary" onClick={() => void run(() => api('/accounts/sign-in/window', key))}>Open the window again</button>}<button type="button" className="desk-secondary" onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy link'}</button></>}<button type="button" className="desk-secondary" onClick={() => void run(() => api('/accounts/sign-in', key, 'DELETE'))}>Cancel</button></div>
    {item.agent === 'claude' && url && <form className="setting-name" onSubmit={event => { event.preventDefault(); void run(() => api('/accounts/code', { ...key, code })).then(done => { if (done) setCode('') }) }}><label>{item.signIn?.code ? 'Paste the code the page shows' : 'Only if the page shows a code'}<input value={code} spellCheck={false} autoComplete="off" onChange={event => setCode(event.target.value)} /></label><button className="desk-secondary" disabled={!code.trim()}>Send</button></form>}
  </div>
}
function AccountCard({ item, all, usual }: { item: AccountInfo; all: AccountInfo[]; usual: boolean }) {
  const [mode, setMode] = useState<'' | 'rename' | 'remove'>(''), [name, setName] = useState(item.name), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const key = { agent: item.agent, id: item.id }
  const run = async (work: () => Promise<unknown>) => { setBusy(true); setError(''); try { await work(); return true } catch (problem) { setError(text(problem)); return false } finally { setBusy(false) } }
  const twin = item.email && all.find(other => other !== item && other.agent === item.agent && other.email === item.email)
  return <article className="computer-card account-card" aria-label={`${labels[item.agent]}: ${item.name}`} data-account={`${item.agent}:${item.id}`} data-state={item.state || 'checking'}>
    <header><i className={item.state === 'ready' ? 'connected-dot' : 'disconnected-dot'} /><span><strong>{item.name}{usual && all.length > 1 && <em>Default</em>}</strong><small>{item.state ? states[item.state] : 'Checking…'}{item.email && ` · ${item.email}`}{item.plan && ` · ${item.plan}`}</small></span></header>
    {twin && <p className="desk-error-inline">This is the same account as {twin.name}. Sign in again with the other one.</p>}
    <Limits item={item} />
    {item.signIn?.running ? <SigningIn item={item} run={run} />
      : mode === 'rename' ? <form className="setting-name" onSubmit={event => { event.preventDefault(); void run(() => api('/accounts', { ...key, name }, 'PATCH')).then(done => { if (done) setMode('') }) }}><label>Name<input autoFocus value={name} maxLength={40} required onChange={event => setName(event.target.value)} /></label><button className="desk-secondary" disabled={busy}>Save</button></form>
      : mode === 'remove' ? <div className="setting-confirm" role="alertdialog" aria-label={`Remove ${item.name}`}><p>Remove {item.name}? Bruny deletes its sign-in and the history of its chats on this computer. The account itself stays with the provider.</p><div className="setting-actions"><button className="desk-primary" disabled={busy} onClick={() => void run(() => api('/accounts', key, 'DELETE'))}>Remove</button><button className="desk-secondary" onClick={() => setMode('')}>Cancel</button></div></div>
      : !item.single && <div className="setting-actions">{item.state && item.state !== 'missing' && <button className={item.state === 'ready' ? 'desk-secondary' : 'desk-primary'} disabled={busy} onClick={() => void run(() => api('/accounts/sign-in', key))}>{item.state === 'ready' ? 'Sign in again' : 'Sign in'}</button>}
        {!usual && <button className="desk-secondary" disabled={busy} onClick={() => void run(() => api('/accounts/default', key))}>Make default</button>}<button className="desk-secondary" onClick={() => { setName(item.name); setMode('rename') }}>Rename</button>{!item.main && <button className="desk-secondary" onClick={() => setMode('remove')}>Remove</button>}</div>}
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
  </article>
}
function AddAccount({ agent }: { agent: AgentId }) {
  const [open, setOpen] = useState(false), [name, setName] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const add = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('')
    try { const item = await api<AccountInfo>('/accounts', { agent, name }); setOpen(false); setName(''); await api('/accounts/sign-in', { agent, id: item.id }) } catch (problem) { setError(text(problem)) } finally { setBusy(false) }
  }
  return <>{open ? <form className="computer-card account-add" onSubmit={event => void add(event)}><strong className="computer-new">Add a {labels[agent]} account</strong><label>Name<input autoFocus value={name} maxLength={40} required placeholder="For example: Work" onChange={event => setName(event.target.value)} /></label><p>A clean browser window opens to sign in. Personal settings, skills and MCP servers are copied once.</p>
    <div className="setting-actions"><button className="desk-primary" disabled={busy || !name.trim()}>{busy ? 'One moment…' : 'Add & sign in'}</button><button type="button" className="desk-secondary" onClick={() => setOpen(false)}>Cancel</button></div></form>
    : <button className="desk-secondary computer-add" onClick={() => { setOpen(true); setError('') }}><Icon name="plus" size={15} />Add a {labels[agent]} account</button>}
    {error && <p className="desk-error-inline" role="alert">{error}</p>}</>
}
export default function AccountsSection() {
  const { settings } = useDesktop(), { accounts, loaded, error, refresh } = useAccounts(), [busy, setBusy] = useState(false)
  const again = async () => { setBusy(true); await refresh(); setBusy(false) }
  return <section className="settings-accounts"><h3>Accounts</h3>
    <p>Keep several accounts, for example private and work, and choose one for every new chat. A chat stays with its account. They apply on this computer; other computers keep their own sign-in.</p>
    {(['claude', 'codex', 'antigravity'] as AgentId[]).map(agent => { const list = accountsOf(accounts, agent), usual = list.find(item => item.id === settings.defaultAccounts?.[agent]) || list[0]
      return !!list.length && <div key={agent} className="account-group"><h4><AgentLogo agent={agent} size={16} />{labels[agent]}</h4>{list.map(item => <AccountCard key={item.id} item={item} all={list} usual={item === usual} />)}{agent === 'antigravity' ? <p>Antigravity keeps one account at a time. To change it, sign out in one of its chats.</p> : <AddAccount agent={agent} />}</div> })}
    <p className="account-terms">Bruny shows the limits, but never switches accounts by itself. OpenAI and Google do not allow several accounts to get around a limit.</p>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <div className="setting-actions"><button type="button" className="desk-secondary" disabled={busy || !loaded} onClick={() => void again()}><Icon name="refresh" size={14} />{busy || !loaded ? 'Checking…' : 'Check again'}</button></div>
  </section>
}
