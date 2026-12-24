import { useEffect, useRef } from 'react'
import AccountsSection from './AccountsSection'
import { keepOnTop, openSettings, surface, useDesktop } from './client'
import { Icon } from './Icons'
import McpPanel from './McpPanel'
import PhoneSettings from './MobileAccess'
import SetupSection from './SetupSection'
import { UpdatesSection } from './AppUpdates'
import { AppearanceSection, ChatsSection, ComputersSection, ProjectsSection, SpeechSection, ThisChatSection, WorkspaceSection } from './SettingsSections'
import { orderedChats } from './chatOrder'
import type { SettingsPage } from './types'

const pages: [SettingsPage, string, string][] = [['chats', 'chats', 'All chats'], ['chat', 'terminal', 'This chat'], ['projects', 'folder', 'Projects'], ['accounts', 'user', 'Accounts'], ['computers', 'computer', 'Computers'], ['workspace', 'home', 'Workspace'], ['mcp', 'mcp', 'MCP'], ['appearance', 'palette', 'Appearance'], ['speech', 'mic', 'Speech'], ['phone', 'phone', 'Phone'], ['updates', 'refresh', 'Updates'], ['setup', 'help', 'What is missing']]

/** Every setting of the app, for chats and Workspace: a view of its own below the main navigation. */
export default function ChatSettings({ page, close }: { page: SettingsPage; close: () => void }) {
  const { sessions, selectedId, onTop, updates } = useDesktop()
  const open = orderedChats(sessions), session = open.find(item => item.id === selectedId) || open[0]
  // In a narrow window the sections are one row that scrolls sideways.
  const nav = useRef<HTMLElement>(null)
  useEffect(() => { void nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [page])
  return <section className="settings-dialog" aria-label="Settings">
    <div className="desk-dialog-heading"><h2>Settings</h2><button className="desk-icon" onClick={close} title="Leave Settings" aria-label="Close settings"><Icon name="close" /></button></div>
    <div className="settings-body">
      <nav ref={nav} aria-label="Settings sections">{pages.filter(([id]) => id === 'chat' ? session : id !== 'updates' || updates).map(([id, icon, label]) => <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => openSettings(id)}><Icon name={icon} size={17} /><span>{label}</span></button>)}</nav>
      <div className="settings-scroll" key={page}>
        {page === 'setup' && <SetupSection />}
        {page === 'updates' && <UpdatesSection />}
        {page === 'accounts' && <AccountsSection />}
        {page === 'computers' && <ComputersSection />}
        {page === 'phone' && <section><h3>Phone</h3><PhoneSettings /></section>}
        {page === 'projects' && <ProjectsSection />}
        {page === 'chat' && session && <ThisChatSection key={session.id} session={session} close={close} />}
        {page === 'chats' && <ChatsSection />}
        {page === 'workspace' && <WorkspaceSection />}
        {page === 'mcp' && <McpPanel key={session?.cwd} session={session} />}
        {page === 'appearance' && <AppearanceSection onTop={surface === 'chats' ? { value: onTop, change: keepOnTop } : undefined} />}
        {page === 'speech' && <SpeechSection />}
      </div>
    </div>
  </section>
}
