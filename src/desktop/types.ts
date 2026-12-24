import type { ThemePreference } from '../../desktop/service/appearance.mjs'

export type AgentId = 'codex' | 'claude' | 'antigravity' | 'opencode' | 'kimi' | 'shell'
export type Effort = 'medium' | 'high' | 'xhigh' | 'max'
export interface AgentInfo { id: AgentId; label: string; color: string; available: boolean; subscription: boolean; /** Its desktop app is here, but not the terminal program Bruny starts. */ appOnly?: boolean }
/** One window of a provider's limits. */
export interface AccountLimit { label: string; used: number; resetsAt: string | null }
/** An account of an agent on this computer; `main` is the CLI's usual sign-in. */
export interface AccountInfo {
  id: string; agent: AgentId; name: string; main: boolean
  state?: 'ready' | 'signed-out' | 'expired' | 'missing' | 'unknown'; email?: string | null; plan?: string | null
  limits?: AccountLimit[]; measuredAt?: string; /** `browser` names the clean window its page opened in; null when there is none. */ signIn?: { running: boolean; url?: string | null; browser?: string | null; code?: boolean }
  /** The CLI keeps only this one. */ single?: boolean
}
export interface VoiceSetupInfo { items: { id: string; label: string; size: number; state: 'ready' | 'missing' | 'running' | 'failed'; step?: string; percent?: number | null; error?: string }[] }
export type SettingsPage = 'setup' | 'accounts' | 'computers' | 'phone' | 'updates' | 'projects' | 'chat' | 'chats' | 'workspace' | 'mcp' | 'appearance' | 'speech'
/** One line of Settings > What is missing. `command` and `signIn` are typed into a terminal, never run by themselves. */
export interface SetupItem { id: string; label: string; state: 'ready' | 'sign-in' | 'missing' | 'outdated' | 'unknown'; note: string; agent?: AgentId; command?: string; signIn?: string; guide?: string; optional?: boolean; /** Settings > Accounts can start its sign-in. */ account?: boolean }
export interface SetupInfo { items: SetupItem[]; checkedAt: string }
export interface ChatSession {
  id: string; name: string; agent: AgentId; cwd: string; bypass: boolean
  /** The footer menu can also choose low for a Claude chat. */
  effort?: Effort | 'low'
  /** The model chosen in the chat footer; the CLI's default when absent. */
  model?: string
  status: 'starting' | 'running' | 'stopped' | 'exited'; createdAt: string
  lastOutputAt: string | null; lastInputAt: string | null; nativeId: string | null
  attention: boolean; cols: number; rows: number; exitCode?: number | null
  activity: 'idle' | 'working' | 'waiting'; unread: boolean; completionVersion: number
  tabOrder: number; tabColor: string | null; group: string | null
  open: boolean; pinned: boolean; updatedAt: string; preview?: string; hasConversation?: boolean; restoreError?: string | null
  handoffSnooze?: { never?: boolean; until?: string } | null
  contextUsage?: ContextUsage
  /** Set when the agent runs on another computer of the owner. */
  remote?: { host: string; user: string; root?: string; tmux?: boolean }
  sync?: { state: string; message?: string | null; at: string; details?: OverlapQuestion }
  connectionLost?: boolean
  /** Closed here while its computer could not be reached; it ends there at the next contact. */
  endThere?: boolean | 'everywhere'
  /** Closed on this device, still running where other devices have it open; their names. */
  stillOn?: string[]
  /** The account it uses; the usual one when absent. */
  account?: string
}
/** A computer the owner has set up, next to this one. */
export interface Computer { id: string; name: string; host: string; user: string; system?: 'windows' | 'posix' }
export interface ComputerStatus extends Computer { reachable: boolean; agents: AgentId[]; error?: string | null; /** Chats keep running there while this computer is off. */ continues?: boolean }
/** How a project's chats start, when that was fixed in Settings. */
export interface ProjectChoice { path?: string; agent?: AgentId; effort?: Effort; bypass?: boolean; place?: string; account?: string; fixed?: boolean }
export interface ComputersInfo { computers: ComputerStatus[]; defaultPlace: string; repository?: boolean; choice?: ProjectChoice; accounts?: AccountInfo[]; defaultAccounts?: Record<string, string> }
export interface ComputerTest extends Computer { os: string | null; git: string | null; /** Set when Git there is too old to combine work. */ gitNote?: string | null; agents: { id: AgentId; label: string; version: string | null; signedIn?: boolean }[]; tmux: string | null; memory: number | null; free: number | null; cores: number | null }
/** Both computers changed the same files; `prompt` lets an agent combine them. */
export interface OverlapQuestion { kind: 'overlap' | 'conflict'; host: string; total: number; files: string[]; prompt: string; elsewhere?: boolean }
/** Work on the other computer, by project. */
export interface RemoteProject { path: string; name: string; computer: string; state: string | null; message: string | null; lastAt: string | null; running: boolean; details: OverlapQuestion | null; news: { text: string; at: string } | null; /** Other versions put next to files here; stays until it was seen. */ beside: { text: string; files: string[]; at: string } | null }
export interface RemoteOverview { computers: (Computer & { reachable: boolean | null; running: number; /** Chats of projects that this computer does not have. */ others?: { name: string; project: string; agent: AgentId }[] })[]; projects: RemoteProject[] }
/** Answers to those questions, sent with the next try. */
export interface OpenAnswers { allowParallel?: boolean; commit?: boolean; alwaysCommit?: boolean; combine?: boolean; stale?: boolean; setup?: { exclude: string[] }; location?: 'local' }
/** What the service asks before it opens or resumes a chat. */
export type OpenQuestion =
  | OverlapQuestion
  | { kind: 'stale'; host: string; lastAt: string | null; running: boolean; message: string }
  | { kind: 'place'; host: string; message: string }
  | { kind: 'setup'; host: string; size: number; files: number; complete: boolean; heavy: { path: string; size: number; directory: boolean }[]; nested: string[] }
  | { kind: 'parallel'; chats: { id: string; name: string; host: string | null; working: boolean }[] }
  | { kind: 'uncommitted'; host: string; total: number; files: string[]; held: string[] }
export interface ContextUsage {
  usedTokens: number | null; limitTokens: number | null; source: AgentId
  updatedAt: string | null; reason: 'waiting' | 'compacted' | 'unavailable'
}
export interface RecentProject { path: string; name: string; sources: ('workspace' | 'mrmak' | 'claude' | 'codex')[]; pinned: boolean; lastUsedAt: string | null }
export interface Handoff { status: 'summarizing' | 'opening' | 'done' | 'failed'; error?: string | null; sessionId?: string | null; file?: string | null; at: string }
export interface Notice { id: string; sessionId: string; name: string; kind: string; text: string; at: string }
/** King may do this only after a yes. */
export interface KingQuestion { id: string; title: string; text: string; yes: string }
export interface Operation { id: string; text: string; status: string; result?: string; at: string; images?: string[] }
export interface Settings { defaultAgent: AgentId; /** The computer where Bruny keeps running for the phone. */ alwaysOn?: { computer: string; name: string; origin?: string }; defaultAccounts?: Record<string, string>; transcribeProvider?: 'local' | 'openai' | 'openrouter' | 'off'; defaultBypass: boolean; defaultEffort?: Effort; terminalFontSize?: number; terminalAppearance?: 'focus' | 'original'; workspaceTheme?: ThemePreference; chatTheme?: ThemePreference; workspaceRoute?: string | null; selectedId?: string | null; coordinatorEffort?: 'medium' | 'high'; /** Which agent answers as King, and with which model; without one the agent uses its own. */ coordinatorAgent?: AgentId; coordinatorModels?: Partial<Record<AgentId, string>>; voiceName?: string; voiceStyle?: string; handoffAfter?: number; handoffAt?: number; terminalOptionMeta?: boolean; collapsedGroups?: string[]; groupColors?: Record<string, string>; systemEvents?: SystemEventsMode; computers?: Computer[]; defaultPlace?: string; projects?: Record<string, ProjectChoice>; autoPull?: boolean; /** Get new versions of Bruny from GitHub; on unless switched off. */ autoUpdate?: boolean; autoGroupTabs?: boolean; autoCommitProjects?: string[] }
export type SystemEventsMode = 'full' | 'compact' | 'hidden'
export interface VoiceOwner { clientId: string; surface: 'chats' | 'workspace' }
export interface FileEntry { name: string; path: string; directory: boolean; size: number; modifiedAt: string | null }
export interface Folder { path: string; parent: string; entries: FileEntry[]; truncated: boolean; mode: string }
export interface FolderMapData { path: string; name: string; parent: string; size: number; complete: boolean; children: { name: string; path: string; directory: boolean; size: number; files: number }[] }
export interface Preview { path: string; name: string; size: number; kind: 'document' | 'image' | 'video' | 'audio' | 'text' | 'unsupported' | 'diff' | 'map'; url?: string; text?: string; revision?: string; reason?: string; map?: FolderMapData }
/** The version of Bruny in the project folder, next to the one that runs. Absent outside the app. */
export interface AppUpdate { step: string | null; running: string | null; ready: { id: string; version: string; builtAt: string } | null; problem: { id: string | null; message: string } | null; error: string | null; github: string | null; checkedAt: string | null }
export interface DesktopState {
  updates?: AppUpdate; /** Changes with every start of the service. */ instance?: string
  ready: boolean; connected: boolean; error: string | null; repo: string; contentBase: string
  agents: AgentInfo[]; accounts: AccountInfo[]; sessions: ChatSession[]; selectedId: string | null; notices: Notice[]
  settings: Settings; remote?: RemoteOverview; coordinator: string; /** The agent King uses while Settings has no choice. */ coordinatorAgent?: AgentId; voice: { configured: boolean; owner: VoiceOwner | null }
  operations: Operation[]; kingQuestions: KingQuestion[]; preview: Preview | null
  /** What the Chats window shows, and the page of Settings that is open. */
  view: 'chat' | 'workspace'; settingsPage: SettingsPage | null; onTop: boolean
  voiceHistory: { id: string; at: string; captions: { role: 'user' | 'assistant'; text: string; start: number; end: number }[] }[]
}
export interface ServiceEvent {
  updates?: AppUpdate; instance?: string
  type: string; name?: string; detail?: unknown; agents?: AgentInfo[]; accounts?: AccountInfo[]; id?: string; data?: string; sequence?: number; session?: ChatSession; sessions?: ChatSession[]
  selectedId?: string; sessionId?: string; state?: string; error?: string; notice?: Notice
  operation?: Operation; questions?: KingQuestion[]; settings?: Settings; voice?: VoiceSetupInfo; remote?: RemoteOverview; owner?: VoiceOwner | null; window?: string; route?: string; preview?: Preview; handoff?: Handoff
}
