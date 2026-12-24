import { lazy, Suspense, useEffect, useState } from 'react'
import { api, dismissError, openSettings, sendEvent, startDesktop, surface, useDesktopPart } from './client'
import VoiceDock from './VoiceDock'
import KingQuestion from '../components/KingQuestion'
import { Icon, Nose } from './Icons'
import './desktop.css'
import './bruny.css'

const Chats = lazy(() => import('./Chats'))
const WorkspaceView = lazy(() => import('./WorkspaceView'))
const ChatSettings = lazy(() => import('./ChatSettings'))

// The app shell creates the second window hidden. It loads nothing until somebody opens it.
function useAwake() {
  const [awake, setAwake] = useState(() => surface === 'chats' || document.visibilityState === 'visible' || document.hasFocus())
  useEffect(() => {
    if (awake) return
    const wake = () => { if (document.visibilityState === 'visible' || document.hasFocus()) setAwake(true) }
    const events = ['focus', 'pointerdown', 'keydown', 'resize'] as const
    events.forEach(name => window.addEventListener(name, wake)); document.addEventListener('visibilitychange', wake)
    return () => { events.forEach(name => window.removeEventListener(name, wake)); document.removeEventListener('visibilitychange', wake) }
  }, [awake])
  return awake
}

export default function DesktopApp() {
  const { ready, connected, error, settingsPage, question } = useDesktopPart(state => ({ question: state.kingQuestions[0], ready: state.ready, connected: state.connected, error: state.error, settingsPage: state.settingsPage }))
  const awake = useAwake()
  useEffect(() => { if (awake) void startDesktop() }, [awake])
  useEffect(() => {
    const route = () => sendEvent({ type: 'workspace-route', route: location.hash })
    window.addEventListener('hashchange', route)
    return () => window.removeEventListener('hashchange', route)
  }, [])
  if (!ready) return <div className="desktop-boot"><Nose size={70} /><h1>Bruny</h1><p>{error || (surface === 'chats' ? 'Opening your chats…' : 'Opening your workspace…')}</p>{error && <button className="desk-secondary" onClick={() => startDesktop()}>Reconnect</button>}</div>
  return <div className={`desktop-root ${surface}-root`}>
    <Suspense fallback={<div className="desktop-boot"><Nose size={50} /></div>}>{surface === 'chats' ? <Chats /> : <WorkspaceView />}</Suspense>
    {surface !== 'chats' && settingsPage && <Suspense fallback={null}><ChatSettings page={settingsPage} close={() => openSettings(null)} /></Suspense>}
    {error && <div className="desktop-error" role="alert"><span>{error}</span><button onClick={dismissError} aria-label="Dismiss error"><Icon name="close" size={16} /></button></div>}
    {question && <div className="desk-scrim king-question-scrim"><div className="desk-dialog"><KingQuestion key={question.id} question={question} answer={yes => api('/coordinator/answer', { id: question.id, yes })} primary="desk-primary" secondary="desk-secondary" /></div></div>}
    {!connected && <div className="desktop-offline">Reconnecting to the local service…</div>}
    {surface !== 'chats' && <VoiceDock />}
  </div>
}
