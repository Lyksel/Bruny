import { Icon } from './Icons'
import PhoneSettings from './MobileAccess'
import { AppearanceSection, ChatsSection, ComputersSection, ProjectsSection, SpeechSection } from './SettingsSections'

/** The same settings as in the Chats window, one below the other. */
export default function WorkspaceSettings({ onClose }: { onClose: () => void }) {
  return <div className="files-panel workspace-settings"><header><h2>Settings</h2><button className="desk-icon" onClick={onClose} aria-label="Close settings"><Icon name="close" size={17} /></button></header>
    <div className="settings-scroll"><AppearanceSection first="workspace" /><ComputersSection /><section><h3>Phone</h3><PhoneSettings /></section><ProjectsSection /><ChatsSection /><SpeechSection /></div>
  </div>
}
