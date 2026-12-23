import { useState } from 'react'
import type { ChatSession, OpenAnswers, OpenQuestion } from '../desktop/types'
import { Icon } from '../desktop/Icons'
import OpenQuestionBody from '../components/OpenQuestion'
import { questionTitles } from '../lib/places'
import { mobileApi, MobileError, startMobile } from './client'

/** Collecting from and copying to another computer takes a while. */
const PATIENCE = 180_000
type Start = (answers: OpenAnswers) => Promise<ChatSession>
export interface Asked { start: Start; cwd: string; question: OpenQuestion; answers: OpenAnswers }
/** Opens or resumes a chat; a question from the computer is asked here on the phone. */
export function useStartChat(opened: (id: string) => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [asked, setAsked] = useState<Asked | null>(null)
  async function begin(start: Start, cwd: string, answers: OpenAnswers = {}) {
    setBusy(true); setError('')
    try { const session = await start(answers); setAsked(null); await startMobile(); opened(session.id); return true }
    catch (problem) {
      if (problem instanceof MobileError && problem.details) setAsked({ start, cwd, question: problem.details, answers })
      else { setAsked(null); setError(problem instanceof DOMException && problem.name === 'TimeoutError' ? 'This takes longer than usual. The chat appears in the list when it is ready.' : problem instanceof Error ? problem.message : String(problem)) }
      return false
    } finally { setBusy(false) }
  }
  const create = (data: object, cwd: string) => begin(answers => mobileApi<ChatSession>('/sessions', { ...data, ...answers }, undefined, PATIENCE), cwd)
  const resume = (session: ChatSession) => begin(answers => mobileApi<ChatSession>(`/sessions/${session.id}/resume`, answers, undefined, PATIENCE), session.cwd)
  const question = asked && <div className="mobile-modal-backdrop"><section className="mobile-modal" role="dialog" aria-modal="true" aria-label={questionTitles[asked.question.kind]}>
    <header><h2>{questionTitles[asked.question.kind]}</h2><button type="button" className="mobile-icon" aria-label="Close question" onClick={() => setAsked(null)}><Icon name="close" /></button></header>
    <OpenQuestionBody question={asked.question} busy={busy} open={id => { setAsked(null); opened(id) }} answer={given => void begin(asked.start, asked.cwd, { ...asked.answers, ...given })} close={() => setAsked(null)} cancel={() => setAsked(null)}
      combine={async () => { const session = await mobileApi<ChatSession>('/combine', { cwd: asked.cwd }, undefined, PATIENCE); await startMobile(); opened(session.id) }} />
  </section></div>
  return { busy, error, setError, create, resume, question }
}
