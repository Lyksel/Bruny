# Update an existing Workspace

The application and your project folder are separate. The Windows installer
(or, on macOS and Linux, a fresh build) updates the app and its local service.
It does not replace your cards, skills, context, credentials or agent
conversations.

## Automatic updates

After Bruny is installed once, its interface and local service come from your
repository folder. There is nothing to build by hand:

1. Push your changes to your repository, for example on GitHub.
2. On another computer, pull and open **Start Bruny**. With Bruny already open,
   it pulls by itself every ten minutes, when no chat is working in that folder
   and nothing conflicts.
3. When a new version is ready, a line above the chat offers **Restart now**. The
   windows stay open. Chats on this computer close for a moment and come back;
   chats on other computers keep running. Without a click, the new version starts
   the next time you open Bruny.

Changes made in the folder itself count too, also before they are committed.
**Settings > Updates** shows the state, checks at once and turns off pulling from
GitHub. A version that cannot be built or does not start is never kept: the last
one that worked runs, and Settings shows the reason.

- The first start after a change of packages can need npm, so keep Node.js
  installed. Other updates take a few seconds and work offline.
- Finished versions are in `.cache/app`, which Git ignores. You can delete that
  folder while Bruny is closed; the next start creates it again.
- Whoever can push to that repository can change the program that runs on your
  computers. Give write access only to people you trust with that.
- The app shell in `src-tauri/` (windows, tray, shortcut) is not part of this. It
  changes rarely and needs a new installer, as described below.
- An installer with a higher version than your folder runs its own copy until the
  folder catches up.

## Application

> The releases on that page are the original **Mr. Mak Workspace**, without Bruny's
> name, look and remote chats. Installing one replaces Bruny. Build Bruny from this
> folder with `Setup.ps1 -Mode Update` instead.

1. Finish active agent tasks, then choose Quit from Bruny's tray menu.
2. Download the latest **Mr. Mak Workspace** Windows x64 installer from
   [Releases](https://github.com/witnesstodark/mr-mak-workspace/releases/latest)
   and run it.
3. Open the same repository you were using before. Your cards, settings and
   History remain in that folder.

For a desktop build from source, run `Setup.ps1 -Mode Update` in an external
Windows PowerShell window opened from Start, outside Bruny. It replaces these steps:
it builds the current source, waits for you to quit Bruny, installs the build
silently and starts Bruny again. See [getting started](getting-started.md).
Update mode is Windows-only.

### macOS (source build)

macOS has no installer or Update mode. Run these steps in Terminal, outside
Bruny, from your repository folder:

1. Merge the source changes, for example with `git pull`.
2. Run `./setup.sh desktop`. Bruny can stay open while it builds.
3. Finish active agent tasks, then choose **Quit Bruny**
   from the menu-bar icon.
4. Replace the installed app with the new build:

   ```bash
   rm -rf "/Applications/Bruny.app"
   ditto "src-tauri/target/release/bundle/macos/Bruny.app" "/Applications/Bruny.app"
   ```

   The build is already signed ad hoc. Only if macOS still will not open the
   copy, sign it again: `codesign --force --deep --sign - "/Applications/Bruny.app"`.
5. Double-click **Start Bruny.command**. It prefers the copy in Applications,
   so skipping step 4 starts the old version; it warns when the build folder
   holds a newer app and prints the replace command from step 4.

With a downloaded `.dmg` instead, quit Bruny the same way, drag the new app
from the disk image over the one in Applications and choose Replace.

macOS asks again for permissions such as microphone access after each rebuild,
because the ad-hoc signature changes. See [macOS notes](macos.md).

Version 0.6.6 moves project, folder, group, effort and resume in New chat
under **More options** and picks the agent from one dropdown. The fresh-chat
suggestion now follows context occupancy, 70 percent by default; choose
another share or Off in the chat options. Phone notifications are off until
you turn them on in the phone's settings. Claude Code chats get a hidden
status line that reports the model to the footer, unless you have your own.

Version 0.6.5 keeps a second copy of the chat list and flushes it to disk
before replacing the old one, so a power cut no longer empties History. The
copy appears as `sessions.json.bak` next to `sessions.json` after the first
save.
A chat's tab menu can mark it unread or read, and terminal copy and paste
accept shortcuts sent by dictation tools.

Version 0.6.4 puts project, working folder, group, reasoning effort and native
resume in **New chat > Advanced**, closed by default. Your existing defaults
are preserved. Conversation avoids reparsing unchanged messages while you type,
and Japanese IME confirmation in macOS/WebKit no longer sends a message or
submits an edit.

Version 0.6.3 extends **Conversation** to Antigravity and OpenCode and adds CLI
question controls on desktop and phone. Each desktop chat shows its latest
context usage; inferred Claude limits are labelled as estimates. **Settings →
Chats → Default reasoning effort** controls new chats, with Extra high retained
as the initial default. Existing chat settings and saved histories are preserved.
The project grouping button retains custom group names across toggles and restart.

Version 0.5.2 adds named chat groups and an optional **Conversation** view for
Claude Code and Codex. Right-click a chat tab to manage its group, or use the
Conversation / Terminal switch to choose how you read that chat. Existing chats
and phone pairings remain available. It also includes macOS compatibility,
terminal restart and Windows updater fixes. See the [changelog](../CHANGELOG.md).

The 0.5.1 source update preserves your selected dictation provider, custom model
and terminal appearance. Fresh setups default to local Whisper, which requires
the optional [local voice setup](mobile-access.md#local-voice-setup-on-the-computer).
OpenAI and OpenRouter remain explicit paid choices; a missing local model never
causes an automatic cloud request. New mobile media previews, report-position
restore and desktop dictation are included alongside the macOS port.

Version 0.5.0 adds optional [mobile access](mobile-access.md). After updating,
use the phone button in Chats to connect your own devices through Tailscale.
Existing pairings survive application updates. Mobile dictation uses an
OpenRouter or OpenAI transcription key on the computer; typed messages use
your existing CLI account. Long links and paths stay within mobile chat cards.
The Linux AppImage also includes a launcher permission fix.

The History fix can reconnect a Codex conversation whose original native record
still exists but whose ID was not saved by Bruny. If that native history was
deleted or belongs to another account, the update cannot recreate it. Use
New chat > More options > Resume with a known native ID when importing an existing CLI chat.
Saved terminal screens are retained when automatic recovery is not possible.

Version 0.4.18 adds Linux packaging and project/knowledge-provider foundations.
Windows keeps its native terminal behavior and existing account sign-ins.
No external integration is connected automatically.

Version 0.4.17 added **Settings > Appearance > Workspace theme**. Choose Light
for dark text on white, or System to follow your device. Dark remains the default.
Standard HTML reports follow this preference. For a report with an independent
visual design, merge its updated source or add `data-mak-theme="custom"` to the
root element to preserve its palette. See [customization](customization.md).

Version 0.4.16 added **OpenCode** to New chat, History and the default-agent
setting. Install and configure OpenCode separately, then reopen Bruny if the
command was just added to PATH. Existing Codex and Claude chats keep their login
and settings. No API key is needed for their subscription-backed CLI chats;
voice remains optional and uses a separately billed OpenAI API connection.

## Skills and source

For a browser-only preview, merge the source fixes, stop your Preview server,
then run `Setup.ps1 -Mode Preview` (macOS/Linux: `./setup.sh preview`) and
reload the browser. Setup runs `npm ci`
and starts Vite. Rust is not required for this mode. Root `npm ci` also installs
the local service dependencies.

The latest source includes a follow-up to the 0.4.15 preview fix: a shared
stylesheet could prevent the card viewer from loading after normal setup.
Direct HTML links still worked in that case. Updating the source fixes the
embedded viewer; downloading an installer alone does not update Preview.

An installer alone cannot add the new skills. For a clone that tracks this
repository, ask your agent to review and merge the release's source changes.
Keep local work committed or backed up, resolve conflicts deliberately, and
preserve your own `workspace/workspace.json`, cards, context and connections.
Do not reset a customized repository to the template to obtain an update.

For a template-derived repository with unrelated history, use the separate
**Mr-Mak-Skills-0.4.14.zip** for the workflows. Extract it outside your project,
read `SKILLS-README.md`, then merge the desired folders. No personal projects,
keys, CLI logins or MCP definitions are included. The pack does not replace your
`AGENTS.md` or `CLAUDE.md`.

The maintained skills live in `.agents/skills`; complete Claude copies live in
`.claude/skills`. Keep both in sync if you use both agents. Dependencies are
listed in [the skill index](skills.md) and in each skill. A configured Codex CLI, Claude
Code CLI or OpenCode remains required; optional providers use your own credentials.

If building the desktop from source, rebuild after merging application changes.
Use the [setup guide](getting-started.md) for the prerequisites.
