import { useState } from 'react'
import type { KingQuestion as Question } from '../desktop/types'

/** King waits for this answer. "No" has the focus, so Enter alone never ends or removes anything. */
export default function KingQuestion({ question, answer, primary, secondary }: { question: Question; answer: (yes: boolean) => Promise<unknown>; primary: string; secondary: string }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const give = (yes: boolean) => { setBusy(true); setError(''); answer(yes).catch(error => { setError(error instanceof Error ? error.message : String(error)); setBusy(false) }) }
  return <div className="king-question" role="alertdialog" aria-label={question.title} onKeyDown={event => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); give(false) } }}>
    <strong>{question.title}</strong><p>{question.text}</p>
    {error && <p className="king-question-error" role="alert">{error}</p>}
    <div><button type="button" className={secondary} autoFocus disabled={busy} onClick={() => give(false)}>No</button><button type="button" className={primary} disabled={busy} onClick={() => give(true)}>{question.yes}</button></div>
  </div>
}
