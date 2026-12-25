# Changelog

## Unreleased

## 0.6.7 - 2026-12-25

- Download one Windows installer from the repository's own GitHub Releases. A `v*` tag builds it there, so no computer needs Rust or the C++ Build Tools.
- Keep Bruny up to date without building it by hand. Every start runs the version in the project folder and prepares it first when something changed there. While Bruny runs, it notices changes in the folder and new commits on GitHub, prepares them and offers **Restart now**; the windows stay open. A version that cannot be built or started leaves the last good one running and says why. See **Settings > Updates** and [updating](docs/updating.md).
- Give both windows and the phone a calmer look: neutral dark and light themes with one accent, plain buttons in place of gradients, project colors only on the folder, lighter labels, and King's crown drawn like the other icons. The other themes keep their colors.
- Meet **King**, formerly Talk to Bruny, with a crown at the top of Chats. King now starts chats on any of your computers and can do nearly everything you do by hand: History, tabs and groups, computers, accounts, project defaults, cards, files, settings, phone access and windows. Bruny's questions before a start come to you, not to King. Raising chat permissions, approving a phone and entering sign-in codes stay with you.
- Keep several Claude Code and Codex accounts under **Settings > Accounts** and choose one for every new chat, for a project or as the default, on the phone too. The page shows how much of each limit is used, for Claude Code too without an open chat. Bruny never switches accounts by itself. See [Several accounts](docs/accounts.md).
- Show every chat that runs on a shared computer as a tab on all your devices, whichever one started it, also after a restart. Closing a tab closes it on that device only; the chat keeps running where it is still open, and the last device to close it ends it. **End everywhere** stops it at once. After a start only chats that still run come back; the others wait in History. Settings names chats in projects this computer does not have.
- See chats that you closed here but that are still open on another device, before you start a new one: below the top bar and in **New chat**, with the device's name and **Close everywhere**. The line goes as soon as the chat is closed there.
- Send Ctrl and Shift combinations such as Ctrl S from the phone's Terminal, with common ones in one tap.
- Give the phone app a new look: sections at the bottom within thumb reach, status at a glance, the logo's colors, and an Android icon with shortcuts for New chat and Workspace.
- Sign in to an account in a browser window of its own that remembers no account, so your usual browser no longer picks the one it is already signed in to. A chat with an account that is not signed in opens that window first.
- See the usage limits of all accounts on the phone, above the chats and in its Settings.
- Write to **King** from the phone: his card above the chats shows whether he is working, and his answers open the chat or card they are about. From there he only does what the phone may do to chats. See [King on the phone](docs/mobile-access.md#king-on-the-phone).
- Choose **Codex, Claude Code or Antigravity** for King, under **Settings > Speech** or in its panel.
- Choose the **model** King uses, in King itself, from the list your agent offers. Bruny remembers it for each agent, and it applies from the next request.
- Give King a new look: a calm panel with message bubbles, one message field with everything in reach, readable answers with lists and links, and examples to start from. A failed message returns to the field.
- Fix a dead end after closing a chat whose other computer was not connected: an unexpected error no longer stops the whole service. The chat ends there at the next contact, and History says so until then. Codex and Kimi chats now end there at once, too.
- Set up local dictation and Read aloud with one button under **Settings > Speech**. Bruny uses a suitable Python from this computer or fetches one for itself, and shows the progress.
- Start with the chat. **Workspace** opens cards, reports and files in the same window, and **Chat** returns to the conversation with its draft. A second window is optional.
- Give **Settings** its own tab in the main navigation, in place of a window over the chat. The chat keeps its draft behind it, and it works in narrow windows too.
- Give the phone's **Settings** a page of its own too, in place of a panel over the chats. Back returns to the page or chat it was opened from, with its draft.
- Move the Workspace and MCP pages into the one Settings view. MCP also shows the servers of the open chat's project.
- Add **Settings > What is missing**: which agents, sign-ins and tools this and your other computers still need, with the official line to type. An installed app without its terminal program, such as Antigravity's, is named as such, and new installs appear without a restart.
- Start every new chat with the defaults from Settings. Choosing something else once no longer changes them, and what was used last in a project no longer counts.
- Ask **Where should it run?** after the plus of a project when there is more than one computer, on the phone too. The usual computer is chosen; Enter starts.
- Do less work: an unchanged conversation is no longer sent again every two seconds, events of other chats no longer redraw the open one, long conversations show their newest messages first, and a Workspace nobody opened loads nothing.
- Run lighter everywhere: Bruny starts faster, typing no longer redraws the window, only screens that changed are saved, and looking up the chats of a shared computer costs it next to nothing. The phone receives the app and its conversations compressed, keeps the app for the next start and asks only for what is new.
- Rename the app to **Bruny**, with its own logo for both windows, the taskbar, the phone and macOS. Chats, settings and the `.mrmak` folder stay where they are.
- Give every action in Chats a word next to its icon, all in one bar: New chat, Find, History, the state of your computers, King, Workspace, Settings and **Quit**.
- Ask three questions in New chat: what it is about, which project, who does the work. The rest stays under **More options**.
- Open every setting from the Chats window: Computers, Phone, Projects, This chat, All chats, Workspace, MCP, Appearance and Speech. The Options menu inside a chat is gone; right-click a tab for the quick ones.
- Sort tabs into **projects** (formerly groups) by default. A tab taken out of its project stays out, and Settings turns it off.
- Start a chat with the **plus** next to a project's name: same folder, with your defaults or what is fixed for the project in Settings. On the phone too.
- Use a more colorful Dark and Light theme, a color per project group and per card category.
- Run Claude Code, Codex, OpenCode, Antigravity and Kimi chats on any number of other computers over SSH, with Linux, macOS or Windows, from the normal Chats window or the phone. Add them in Settings; New chat then asks **Where?**. Work comes back as Git commits, directly between your computers. Conflicts and unsaved files are never overwritten. See [other computers](docs/remote-computer.md).
- Keep those chats working while this computer is off. They run in `tmux` there, commit after every turn, and reconnect by themselves.
- Bring all computers to the same state before every start: Bruny collects from each one, combines the work and hands it to the computer the chat runs on. It also collects at start, after sleep and every few minutes. If the other computer cannot be reached, Bruny says how old the work here is and asks before it starts.
- Combine changes from both computers: open changes are committed first when files overlap, and Claude can merge real conflicts in a new chat.
- Set up a local Git repository for a folder without one before it goes to the other computer. Large data can stay out.
- Copy files that Git ignores, such as exports and `.env`, back as well. A different file here stays, and the other version is added next to it.
- Ask about uncommitted changes before a remote chat, with an option to always commit them for that project. New files that look like credentials are left out.
- Warn before starting or resuming a chat while the same project is open in a chat on the other computer.
- Pull new commits before a new chat in a Git project when nothing conflicts. Turn it off in Settings.
- Answer **Yes** or **No** before King quits Bruny, stops a chat, closes one everywhere, goes back in one, moves a file to the recycle bin or removes an account. Bruny asks, not the agent behind King, and no answer is a no. On the phone the question appears there.
- Keep the notice about a different version that was added next to your file until you have seen it. The next sync used to clear it.
- Name a Git older than 2.38, here or on another computer, under **What is missing**, and before work is combined instead of failing in the middle.
- Never commit new `*.key`, `.npmrc` and `.netrc` files automatically, nor another computer's version of any credential file.
- Fix a loop on the other computer that could keep a processor busy for ever when its folder was gone.
- Update packages of the local service with known security problems.

## 0.6.6 - 2026-11-20

- Simplify New chat: the name field comes first, one agent dropdown replaces the six tiles, the permission choice stays visible, and project, folder, group, effort and resume are under **More options**, whose folded row shows the current folder, group and effort.
- Suggest a fresh chat by context occupancy (Off, 50, 70 or 85 percent; 70 by default) instead of message counts or transcript size. **Later** now waits 24 hours and **Not for this chat** lasts; both are saved with the chat, so restarts no longer bring the suggestion back. A suggestion that was off stays off.
- Change a Claude Code chat's model and reasoning effort from the chat footer. A change the CLI does not confirm, including a declined switch, keeps the previous model. Other agents open their own picker in the terminal.
- Notify paired phones when an agent finishes its turn or a chat starts waiting, with per-chat mute, no notification while a phone shows that chat, and no sends to idle, expired or revoked phones. Payloads carry only the chat's name and id, encrypted for the phone. Claude's automatic API retries no longer count as waiting; a turn stopped by an API error does.
- Show Git state, changed lines, the selected agent's reads and writes, diffs and a folder size map in Files. Git runs read-only with repository hooks, filter drivers, external diff and fsmonitor disabled.
- Show an optional cover, phase and progress on Workspace cards, on desktop and phone. Covers and icons must stay inside their card folder.

Thanks to @vanderleitelesjr for the footer model menu, phone notifications, Files insights and card covers. This release includes #82, #83, #85, #86 and #100.

## 0.6.5 - 2026-11-20

- Keep chat History through a power cut. The chat list is flushed to disk before it replaces the previous copy, and a second copy is kept in `sessions.json.bak`. If the list cannot be read on start, it is kept aside as `sessions.json.unreadable-<time>` and History loads from the backup instead of starting empty.
- Mark a chat as unread, or as read without opening it, from its tab's right-click menu. The mark survives restart and clears when the chat is opened.
- Copy and paste in the terminal also work when a dictation or automation tool sends Ctrl+C or Ctrl+V without a scan code, including on non-Latin keyboard layouts. The shortcut no longer reaches the agent CLI as `^C` or `^V`.
- Update the bundled hono and `@hono/node-server` to clear five moderate advisories, and update vite, zod, eslint and typescript-eslint in the build tools.

Thanks to @nsoth for the unread mark and the terminal shortcut fix. This release includes #97, #98 and #99.

## 0.6.4 - 2026-11-12

- Keep New chat compact. Agent selection, chat name and the permission checkbox stay visible; project, working folder, group, reasoning effort and native resume are under Advanced, closed by default. Existing defaults and entered values are preserved.
- Reduce typing lag in long Conversation histories by reusing rendered Markdown when a message has not changed.
- Keep Japanese IME confirmation in macOS/WebKit from sending a message, submitting an edit or accepting a slash command. Ordinary Enter and Shift+Enter keep their existing behavior.

Thanks to @noprops for the Conversation fixes. This release includes #90, #91 and #92.

## 0.6.3 - 2026-11-06

- Answer CLI questions in Conversation and on the phone, including multiple selections, typed answers and long option descriptions. Keep unread indicators and compaction messages current, and ignore terminal device replies when deciding whether you are typing.
- Read Antigravity and OpenCode conversations alongside Codex and Claude, with tool activity and media previews. Native history is read without changing the provider's database. Antigravity session discovery and context updates keep running while its transcript is attached.
- Show each chat's latest context occupancy, with unknown states when native data is missing or stale. Claude's model-based window is labelled as an estimate; OpenCode reports tokens without inventing a limit.
- Choose the default reasoning effort in Settings or New chat. Extra high remains the initial default, and existing chats and explicit choices keep their effort.
- Group tabs by project with one button. Custom names survive ungrouping, regrouping and app restart, including groups whose members are all open.
- Remove inherited Claude parent-session identity from new terminal chats while preserving user configuration. Recognize Antigravity 1.4.7 log suffixes and its print/streaming lifecycle messages without accepting arbitrary trailing text.
- Update the pinned setup-python action and add context/unread browser checks on Windows and macOS.
- Patch the bundled `@hono/node-server` dependency to 2.1.3 for [GHSA-rmxm-3fg6-px4f](https://github.com/advisories/GHSA-rmxm-3fg6-px4f).

Thanks to @vladimirstempel and @vanderleitelesjr for the contributions. This release includes #61, #62, #63, #64, #68, #70 and #71. The remaining feature stack is being split for separate review.

Phone Codex first-message delivery (#67) and OpenCode terminal touch navigation (#69) remain under investigation.

## 0.6.2 - 2026-10-29

- Give each report folder its own local origin. Pages of one report can frame and read each other again, so multi-page reports such as a project wiki show their articles. Other reports, the app and the repository grant stay on separate origins, a folder starts each session with empty browser storage, and reports cannot start workers or service workers.

## 0.6.1 - 2026-10-24

- Reduce unnecessary drawing in the sidebar logo and 3D viewer. Static models stop submitting frames, while camera controls, shading changes and restored graphics contexts still repaint.
- Update the Rust toolchain action to the reviewed commit pin.
- MCP lists the servers of Claude plugins that claude.ai syncs to the signed-in account (for example PDF Viewer), with the same on/off state Claude Code uses. claude.ai connectors are not stored on the computer, so the panel points to `/mcp` in a Claude chat for them.
- An empty MCP configuration file, as Antigravity creates before a server is added, no longer shows a read error in MCP.
- Add independent Workspace and Chat themes with thirteen named palettes: Codex / ChatGPT, Antigravity, Claude Code, and light/dark variants of Nordic, Forest, Sandstone, Ocean and Plum. Saved choices sync across windows and apply to standard reports, Conversation and Terminal without losing drafts or reconnecting the CLI. Reading text and action labels maintain at least 4.5:1 contrast.

- Restrict desktop HTML and SVG previews to the selected report folder, with expiring access and an opaque sandbox. Keep local report assets, theme changes and external links working.
- Keep desktop window credentials in memory, with native reload recovery. Bundle Inter and Fraunces locally so the app UI does not request Google Fonts.
- Limit phone pairing attempts per source, invalidate repeatedly guessed codes, and expire phones after 30 idle days.
- Enforce the selected permission default when the coordinator sends to or reopens an existing bypass chat.
- Preserve typographic apostrophes as literal text in Windows command shims and pasted shell paths.
- Refresh six service dependency versions to clear the current npm audit findings.
- Read optional mesh-generation credentials from the Hugging Face login or environment, and update the video downloader minimum version. The Linux glib dependency advisory remains an upstream follow-up, documented in SECURITY.md.

## 0.5.2 - 2026-10-18

- Group chat tabs with named, coloured headers. Drag or collapse a group, manage it from a tab's right-click menu, and find groups in History. Deleting a group keeps its chats. Pinned tabs retain their separate order.
- Add an optional Conversation view for Claude Code and Codex, with Markdown, images, attachments, dictation, local file previews, read aloud and command completion. Terminal remains available for native CLI controls. Double-click or press F2 to rename a tab.
- Answer CLI menus in Conversation with one-use approvals bound to the current process and full visible prompt. Changed commands, repeated submissions and changes during menu navigation are rejected.
- Edit sent Claude messages through its native rewind. Full message labels must match exactly; ambiguous shortened labels require choosing in the terminal.
- Clear sent command drafts before switching to Terminal, so returning to Conversation cannot restore a command that was already delivered.
- List recent projects in New chat, pin favourite folders and filter History by project. Paired phones can select listed folders. Optional fresh-chat suggestions save a handoff and continue with the same agent and permission settings.
- Read Codex 0.163 completed-item transcripts and follow native rewinds or `/new`. Use `--no-daemon` when supported so each terminal stays linked to its conversation. Show the active model and compact CLI/background-agent events.
- Mobile Terminal defaults to wrapping text, with Fit and Actual modes available. Add Workspace pull-to-refresh and Android Chrome/Edge back navigation. Preserve report positions without replaying a stale restore on fragment navigation.
- Improve macOS keyboard layouts, Option/Meta settings, clipboard, Retina drag/drop, downloads, Finder/Trash operations, recall shortcuts, CLI paths and process cleanup. Validate bundled Node and ad-hoc app signatures. Developer ID signing and notarization are not included.
- Improve macOS setup documentation and local voice installation. Preserve accented Whisper transcripts on Windows.
- Reset alternate-screen and mouse-capture modes before restarting a CLI; let Claude exit gracefully before the bounded hard-stop fallback.
- Accept quoted Windows installation paths when updating.
- Update five official GitHub Actions at verified commit pins. Keep release dependency jobs read-only, without persisted checkout credentials or automatic npm caching.

## 0.5.1 - 2026-10-14

- Add Antigravity CLI chats with Google sign-in, reasoning effort, per-chat native history recovery and MCP inventory. Install `agy` separately, then choose it in New chat. Model access remains controlled by Google.
- Harden release jobs: build with read-only tokens and no saved Git credentials, separate dependency checks from tag publication, pin Actions to full commit hashes and disable npm caches in release workflows. Dependabot tracks the pinned Actions.
- Update the optional img2threejs vision environment to Transformers 5.10.0. Pin Hugging Face model revisions and verify MediaPipe downloads with SHA-256, including cached files.
- Validate conversation IDs and voice coordinator chat options on the server. Read malformed HTML reports without repeated backtracking.
- Launch native Windows CLI executables directly, avoiding the encoded PowerShell wrapper that triggered the reported Norton block. Command scripts still use the full PowerShell path.
- Improve macOS support: native app/DMG packaging, Finder and Dock behavior, Command-key shortcuts, drag and drop, microphone permission and a bundled Node runtime. A login-shell timeout keeps launch responsive. CI archives retain executable permissions.
- Start Windows agent chats through the full PowerShell path, even when its folder is missing from PATH.
- Support CLI selection copy through OSC 52 after a foreground selection or Copy gesture. Background output and clipboard read requests are rejected.
- Add `Setup.ps1 -Mode Update` for source builds. Run it in an external PowerShell window; it waits for you to quit, preserves custom installation folders and restarts the same repository.
- Improve mobile navigation and reconnect after sleep. Keep independent chat, report tab and scroll positions, including after reload. A message can reference the current report without attaching its contents.
- Preview and download shared conversation images and videos through paired, scoped access. Images support zoom and pan. Recent activity starts collapsed.
- Add optional local Whisper dictation on desktop and mobile, with one provider setting and recoverable recordings. Desktop dictation inserts text without pressing Enter. Updates preserve existing providers, models and appearance choices.
- Add optional local Read aloud with Michael and Emma voices. Cross-platform Python setup uses pinned model files and SHA-256 checks. No models are downloaded at app startup, and no cloud fallback is automatic.

- Click a card's status dot in the desktop Workspace to set Active, Done or Archived, change its category, or pin it. Changes save immediately; archived cards keep their files and can be restored through search or Show archive.
- Retry card saves when Windows briefly locks the registry, preserving the latest metadata and cleaning up unsuccessful temporary writes.
- Add left/right terminal arrows on phones for CLI menus such as reasoning effort. Keep all keys visible with touch-sized buttons that wrap on narrow screens.
- Close an agent chat from the phone after confirmation. Its desktop tab closes too; the saved conversation stays in History and the phone retains its unsent draft.

Thanks to @pbau3r-sfdy, @serhat1akman and @redDwarf03 for the contributions and reports. Outstanding security work remains tracked separately; this release does not close the full security review.

## 0.5.0 - 2026-10-09

- Resolve Windows short paths and linked repository roots before checking mobile report boundaries; external folders remain blocked.
- Keep mobile chat cards within the screen when previews contain long links or file paths; prevent sideways drift of the chat list.
- Dictate mobile messages with a microphone button, review the transcript before sending, and recover or download recordings after a failed transcription. Optional OpenRouter/OpenAI transcription uses keys on the computer.
- Allow QR scanners to open the mobile connection page, while keeping cross-site API requests, embedded pages and sockets blocked.
- Prepare Linux AppImages with a readable/executable launcher, verify final package permissions and run the bundled Node as a different user before upload. Pin Ubuntu 22.04 for a stable glibc baseline and remove the redundant Linux suffix from AppImage filenames.
- Connect a phone from Chats with a private Tailscale route, a short-lived QR code and desktop approval. View and revoke paired devices in the same panel.
- Read Codex and Claude conversations, use a live terminal view for supported agents, and send messages or images from a mobile web app. Desktop and phone selections stay independent.
- Keep drafts per chat and recover deliveries with persisted message receipts. Opening a phone never changes desktop terminal dimensions.
- Read Workspace HTML and Markdown reports through isolated previews with image enlargement and downloads. Add mobile checks to the shared Claude and Codex authoring skill.
- Update patched source-map-js and smol-toml dependencies.
- Update the MCP SDK to 1.32.1, which includes the OAuth credential issuer fix.

## 0.4.19 - 2026-10-05

- Talk to Mak now accepts pasted screenshots and attached images. Preview or
  remove them before sending; failed requests keep the draft and attachments.
  Codex receives the images as image inputs, and copies stay in your inbox.
- Shift+Enter adds a new line in Talk to Mak. Enter sends the message, and
  text composition with an input method does not submit it accidentally.
- Microphone and message errors can be dismissed. Closing an error does not
  request microphone access again.
- Coordinator-created chats respect the permission level selected in the UI.
  Project MCP connection checks also respect the agent's saved approval state.
- Added optional offline asset delivery manifests from
  [zedarvates](https://github.com/zedarvates) in
  [PR #11](https://github.com/witnesstodark/mr-mak-workspace/pull/11).
  Build a file manifest or verify a delivery's sizes and hashes without an
  account or network request. See the [manifest guide](scripts/asset-delivery/README.md).

**Update:** finish active tasks, quit Mr. Mak, then install the new package.
For a source build, follow the [update guide](docs/updating.md). The optional
manifest tool comes from the repository update. This release addresses #13,
#14 and #15; the taskbar-icon report (#16) and the wider security review (#5)
remain open.

## 0.4.18 - 2026-10-04

- Added Linux desktop packaging and release build automation, contributed by
  [rluders](https://github.com/rluders) in [PR #8](https://github.com/witnesstodark/mr-mak-workspace/pull/8).
- Added a project-adapter foundation with generic and Godot project detection,
  metadata, relevant files and optional editor/run commands when Godot is installed.
- Added optional Markdown knowledge sources with resolved-path boundary checks,
  plus integration-provider foundations. No external account is connected by default.
- Preserved Windows startup with canonical paths and OpenCode version detection,
  command discovery and session recovery during the platform refactor.
- Release assets now use a dedicated staging folder and explicit repository
  selection. The browser check retains card-loading coverage without HMR.

**Update:** quit Mr. Mak after active tasks finish and install the new Windows
package. Existing projects, chat history and settings remain in place. For
Preview or a source build, merge the update and follow [the update guide](docs/updating.md).
Linux packaging is covered by CI; macOS build automation is included but has
not been interactively validated. This release includes the 0.4.17 reading themes.

## 0.4.17 - 2026-10-02

- Added Dark, Light and System in Settings > Appearance. Light uses dark text
  on white across Workspace navigation, Files, Markdown and standard reports.
  Browser Preview also has a Settings button with the same theme choices.
- Theme changes apply immediately, persist after restart and preserve a report's
  scroll position and edits. System follows the device theme. Terminal palettes,
  images and custom game designs keep their own colors.

- Fixed browser preview failing to open every card after the normal setup
  created `public/workspace`. Shared report CSS now goes through the app's
  stylesheet pipeline instead of being requested as a JavaScript module.
- Fixed image dialogs closing immediately in development mode and kept them
  outside Markdown paragraphs, so enlarged images remain usable.
- Removed the Vite `__dirname` warning and clarified that Rust is needed only
  when compiling the native desktop app, not for browser preview.
- Browser checks now run the same workspace-link setup as `npm run dev`, and
  verify card navigation, shared dialog styling and recovery after a failed load.

**Update:** finish active tasks, quit Mr. Mak and install the Windows update.
For browser preview, merge the latest source, stop your Preview server, then
run `Setup.ps1 -Mode Preview` again and reload the browser. Dark remains the
default. Issue #1 stays open for confirmation from the reporter.

## 0.4.16 - 2026-10-01

- Added OpenCode to New chat, History and the default-agent setting. It runs the
  installed native CLI with its own providers, account login and model settings.
- OpenCode conversations keep their native session IDs for close/reopen and app
  restart. Native activity drives the working glow and unread completion marker.
  OpenCode 1.x and 2.x have separate observers; v2 terminals use private servers.
- OpenCode uses the existing tab colors, pinning, file drops, clipboard images,
  copy controls and fullscreen terminal scrolling. Voice can open OpenCode chats.
- Clarified subscription setup in README, Help and the setup guide. Claude Code
  and Codex can use eligible existing subscriptions without an API key. Optional
  voice uses a separately billed OpenAI API connection. OpenCode's selected
  providers determine its own authentication and billing.
- Setup now accepts OpenCode as the primary CLI. Permission auto-approval remains
  off by default; OpenCode's explicit deny rules remain in effect when enabled.

**Update:** finish active tasks, quit Mr. Mak and install the Windows update.
Install and configure OpenCode separately if you want to use it. Existing chats
and project content are preserved. The 0.4.14 skills pack is unchanged.

## 0.4.15 - 2026-09-30

- Fixed browser preview crashing on Markdown cards with links or images. Local
  document paths now resolve against the browser origin. A report error also
  leaves Workspace navigation available, with a reload option.
- Root `npm ci` now installs the local service dependencies too, so tests and
  source-based service startup work without an extra install command.
- Removed window authentication credentials from runtime diagnostics. Startup
  passes them directly to the desktop shell without saving them in the project.
- Updated the service's `fast-uri` dependency to 3.1.8, addressing
  [GHSA-hrr3-gc8f-f4qj](https://github.com/advisories/GHSA-hrr3-gc8f-f4qj).
- Added browser preview regression checks and a private security reporting guide.

**Update:** finish active tasks, quit Mr. Mak, then install the Windows update.
For browser preview, merge the source update, run `npm ci`, then restart Vite.
The skills pack from 0.4.14 is unchanged. The separate report in issue #5 remains
open while we await its private reproduction details; this release does not
claim to resolve that report.

## 0.4.14 - 2026-09-30

- Added six reusable agent workflows: game VFX, game UI, animation integration,
  level design, game audio and native visual review. Both Codex and Claude get
  complete project-local skills with the same resources.
- Improved Blender animation, motion references, feature handoffs and production
  routing. Added a separate skills ZIP with the supporting files and licences.
- Fixed Codex History recovery across local midnight and UTC date boundaries.
  Conversations with large metadata or a delayed first prompt can be discovered.
  Recovery checks the original conversation's identity rather than guessing from
  a shared project folder.

This release aligns the public and desktop version numbers at 0.4.14; it follows
public 0.1.2. Previous public releases remain available.

**Update:** quit the app after active tasks finish, then install the Windows
update and open your existing repository. New skills are repository content;
merge them separately or use the skills ZIP. See [the update guide](docs/updating.md).

## 0.1.2 - 2026-09-23

- Fixed mouse-wheel scrolling in fullscreen Claude Code chats after opening a tab or returning to it. Scrolling also survives reconnects.
- Terminal snapshots and saved screens now preserve the mouse protocol requested by the CLI. Codex and classic Claude keep their existing scrollback behavior.

**Update:** finish active tasks, quit Mr. Mak Workspace from its tray menu, then run the new Windows installer. Open your existing repository; project files, settings and chat history stay in place.

## 0.1.1 - 2026-09-22

- Web links in agent chats and Workspace cards now open in your default browser. Wrapped terminal links and named citations work too.
- The bottom terminal row stays visible above the connection bar, including the model and reasoning effort.
- New Codex and Claude chats default to `xhigh`. Existing saved effort choices are kept; task-specific voice requests can still select an appropriate effort.

**Update:** finish active tasks, quit Mr. Mak Workspace from its tray menu, then run the new Windows installer. Open it with your existing repository. Your project files, settings and chat history stay in place.

The installer updates the application. It does not replace the sample cards or your repository content. If you build from source, bring in this release's application changes and rebuild; keep your own Workspace files and context.

## 0.1.0

First public release with two connected desktop windows, CLI chats, four sample projects and fourteen shared skills.
