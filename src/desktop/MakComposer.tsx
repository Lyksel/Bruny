import { useLayoutEffect, useRef, useState } from 'react'
import { api, uploadImage, transcribeDesktopAudio } from './client'
import { Icon } from './Icons'
import { ZoomImage } from '../components/ImagePreview'
import type { Preview } from './types'

import VoiceInput from '../mobile/VoiceInput'
import { useDictation } from './useDictation'

const maxImages = 12
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

/** King's message field. `tools` holds what stands between the attachments and the send button. */
export default function MakComposer({ connected, sending, draft, setDraft, field, tools, onSend }: {
  connected: boolean
  sending: boolean
  draft: string
  setDraft: React.Dispatch<React.SetStateAction<string>>
  field: React.RefObject<HTMLTextAreaElement | null>
  tools: React.ReactNode
  onSend: (text: string, images: string[]) => Promise<void>
}) {
  const [voiceBusy, setVoiceBusy] = useState(false)
  const { info: dictation } = useDictation()
  const [images, setImages] = useState<Preview[]>([])
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const voiceIds = useRef(new Set<string>())
  const busy = useRef(false)
  const picker = useRef<HTMLInputElement>(null)
  const disabled = sending || uploading || !connected

  // The field grows with its text, up to the limit in king.css. While the panel is hidden it has no size.
  const form = useRef<HTMLFormElement>(null)
  const grow = () => { const node = form.current?.querySelector('textarea'); if (!node) return; node.style.height = 'auto'; if (node.scrollHeight) node.style.height = `${node.scrollHeight}px` }
  useLayoutEffect(grow, [draft])

  async function attach(files: File[]) {
    if (!files.length || disabled || busy.current) return
    if (images.length + files.length > maxImages) { setError(`Attach up to ${maxImages} images per message.`); return }
    busy.current = true; setUploading(true); setError('')
    try {
      for (const file of files) {
        const saved = await uploadImage(file)
        const preview = await api<Preview>(`/preview?path=${encodeURIComponent(saved.path)}`)
        setImages(previous => [...previous, preview])
      }
    } catch (error) { setError(message(error)) }
    finally { busy.current = false; setUploading(false) }
  }

  async function send(event: React.FormEvent) {
    event.preventDefault()
    if (disabled || voiceBusy || busy.current || (!draft.trim() && !images.length)) return
    const text = draft, attached = images
    busy.current = true; setError(''); setDraft(''); setImages([])
    try { await onSend(text.trim() || 'Please review the attached images.', attached.map(image => image.path)) }
    catch (error) {
      // Nothing is lost: the message comes back, before what was typed in the meantime.
      setDraft(current => current ? `${text}\n${current}` : text); setImages(current => [...attached, ...current]); setError(message(error))
    } finally { busy.current = false }
  }

  return <div className="king-compose">
    {error && <div className="king-error" role="alert"><span>{error}</span><button type="button" className="desk-icon" aria-label="Dismiss message error" onClick={() => setError('')}><Icon name="close" size={14} /></button></div>}
    <form ref={form} onSubmit={send}>
      {images.length > 0 && <div className="king-images" aria-label="Attached images">{images.map(image => <div key={image.path}>
        <ZoomImage src={image.url} alt={image.name} />
        <button type="button" title={`Remove ${image.name}`} aria-label={`Remove ${image.name}`} disabled={disabled} onClick={() => setImages(previous => previous.filter(item => item.path !== image.path))}><Icon name="close" size={11} /></button>
      </div>)}</div>}
      <input ref={picker} type="file" hidden multiple accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" aria-label="Choose images for King" onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; void attach(files) }} />
      <textarea ref={field} value={draft} rows={1} onFocus={grow} onChange={event => setDraft(event.target.value)} placeholder="Tell King what to do…" aria-label="Message King" aria-describedby="king-compose-hint" disabled={!connected}
        onPaste={event => { const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/')); if (files.length) { event.preventDefault(); void attach(files) } }}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} />
      <div className="king-tools">
        <button type="button" className="desk-icon" title="Attach images" aria-label="Attach images" disabled={disabled} onClick={() => picker.current?.click()}><Icon name="attach" size={16} /></button>
        <VoiceInput id="desktop-mak" connected={connected} disabled={disabled} config={dictation} hotkey transcriber={transcribeDesktopAudio} onBusy={setVoiceBusy} onText={(text, recordingId) => { if (voiceIds.current.has(recordingId)) return; voiceIds.current.add(recordingId); setDraft(current => current ? `${current}\n${text}` : text) }} />
        {tools}
        <button type="submit" className="king-send" title="Send to King" aria-label="Send to King" disabled={disabled || voiceBusy || (!draft.trim() && !images.length)}><Icon name="send" size={16} /></button>
      </div>
    </form>
    <p className="king-hint" id="king-compose-hint" role="status">{uploading ? 'Saving images in inbox…' : 'Enter to send · Shift+Enter for a new line · Paste images'}</p>
  </div>
}
