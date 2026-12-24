import './king.css'
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api, clientId, onServiceEvent, reportError, surface, useDesktop } from './client'
import { liveVoice } from './live'
import { Crown, Icon } from './Icons'
import MakComposer from './MakComposer'
import MakImages from './MakImages'
import { KingModelButton, KingModelSheet } from './KingModel'
import type { Operation } from './types'

const KingAnswer = lazy(() => import('./KingAnswer'))
const examples = ['Open the Dream Game chat', 'Which chats need me?', 'What did I work on yesterday?']

function Asked({ text, images }: { text: string; images?: string[] }) {
  return <div className="king-asked"><p>{text}</p>{!!images?.length && <MakImages paths={images} />}</div>
}
function Answered({ text, failed, plain }: { text: string; failed?: boolean; plain?: boolean }) {
  return <div className={`king-answered ${failed ? 'failed' : ''}`}><Crown size={18} /><div>{plain ? <p>{text}</p> : <Suspense fallback={<p>{text}</p>}><KingAnswer text={text} /></Suspense>}</div></div>
}
function Captions({ items }: { items: { role: 'user' | 'assistant'; text: string }[] }) {
  return items.map((caption, index) => caption.role === 'user' ? <Asked key={index} text={caption.text} /> : <Answered key={index} text={caption.text} plain />)
}

export default function VoiceDock() {
  const state = useDesktop()
  const live = useSyncExternalStore(liveVoice.subscribe, liveVoice.snapshot)
  const [panel, setPanel] = useState(false)
  const [tab, setTab] = useState<'conversation' | 'activity'>('conversation')
  const [choosing, setChoosing] = useState(false)
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState<{ text: string; images: string[] } | null>(null)
  const scroller = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null), opener = useRef<HTMLButtonElement>(null)
  const active = ['live', 'connecting', 'closing'].includes(live.status)
  const otherVoice = state.voice.owner && state.voice.owner.clientId !== clientId
  const working = !!pending || state.coordinator === 'working'
  useEffect(() => onServiceEvent(event => {
    if (event.type === 'disconnected') liveVoice.disconnect()
    if (event.type === 'notice' && event.notice) liveVoice.announce(`Verified terminal event: ${event.notice.text}. This does not by itself confirm that the project task succeeded.`)
    if (event.type === 'king-questions' && event.questions?.length) liveVoice.announce(`A yes or no question waits on the screen: ${event.questions[0].title} Only a click answers it, not the voice. Tell the user briefly.`)
    if (['session', 'navigate', 'connected'].includes(event.type)) liveVoice.context()
  }), [])
  useEffect(() => { const box = scroller.current; if (panel && tab === 'conversation' && box) box.scrollTop = box.scrollHeight }, [live.captions, state.operations, pending, working, panel, tab])
  useEffect(() => { if (panel) field.current?.focus() }, [panel])
  const talk = () => { if (active) liveVoice.stop(); else { setPanel(true); setTab('conversation'); liveVoice.start() } }
  const closeSheet = () => { setChoosing(false); field.current?.focus() }
  const closePanel = () => { setPanel(false); setChoosing(false); opener.current?.focus() }
  function escape(event: React.KeyboardEvent<HTMLElement>) {
    // An enlarged image closes itself; its key press arrives here too.
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return
    event.preventDefault(); event.stopPropagation()
    if (choosing) closeSheet(); else closePanel()
  }
  async function send(text: string, images: string[]) {
    setPending({ text, images }); setTab('conversation'); setChoosing(false)
    try {
      const result = await api<Operation>('/coordinator', { id: crypto.randomUUID(), text, images, selectedId: state.selectedId })
      if (result.status !== 'completed') throw new Error('King could not finish this. Your message is back in the field.')
    } finally { setPending(null) }
  }
  const needsYou = state.notices.some(notice => state.sessions.find(item => item.id === notice.sessionId)?.attention)
  const voiceWord = live.status === 'live' ? 'Listening' : live.status === 'connecting' ? 'Connecting…' : live.status === 'closing' ? 'Finishing…' : null
  const status = !state.connected ? 'Offline' : voiceWord || (working ? 'Working…' : 'At your service')
  const empty = !live.captions.length && !state.operations.length && !pending
  const previous = state.voiceHistory[state.voiceHistory.length - 1]
  const voiceDisabled = !!otherVoice || !state.connected || live.status === 'closing'
  const voiceLabel = active ? 'Stop voice' : 'Start voice'

  return <div className={`king ${surface} ${active ? 'is-live' : ''}`}>
    <section className="king-panel" hidden={!panel} aria-label="King conversation" onKeyDown={escape}>
      <header>
        <span className="king-crown"><Crown size={24} /></span>
        <span className="king-title"><strong>King</strong><small className={!state.connected ? 'offline' : active ? 'live' : working ? 'working' : ''}>{status}</small></span>
        <div className="king-tabs"><button type="button" aria-pressed={tab === 'conversation'} onClick={() => setTab('conversation')}>Conversation</button><button type="button" aria-pressed={tab === 'activity'} onClick={() => setTab('activity')}>Activity{state.notices.length > 0 && <span>{state.notices.length}</span>}</button></div>
        <button type="button" className="desk-icon" title="Hide King · voice stays as selected" aria-label="Hide King" onClick={closePanel}><Icon name="close" size={16} /></button>
      </header>
      <div className="king-body">
        <div ref={scroller} className="king-messages" aria-live="polite">
          {tab === 'conversation' ? <>
            {empty && <div className="king-welcome"><Crown size={52} /><h2>What can I do for you?</h2><p>King opens chats, finds work and changes settings for you.</p><div>{examples.map(text => <button type="button" key={text} onClick={() => { setDraft(text); field.current?.focus() }}>{text}</button>)}</div></div>}
            {state.operations.slice(-15).map(operation => <div key={operation.id}><Asked text={operation.text} images={operation.images} />{operation.result && <Answered text={operation.result} failed={operation.status !== 'completed'} />}</div>)}
            {!live.captions.length && previous && <details className="king-previous"><summary>Previous voice conversation</summary><Captions items={previous.captions} /></details>}
            <Captions items={live.captions} />
            {pending && <Asked text={pending.text} images={pending.images} />}
            {working && <p className="king-working" role="status"><Crown size={18} /><i /><i /><i /><span>Working on it</span></p>}
          </> : <>
            {!state.notices.length && <div className="king-welcome"><Icon name="bell" size={26} /><h2>All quiet</h2><p>Chats that need you and chats that ended appear here.</p></div>}
            {[...state.notices].reverse().map(notice => <button type="button" className="king-notice" key={notice.id} onClick={() => api(`/sessions/${notice.sessionId}/focus`, {}).catch(reportError)}><Icon name="bell" size={16} /><span><strong>{notice.name}</strong><small>{notice.text}</small></span><time>{new Date(notice.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></button>)}
          </>}
        </div>
        {choosing && <KingModelSheet close={closeSheet} />}
      </div>
      {live.error && <div className="king-error" role="alert"><span>{live.error}</span><button type="button" className="desk-icon" aria-label="Dismiss voice error" onClick={() => liveVoice.dismissError()}><Icon name="close" size={14} /></button></div>}
      {!live.audible && <button type="button" className="desk-secondary king-audio" onClick={() => liveVoice.enablePlayback()}><Icon name="speaker" size={15} />Enable speaker audio</button>}
      {otherVoice && <p className="king-hint">Voice is active in {state.voice.owner?.surface}. Use that window to stop it.</p>}
      <MakComposer connected={state.connected} sending={!!pending} draft={draft} setDraft={setDraft} field={field} onSend={send} tools={<>
        <KingModelButton open={choosing} visible={panel} toggle={() => setChoosing(value => !value)} />
        {/* In Workspace the crown itself starts and stops the voice. */}
        {surface === 'chats' && <button type="button" className={`king-talk ${active ? 'live' : ''}`} title={active ? 'Stop the voice conversation' : 'Talk with King'} aria-label={voiceLabel} aria-pressed={active} onClick={talk} disabled={voiceDisabled}>{active ? <Icon name="stop" size={13} /> : <Wave />}<span>{active ? 'Stop' : 'Talk'}</span></button>}
      </>} />
    </section>
    {surface === 'chats'
      // One button: the panel holds both ways, typing and speaking.
      ? <button ref={opener} type="button" className={`head-tool ${panel || active ? 'active' : ''}`} title={live.status === 'live' ? 'King is listening' : 'King runs Bruny for you · type or talk'} aria-label="Toggle conversation" aria-expanded={panel} onClick={() => panel ? closePanel() : setPanel(true)}><Crown size={20} />{needsYou && <i className="head-alert" />}<span>{live.status === 'live' ? 'Listening' : 'King'}</span></button>
      : <div className="king-launcher"><button type="button" title={active ? 'Stop voice conversation' : 'Talk to King'} aria-label={voiceLabel} aria-pressed={active} onClick={talk} disabled={voiceDisabled}><Crown size={26} /><span>{voiceWord || 'King'}</span>{live.status === 'live' && <Wave />}</button><button ref={opener} type="button" className={panel ? 'selected' : ''} title={panel ? 'Hide conversation' : 'Conversation and activity'} aria-label="Toggle conversation" aria-expanded={panel} onClick={() => panel ? closePanel() : setPanel(true)}><Icon name="chats" size={17} /><span>Ask</span>{needsYou && <i className="head-alert" />}</button></div>}
  </div>
}

const Wave = () => <span className="king-wave" aria-hidden="true"><i /><i /><i /><i /></span>
