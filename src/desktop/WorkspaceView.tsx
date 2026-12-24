import App from '../App'
import FilesRail, { FilePreview } from './FilesRail'
import { useDesktopPart } from './client'

/** Cards, reports and files: inside the Chats window, or in a window of their own. */
export default function WorkspaceView() {
  const { preview, settings } = useDesktopPart(state => ({ preview: state.preview, settings: !!state.settingsPage }))
  return <><div className="workspace-surface" inert={settings}><App />{preview && <FilePreview file={preview} />}</div><FilesRail /></>
}
