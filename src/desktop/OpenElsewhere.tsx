import { useState } from 'react'
import { api, reportError, useDesktop } from './client'
import { projectKey, projectName } from './chatOrder'
import { placeName } from '../lib/places'
import SessionLogo from './SessionLogo'
import './open-elsewhere.css'

/** Chats closed on this device that another one still has open. A line goes as soon as its chat is
 * closed there or opened here again. `cwd` puts the chats of that project first. */
export default function OpenElsewhere({ cwd, className = '' }: { cwd?: string; className?: string }) {
  const { sessions, settings, connected } = useDesktop()
  const [closing, setClosing] = useState<string[]>([])
  const same = (folder: string) => cwd !== undefined && projectKey(folder) === projectKey(cwd)
  const chats = sessions.filter(item => !item.open && item.stillOn?.length).sort((a, b) => Number(same(b.cwd)) - Number(same(a.cwd)) || String(b.updatedAt).localeCompare(String(a.updatedAt)))
  if (!chats.length) return null
  const close = (id: string) => {
    setClosing(ids => [...ids, id])
    api(`/sessions/${id}?everywhere=1`, {}, 'DELETE').catch(reportError).finally(() => setClosing(ids => ids.filter(item => item !== id)))
  }
  return <section className={`open-elsewhere ${className}`} aria-label="Still open on other devices" aria-live="polite">
    {chats.map(item => <div key={item.id} className="open-elsewhere-chat">
      <SessionLogo session={item} size={16} />
      <span className="open-elsewhere-text" title={item.cwd}><span><strong>{item.name}</strong> <small>{projectName(item.cwd)}</small></span>{item.endThere ? `Closes on ${placeName(item, settings.computers)} when it is reached` : `Closed here, still open on ${item.stillOn!.join(', ')}`}</span>
      {!item.endThere && <button type="button" aria-label={`Close ${item.name} everywhere`} disabled={!connected || closing.includes(item.id)} onClick={() => close(item.id)}>{closing.includes(item.id) ? 'Closing…' : 'Close everywhere'}</button>}
    </div>)}
  </section>
}
