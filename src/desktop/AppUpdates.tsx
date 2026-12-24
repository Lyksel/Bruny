import { useState } from 'react'
import { api, openSettings, reportError, useDesktop } from './client'
import { Icon } from './Icons'
import './open-elsewhere.css'

/** Starts the new version. The windows stay open and load it when it answers. */
function useRestart() {
  const { sessions, connected } = useDesktop(), [asked, setAsked] = useState(false)
  // Chats on other computers keep running through a restart.
  const working = sessions.filter(item => item.open && !item.remote && item.activity === 'working').length
  return {
    restarting: asked, disabled: asked || !connected,
    note: working ? `${working === 1 ? 'One chat here is' : `${working} chats here are`} still working and would be interrupted.` : 'Your chats close for a moment and come back.',
    restart: () => { setAsked(true); api('/updates/restart', {}).catch(error => { setAsked(false); reportError(error) }) },
  }
}

/** One line above the chat when a new version is ready, or when the newest one did not start. */
export function UpdateNotice() {
  const { updates } = useDesktop(), [hidden, setHidden] = useState('')
  const { restarting, disabled, note, restart } = useRestart()
  const key = updates?.ready?.id || (updates?.problem ? `problem:${updates.problem.id}` : '')
  if (!updates || !key || key === hidden) return null
  return <section className="open-elsewhere" aria-label="Update" aria-live="polite"><div className="open-elsewhere-chat">
    <Icon name="refresh" size={16} />
    <span className="open-elsewhere-text"><span><strong>{updates.ready ? 'A new version of Bruny is ready' : 'The newest version did not start'}</strong></span>{updates.ready ? note : 'The last one that worked is running.'}</span>
    <button type="button" onClick={() => setHidden(key)}>Later</button>
    {updates.ready ? <button type="button" disabled={disabled} onClick={restart}>{restarting ? 'Restarting…' : 'Restart now'}</button> : <button type="button" onClick={() => openSettings('updates')}>Details</button>}
  </div></section>
}

export function UpdatesSection() {
  const { updates, settings } = useDesktop(), [busy, setBusy] = useState(false)
  const { restarting, disabled, note, restart } = useRestart()
  if (!updates) return null
  const run = (work: Promise<unknown>) => { setBusy(true); work.catch(reportError).finally(() => setBusy(false)) }
  const problem = updates.error || updates.problem?.message
  return <section><h3>Updates</h3>
    <p>Bruny runs the version in its own folder. After a pull or a change there it prepares the new one by itself and starts it with the next start, or when you press the button.</p>
    <p role="status">{updates.step || (updates.ready ? `A new version is ready. ${note}` : problem ? 'The newest version cannot run. The last one that worked is running.' : 'You have the newest version.')}</p>
    {problem && !updates.step && <pre className="update-problem">{problem}</pre>}
    {updates.github && <p>{updates.github}</p>}
    <div className="setting-actions">
      {updates.ready && <button type="button" className="desk-primary" disabled={disabled} onClick={restart}>{restarting ? 'Restarting…' : 'Restart now'}</button>}
      <button type="button" className="desk-secondary" disabled={busy || !!updates.step} onClick={() => run(api('/updates/check', {}))}><Icon name="refresh" size={14} />{busy ? 'Checking…' : 'Check now'}</button>
    </div>
    <label className="setting-toggle"><span>Get new versions from GitHub<small>Pulls every few minutes when no chat is working in this folder and nothing conflicts.</small></span><input type="checkbox" checked={settings.autoUpdate !== false} disabled={busy} onChange={event => run(api('/settings', { autoUpdate: event.target.checked }))} /></label>
  </section>
}
