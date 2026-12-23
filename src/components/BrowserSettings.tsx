import { useEffect, useRef } from 'react'
import ThemePicker from './ThemePicker'
import { Icon } from '../desktop/Icons'
import type { ThemeTarget } from '../lib/workspace-theme'

export default function BrowserSettings({ target = 'workspace' }: { target?: ThemeTarget }) {
  const panel = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (panel.current?.open && !panel.current.contains(event.target as Node)) panel.current.open = false }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [])
  return <details ref={panel} className="browser-settings" onKeyDown={event => { if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus() } }}>
    <summary role="button" aria-label={target === 'chat' ? 'Chat appearance' : 'Workspace settings'} title={target === 'chat' ? 'Appearance' : 'Settings'}>{target === 'chat' ? <><Icon name="palette" size={19} /><span>Colors</span></> : 'Settings'}</summary>
    <div className="browser-settings-panel"><h2>Appearance</h2><ThemePicker target={target} /></div>
  </details>
}
