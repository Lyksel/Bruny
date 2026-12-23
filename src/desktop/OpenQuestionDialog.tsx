import type { OpenAnswers, OpenQuestion } from './types'
import OpenQuestionBody from '../components/OpenQuestion'
import { questionTitles } from '../lib/places'
import { combineWithClaude } from './combineWork'
import { Icon } from './Icons'

export default function OpenQuestionDialog({ question, busy, cwd, open, answer, close, cancel }: { question: OpenQuestion; busy: boolean; cwd: string; open: (id: string) => void; answer: (given: OpenAnswers) => void; close: () => void; cancel: () => void }) {
  return <div className="desk-scrim" onClick={close}><div className="desk-dialog new-chat-dialog" onClick={event => event.stopPropagation()}>
    <div className="desk-dialog-heading"><h2>{questionTitles[question.kind]}</h2><button type="button" className="desk-icon" onClick={close} aria-label="Close"><Icon name="close" /></button></div>
    <OpenQuestionBody question={question} busy={busy} combine={async () => { if (question.kind === 'conflict' || question.kind === 'overlap') await combineWithClaude(question, cwd) }} open={open} answer={answer} close={close} cancel={cancel} />
  </div></div>
}
