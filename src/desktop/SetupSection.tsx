import { useCallback, useEffect, useState } from 'react'
import { api, openSettings, useDesktopPart } from './client'
import VoiceSetup from './VoiceSetup'
import { AgentLogo, Icon } from './Icons'
import { isWindows } from './platform'
import type { SetupInfo, SetupItem } from './types'

const states: Record<SetupItem['state'], string> = { ready: 'Ready', 'sign-in': 'Sign in', missing: 'Missing', outdated: 'Update', unknown: 'Installed' }

function Command({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false)
  return <div className="setup-command"><span>{label}</span><code>{text}</code><button type="button" className="desk-secondary" onClick={() => navigator.clipboard.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600) }, () => {})}><Icon name="copy" size={13} />{copied ? 'Copied' : 'Copy'}</button></div>
}

/** What the agents and computers still need, with the line to type for each. */
export default function SetupSection() {
  const agents = useDesktopPart(state => state.agents.map(item => `${item.id}:${item.available}`).join())
  const [info, setInfo] = useState<SetupInfo | null>(null), [busy, setBusy] = useState(true), [error, setError] = useState('')
  const check = useCallback(async () => {
    setBusy(true)
    try { setInfo(await api<SetupInfo>('/setup')); setError('') } catch (error) { setError(error instanceof Error ? error.message : String(error)) } finally { setBusy(false) }
  }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- The check is a request; its result arrives later.
  useEffect(() => { void check() }, [check, agents])
  const items = info?.items || [], open = items.filter(item => item.state !== 'ready' && !item.optional), optional = items.filter(item => item.state !== 'ready' && item.optional), ready = items.filter(item => item.state === 'ready')
  const row = (item: SetupItem) => <article key={item.id} className="setup-item" data-setup={item.id} data-state={item.state}>
    <header>{item.agent ? <AgentLogo agent={item.agent} size={20} /> : <Icon name={item.id === 'git' ? 'terminal' : 'computer'} size={20} />}<strong>{item.label}</strong><em>{states[item.state]}</em></header>
    <p>{item.note}</p>
    {item.command && <Command label={item.state === 'outdated' ? 'Update it' : '1. Install it'} text={item.command} />}
    {item.signIn && (item.account ? <div className="setting-actions"><button type="button" className="desk-primary" onClick={() => openSettings('accounts')}>Sign in under Accounts</button></div> : <Command label="Sign in" text={item.signIn} />)}
    {item.command && item.agent && <p>2. Come back here. Bruny finds it without a restart and shows how to sign in.</p>}
    {item.state !== 'ready' && item.guide && <p><a href={item.guide} target="_blank" rel="noreferrer">Official guide</a></p>}
  </article>
  return <section className="setup-section"><h3>What is missing</h3>
    <p>Bruny starts the terminal program of each agent, not its desktop app. Copy a line into {isWindows ? 'PowerShell' : 'a terminal'} on this computer and press Enter. Bruny installs only what you start with a button here.</p>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    {!info && !error && <p role="status">Checking your agents and computers…</p>}
    {info && !open.length && <p className="setup-complete" role="status"><Icon name="history" size={15} />Everything you use now is ready.</p>}
    {open.map(row)}
    {!!optional.length && <><h4>Optional</h4>{optional.map(row)}</>}
    <h4>Voice</h4><VoiceSetup />
    {!!ready.length && <><h4>Ready</h4>{ready.map(row)}</>}
    <div className="setting-actions"><button type="button" className="desk-secondary" disabled={busy} onClick={() => void check()}><Icon name="refresh" size={14} />{busy ? 'Checking…' : 'Check again'}</button></div>
  </section>
}
