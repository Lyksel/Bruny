import { useState } from 'react'
import type { OpenAnswers, OpenQuestion, OverlapQuestion } from '../desktop/types'
import { Icon } from '../desktop/Icons'
import { when } from '../lib/places'

/** The same project is open in a chat on the other computer. */
function ParallelWarning({ question, busy, open, proceed, cancel }: { question: Extract<OpenQuestion, { kind: 'parallel' }>; busy: boolean; open: (id: string) => void; proceed: () => void; cancel: () => void }) {
  const [chat] = question.chats
  const where = chat.host ? `on ${chat.host}` : 'on this computer'
  return <div className="open-question" role="alertdialog" aria-label="Already running on the other computer">
    <p><strong>{question.chats.length === 1 ? `“${chat.name}” is already running ${where}.` : `${question.chats.length} chats are already running ${where}.`}</strong></p>
    <p>It works on the same project. If both computers change the same files, their commits can conflict.</p>
    {question.chats.length > 1 && <ul>{question.chats.map(item => <li key={item.id}>{item.name}{item.working && ' · working'}</li>)}</ul>}
    <button type="button" className="desk-primary" autoFocus onClick={() => open(chat.id)}>Open that chat<Icon name="arrow" size={16} /></button>
    <div className="open-question-actions"><button type="button" disabled={busy} onClick={proceed}>{busy ? 'Starting…' : 'Start anyway'}</button><button type="button" onClick={cancel}>Cancel</button></div>
  </div>
}

const megabytes = (size: number) => size >= 1024 ** 3 ? `${(size / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(size / 1024 ** 2))} MB`

/** Both computers changed the same files. */
function OverlapDialog({ question, busy, combine, answer, close, cancel }: { question: OverlapQuestion; busy: boolean; combine: () => Promise<void>; answer: (given: OpenAnswers) => void; close: () => void; cancel: () => void }) {
  const [starting, setStarting] = useState(false), [error, setError] = useState('')
  const conflict = question.kind === 'conflict'
  const claude = () => { setStarting(true); combine().then(close, error => { setError(error instanceof Error ? error.message : String(error)); setStarting(false) }) }
  return <div className="open-question" role="alertdialog" aria-label="Changes on both computers">
    <p><strong>{conflict ? `You and ${question.host} changed the same lines.` : `${question.host} changed files you have not committed yet.`}</strong></p>
    <p>{conflict ? 'Both versions are kept. Claude can combine them in a new chat and asks you where it cannot decide.' : 'Your version is committed first, then both are combined. Nothing is overwritten.'}</p>
    <ul>{question.files.map(file => <li key={file} title={file}>{file}</li>)}{question.total > question.files.length && <li>…and {question.total - question.files.length} more</li>}</ul>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <button type="button" className="desk-primary" autoFocus disabled={busy || starting} onClick={() => conflict ? claude() : answer({ combine: true })}>{busy || starting ? 'Starting…' : conflict ? 'Let Claude combine them' : 'Commit mine & combine'}<Icon name="arrow" size={16} /></button>
    <div className="open-question-actions">{!question.elsewhere && <button type="button" disabled={busy || starting} onClick={() => answer({ stale: true })}>Start without that work</button>}<button type="button" onClick={cancel}>Cancel</button></div>
  </div>
}

/** The other computer could not be asked for its latest work. */
function StaleDialog({ question, busy, answer, cancel }: { question: Extract<OpenQuestion, { kind: 'stale' }>; busy: boolean; answer: (given: OpenAnswers) => void; cancel: () => void }) {
  return <div className="open-question" role="alertdialog" aria-label="Latest work not collected">
    <p><strong>The latest work from {question.host} could not be collected.</strong></p>
    <p>{question.message}</p>
    <p>Last collected: {when(question.lastAt)}. {question.running ? 'A chat was still running there, so newer work is likely.' : 'No chat was running there then.'}</p>
    <button type="button" className="desk-primary" autoFocus disabled={busy} onClick={() => answer({})}>{busy ? 'Checking…' : 'Try again'}<Icon name="arrow" size={16} /></button>
    <div className="open-question-actions"><button type="button" disabled={busy} onClick={() => answer({ stale: true })}>Start anyway</button><button type="button" onClick={cancel}>Cancel</button></div>
  </div>
}

/** A folder without Git gets a repository on this computer first. */
function SetupDialog({ question, busy, answer, cancel }: { question: Extract<OpenQuestion, { kind: 'setup' }>; busy: boolean; answer: (given: OpenAnswers) => void; cancel: () => void }) {
  const [exclude, setExclude] = useState<string[]>([])
  return <div className="open-question" role="alertdialog" aria-label="Set up sync">
    <p><strong>This folder is not in Git yet.</strong></p>
    <p>Bruny sets up Git here and copies the project to {question.host}. Nothing goes to GitHub.</p>
    <p>{question.complete ? '' : 'At least '}{question.files.toLocaleString('en-GB')} files · {megabytes(question.size)}</p>
    {!!question.heavy.length && <fieldset className="setup-heavy"><legend>Large. Untick what should stay only on this computer:</legend>{question.heavy.map(item => <label key={item.path} className="desk-check"><input type="checkbox" checked={!exclude.includes(item.path)} onChange={event => setExclude(event.target.checked ? exclude.filter(path => path !== item.path) : [...exclude, item.path])} /><span>{item.path}{item.directory && '/'}<small>{megabytes(item.size)}</small></span></label>)}</fieldset>}
    {!!question.nested.length && <p className="open-question-held">Own Git projects, not copied: {question.nested.join(', ')}</p>}
    <button type="button" className="desk-primary" autoFocus disabled={busy} onClick={() => answer({ setup: { exclude } })}>{busy ? 'Setting up…' : 'Set up sync & start'}<Icon name="arrow" size={16} /></button>
    <div className="open-question-actions"><button type="button" onClick={cancel}>Cancel</button></div>
  </div>
}

/** The project's own computer cannot take this chat now. */
function PlaceDialog({ question, busy, answer, cancel }: { question: Extract<OpenQuestion, { kind: 'place' }>; busy: boolean; answer: (given: OpenAnswers) => void; cancel: () => void }) {
  return <div className="open-question" role="alertdialog" aria-label="Computer not available">
    <p><strong>This project usually runs on {question.host}.</strong></p>
    <p>{question.message}</p>
    <button type="button" className="desk-primary" autoFocus disabled={busy} onClick={() => answer({})}>{busy ? 'Checking…' : 'Try again'}<Icon name="arrow" size={16} /></button>
    <div className="open-question-actions"><button type="button" disabled={busy} onClick={() => answer({ location: 'local' })}>Start on this computer</button><button type="button" onClick={cancel}>Cancel</button></div>
  </div>
}

/** Everything the service can ask before it opens or resumes a chat. `answer` adds to the answers given so far. */
export default function OpenQuestionBody({ question, busy, combine, open, answer, close, cancel }: { question: OpenQuestion; busy: boolean; combine: () => Promise<void>; open: (id: string) => void; answer: (given: OpenAnswers) => void; close: () => void; cancel: () => void }) {
  return question.kind === 'parallel' ? <ParallelWarning question={question} busy={busy} open={open} proceed={() => answer({ allowParallel: true })} cancel={cancel} />
    : question.kind === 'uncommitted' ? <CommitQuestion question={question} busy={busy} answer={(commit, alwaysCommit) => answer({ commit, alwaysCommit })} cancel={cancel} />
    : question.kind === 'stale' ? <StaleDialog question={question} busy={busy} answer={answer} cancel={cancel} />
    : question.kind === 'place' ? <PlaceDialog question={question} busy={busy} answer={answer} cancel={cancel} />
    : question.kind === 'setup' ? <SetupDialog question={question} busy={busy} answer={answer} cancel={cancel} />
    : <OverlapDialog question={question} busy={busy} combine={combine} answer={answer} close={close} cancel={cancel} />
}

/** Uncommitted files stay on this computer unless they are committed first. */
function CommitQuestion({ question, busy, answer, cancel }: { question: Extract<OpenQuestion, { kind: 'uncommitted' }>; busy: boolean; answer: (commit: boolean, always: boolean) => void; cancel: () => void }) {
  const [always, setAlways] = useState(false)
  return <div className="open-question" role="alertdialog" aria-label="Uncommitted changes">
    <p><strong>{question.total === 1 ? '1 file is' : `${question.total} files are`} not committed yet.</strong></p>
    <p>{question.host} only receives committed work.</p>
    <ul>{question.files.map(file => <li key={file} title={file}>{file}</li>)}{question.total > question.files.length && <li>…and {question.total - question.files.length} more</li>}</ul>
    {!!question.held.length && <p className="open-question-held">Never committed automatically: {question.held.join(', ')}</p>}
    <label className="desk-check"><input type="checkbox" checked={always} onChange={event => setAlways(event.target.checked)} /><span>Always commit automatically<small>For this project. Change it in Settings.</small></span></label>
    <button type="button" className="desk-primary" autoFocus disabled={busy} onClick={() => answer(true, always)}>{busy ? 'Starting…' : 'Commit & start'}<Icon name="arrow" size={16} /></button>
    <div className="open-question-actions"><button type="button" disabled={busy} onClick={() => answer(false, false)}>Start without these changes</button><button type="button" onClick={cancel}>Cancel</button></div>
  </div>
}
