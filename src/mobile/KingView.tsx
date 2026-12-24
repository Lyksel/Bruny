import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Crown, Icon } from '../desktop/Icons'
import { linkTarget } from '../components/messageLinks'
import { MobileError, uploadMobileImage, useMobile } from './client'
import { answerKing, askKing, kingBusy, kingSeen, lastAnswer, loadKing, useKing, type KingExchange, type KingLink } from './king'
import VoiceInput from './VoiceInput'
import KingQuestion from '../components/KingQuestion'
import './mobile-king.css'

const DRAFT = 'mrmak.mobile.draft.king'
interface Draft { text: string; images: { id: string; name: string }[]; requestId?: string; voiceIds?: string[] }
const empty: Draft = { text: '', images: [] }
const time = (at: string) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const day = (at: string) => new Date(at).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
// A path on the computer is no address for the phone, so it stays text.
const parts: Components = { img: () => null, a: ({ href, children }) => linkTarget(href).kind === 'web' ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span> }
const Answer = memo(function Answer({ text }: { text: string }) { return <ReactMarkdown remarkPlugins={[remarkGfm]} components={parts}>{text}</ReactMarkdown> })
const plain = (text: string) => text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*(?:[-*+>]|#{1,6})\s+/gm, '').replace(/[*`]+/g, '')
const suggestions = ['What needs me right now?', 'What are my chats working on?', 'Start a chat for ']

/** King above the chats: what he is doing, and the start of his last answer. */
export function KingCard({ open }: { open: () => void }) {
  const { exchanges, questions, seen } = useKing(), asks = questions.length > 0, busy = kingBusy(exchanges), last = lastAnswer(exchanges), fresh = !!last && last.id !== seen
  return <button className={`mobile-chat-card mobile-king-card ${busy ? 'working' : ''}`} onClick={open} aria-label={`King, ${asks ? 'needs your answer' : busy ? 'working' : fresh ? 'new answer' : 'ready'}`}>
    <span className="mobile-agent-icon"><Crown size={26} />{fresh && <i />}</span>
    <span className="mobile-card-copy"><strong>King</strong><small><span className={`mobile-state ${busy ? 'working' : ''}`}>{asks ? 'Needs your answer' : busy ? 'Working' : fresh ? 'New answer' : 'Ready'}</span></small><p>{last?.result ? plain(last.result.slice(0, 300)) : 'Runs your chats for you. Tell him what to do.'}</p></span><Icon name="arrow" size={15} />
  </button>
}

function Exchange({ item, first, open }: { item: KingExchange; first: boolean; open: (link: KingLink) => void }) {
  const failed = item.status === 'failed' || item.status === 'interrupted'
  return <>
    {first && <p className="mobile-history-note">{day(item.at)}</p>}
    <article className="mobile-message user"><header>You<time>{time(item.at)}</time></header><div className="mobile-message-copy mobile-king-asked">{item.text}</div>{!!item.images && <small className="mobile-king-images"><Icon name="attach" size={13} />{item.images} {item.images === 1 ? 'image' : 'images'}</small>}</article>
    <article className={`mobile-message assistant ${failed ? 'mobile-king-failed' : ''}`}><header><Crown size={17} />King{failed && <span>{item.status === 'failed' ? 'Not done' : 'Interrupted'}</span>}</header>
      {item.status === 'queued' || item.status === 'running' ? <p className="mobile-agent-working"><i />{item.status === 'queued' ? 'Waiting for its turn…' : 'Working on it…'}</p> : <div className="mobile-message-copy"><Answer text={item.result || 'Done.'} /></div>}
      {!!item.links.length && <div className="mobile-king-links">{item.links.map(link => <button key={link.id} onClick={() => open(link)}><Icon name={link.kind === 'chat' ? 'chats' : 'workspace'} size={18} /><span>{link.name}</span><Icon name="arrow" size={15} /></button>)}</div>}
    </article>
  </>
}

export default function KingView({ openLink }: { openLink: (link: KingLink) => void }) {
  const { connected, dictation, sessions, selectedId } = useMobile(), king = useKing()
  const [stored, setDraft] = useState<Draft>(() => { try { return { ...empty, ...JSON.parse(localStorage.getItem(DRAFT) || '{}') } } catch { return empty } })
  // A message whose confirmation was lost has arrived once it is in the conversation.
  const draft = stored.requestId && king.exchanges.some(item => item.id === stored.requestId) ? empty : stored
  const [busy, setBusy] = useState(false), [uploading, setUploading] = useState(false), [voiceBusy, setVoiceBusy] = useState(false), [status, setStatus] = useState('')
  const box = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null), picker = useRef<HTMLInputElement>(null), follow = useRef(true)
  const [showJump, setShowJump] = useState(false)
  const chat = sessions.find(item => item.id === selectedId && item.open), locked = busy || !!draft.requestId
  useEffect(() => { localStorage.setItem(DRAFT, JSON.stringify(draft)) }, [draft])
  useEffect(() => {
    const seen = () => { if (document.visibilityState === 'visible') kingSeen() }
    seen(); document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
  }, [king.exchanges])
  // Stay at the newest message, also when the keyboard takes half of the screen.
  const toEnd = () => { if (box.current) box.current.scrollTop = box.current.scrollHeight }
  useLayoutEffect(() => { if (follow.current) toEnd() }, [king.exchanges])
  useEffect(() => {
    const element = box.current
    if (!element) return
    const observer = new ResizeObserver(() => { if (follow.current) toEnd() })
    observer.observe(element); return () => observer.disconnect()
  }, [])
  // The field grows with the message, up to a third of the screen.
  useLayoutEffect(() => { const area = field.current; if (area) { area.style.height = 'auto'; area.style.height = `${area.scrollHeight}px` } }, [draft.text])

  async function send() {
    if (busy || uploading || voiceBusy || !connected || (!draft.text.trim() && !draft.images.length)) return
    const pending = draft.requestId ? draft : { ...draft, requestId: crypto.randomUUID() }
    // Saved before it is sent: after a lost connection the same message is never given twice.
    localStorage.setItem(DRAFT, JSON.stringify(pending)); setDraft(pending); setBusy(true); setStatus('')
    try {
      await askKing({ requestId: pending.requestId!, text: pending.text, images: pending.images.map(image => image.id), selectedId: chat?.id })
      setDraft(empty); follow.current = true; setShowJump(false); requestAnimationFrame(toEnd)
    } catch (error) {
      if (error instanceof MobileError && error.status < 500) { setDraft({ ...pending, requestId: undefined }); setStatus(error.message) }
      else { setStatus('Not confirmed yet. Retry is safe: King gets this message only once.'); void loadKing() }
    } finally { setBusy(false) }
  }
  async function attach(files: File[]) {
    if (!files.length || uploading || locked) return
    if (draft.images.length + files.length > 12) { setStatus('Attach up to 12 images per message.'); return }
    setUploading(true); setStatus('Saving images to your computer…')
    try { for (const file of files) { const image = await uploadMobileImage(file); setDraft(current => ({ ...current, images: [...current.images, image] })) } setStatus('') }
    catch (error) { setStatus(error instanceof Error ? error.message : String(error)) }
    finally { setUploading(false); if (picker.current) picker.current.value = '' }
  }
  function addVoice(text: string, recordingId: string) {
    if (draft.voiceIds?.includes(recordingId)) return
    const next = { ...draft, text: draft.text ? `${draft.text}${/\s$/.test(draft.text) ? '' : '\n'}${text}` : text, voiceIds: [...(draft.voiceIds || []), recordingId].slice(-20) }
    localStorage.setItem(DRAFT, JSON.stringify(next)); setDraft(next); setStatus('')
  }
  const suggest = (text: string) => { setDraft({ ...draft, text }); field.current?.focus() }
  const working = kingBusy(king.exchanges)
  return <main className="mobile-king">
    <p className="mobile-king-state" role="status"><span className={`mobile-state ${connected && working ? 'working' : ''}`}>{!connected ? 'Reconnecting' : working ? 'Working' : 'Ready'}</span>{king.agent && <small>Answers with {king.agent}</small>}</p>
    <div className="mobile-message-pane"><div className="mobile-messages" ref={box} onScroll={() => { const element = box.current; if (!element) return; follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80; setShowJump(!follow.current) }}>
      {king.exchanges.map((item, index) => <Exchange key={item.id} item={item} first={!index || day(item.at) !== day(king.exchanges[index - 1].at)} open={openLink} />)}
      {!king.exchanges.length && (king.loaded ? <div className="mobile-king-empty"><Crown size={54} /><h2>One message. All your agents.</h2><p>King finds chats, starts new ones, passes on what you write and tells you what needs you.</p>{suggestions.map(text => <button key={text} disabled={locked} onClick={() => suggest(text)}>{text.trim()}{text.endsWith(' ') && '…'}</button>)}</div> : !king.error && <p className="mobile-history-note">Loading the conversation…</p>)}
    </div>{showJump && <button className="mobile-jump-latest" onClick={() => { follow.current = true; setShowJump(false); toEnd() }}><Icon name="down" size={16} />Jump to latest</button>}</div>
    {king.questions[0] && <KingQuestion key={king.questions[0].id} question={king.questions[0]} answer={yes => answerKing(king.questions[0].id, yes)} primary="mobile-king-yes" secondary="mobile-king-no" />}
    {king.error && connected && <p className="mobile-error" role="alert">{king.error}<button onClick={() => void loadKing()}>Try again</button></p>}
    <form className="mobile-composer mobile-king-composer" onSubmit={event => { event.preventDefault(); void send() }}>
      {!!draft.images.length && <div className="mobile-image-chips">{draft.images.map(image => <span key={image.id}><Icon name="attach" size={13} /><span>{image.name}</span><button type="button" aria-label={`Remove ${image.name}`} disabled={locked} onClick={() => setDraft({ ...draft, images: draft.images.filter(item => item.id !== image.id) })}>×</button></span>)}</div>}
      <textarea ref={field} rows={1} aria-label="Message King" placeholder="Tell King what to do…" maxLength={30000} value={draft.text} disabled={locked} onChange={event => { setDraft({ ...draft, text: event.target.value }); setStatus('') }} onPaste={event => { const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/')); if (files.length) { event.preventDefault(); void attach(files) } }} />
      <div className="mobile-compose-actions"><input ref={picker} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onChange={event => void attach(Array.from(event.target.files || []))} /><button type="button" className="mobile-icon" aria-label="Attach images" disabled={!connected || uploading || locked} onClick={() => picker.current?.click()}><Icon name="attach" /></button><VoiceInput id="king" connected={connected} disabled={locked} config={dictation} onText={addVoice} onBusy={setVoiceBusy} /><button className="mobile-icon mobile-send" type="submit" aria-label={busy ? 'Sending…' : draft.requestId ? 'Retry' : 'Send to King'} disabled={!connected || busy || uploading || voiceBusy || (!draft.text.trim() && !draft.images.length)}><Icon name="send" /></button><span>{!connected ? 'Offline · draft saved' : chat ? `“This chat” means ${chat.name}` : ''}</span></div>
      {status && <div className="mobile-send-status" role="status">{status}{draft.requestId && !busy && <button type="button" onClick={() => { setDraft({ ...draft, requestId: undefined }); setStatus('') }}>Edit</button>}</div>}
    </form>
  </main>
}
