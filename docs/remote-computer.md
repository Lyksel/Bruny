# Run chats on other computers

A chat can run on any other computer of yours, such as a small home server or a
second PC, while you keep using the normal Chats window, Conversation view and
phone. The agent works on a Git clone there. Everything it did comes back by
itself; you never run `git pull`. Claude Code, Codex, OpenCode, Antigravity and
Kimi work, as far as they are installed on that computer.

## Set up once per computer

1. Install Git and the agents you want there, and sign in to each agent once. Combining
   work needs Git 2.38 or newer on your computers; **Settings > What is missing** names an older one.
2. Switch on SSH there:
   - **Linux:** install `openssh-server` and `tmux`.
   - **macOS:** System Settings > General > Sharing > **Remote Login**. Install `tmux`,
     for example with Homebrew.
   - **Windows:** Settings > System > Optional features > **OpenSSH Server**, then start
     its service. Install [Git for Windows](https://git-scm.com/download/win).
3. This computer must reach it over SSH without a password prompt: with an SSH
   key, or with [Tailscale SSH](https://tailscale.com/docs/features/tailscale-ssh)
   (Linux and macOS targets). `ssh you@miniserver` in a terminal should open a shell
   directly.
4. In Chats, open **Settings > Computers > Add a computer**. Enter a name, the
   address and your user name there, and choose **Test & save**. Bruny finds out the
   system by itself and lists what works and what is still missing.

Add as many computers as you like. Each one shows whether it is connected, which
agents it has, its projects, and **Test**, **Collect now**, **Edit** and **Remove**.

The list is saved in `.mrmak/settings.json`, which Git ignores. Bruny stores
no password or key. A new host key is accepted on first contact; a changed one is
refused.

| | Linux, macOS with `tmux` | Windows, or without `tmux` |
| --- | --- | --- |
| Work comes back after each turn | yes | yes |
| The chat continues while this computer is off | yes | no, it resumes when you open it again |

## Start a chat there

**New chat** asks **Where?** and lists this computer and all others. A computer that
is off, or does not have the chosen agent, is gray and says why. **New chats start on**
in Settings sets the usual one. The tab shows where its chat runs.

The **plus** next to a project's name asks **Where should it run?**, on the phone too. The
computer from **Settings > Computers** is already chosen, so Enter starts; a computer fixed
for the project under **Settings > Projects** comes first. Agent, effort and permissions come
from the project if fixed there, otherwise from **Settings > All chats**. Choosing something
else in New chat applies to that chat only and does not change your settings.

The chosen folder's project is what gets synchronized, not Bruny itself.

- **Uncommitted changes:** Bruny lists them and asks: **Commit & start**,
  **Start without these changes** or **Cancel**. **Always commit automatically**
  remembers the answer for that project.
- **A folder without Git:** choose the other computer yourself. **Set up sync** shows the size,
  lets you leave out large data, then creates a Git repository on this computer with
  a `.gitignore` and a first commit. It has no remote, so nothing goes to GitHub.
- **Credentials:** new files such as `.env`, `*.pem`, `*.key`, `.npmrc`, `.netrc` or
  `credentials.json` are never committed automatically, on either computer.
- **New commits:** before any new chat in a Git project, local ones included, Bruny
  pulls from the branch's upstream when nothing conflicts. **Pull new commits before a
  chat starts** turns this off.
- **The same project on both computers:** Bruny warns before you start or
  resume a chat here while one runs there, and the other way round.

The first start in a project can show the agent's own folder question, such as Claude's **Trust this folder?** question in
the terminal. Its default answer is **No, exit**; choose **Yes** with the arrow key.

## While this computer is off

On Linux and macOS the agent runs in `tmux` there. When this computer sleeps, shuts down or loses its
connection, the turn continues, and the project is committed there after every turn.
If the agent asks something, it waits for you. Closing the window or quitting Bruny does not
end it. After a start, the chats that still run are tabs again. One that has ended meanwhile
is not started again; it waits in History. Chats on this computer, or on one without `tmux`,
end with Quit; those that were running come back.

A Linux server only keeps programs of a user who is not signed in when that is allowed once:
`loginctl enable-linger` there. Without it, chats can end with the last connection.

## The same tabs on every device

Every device that uses the computer shows the chats running there as tabs, within seconds
and also after a restart, whichever device started them. Both see the same terminal.

Closing a tab closes it on that device only. The chat keeps running while another device has
it as a tab, also one that is switched off at the moment. As long as that lasts, a line below
the top bar and in **New chat** says where it is still open and offers **Close everywhere**;
History shows both too. The last device that closes a chat ends
it, so nothing keeps running unseen. A phone counts once the chat was opened on it. When the
computer cannot be reached, closing happens there at the next contact. All devices need this
version of Bruny; an older one still ends the chat for everyone.

Settings > Computers names running chats in projects that this device does not have. This needs
`tmux` there; chats on a Windows computer stay with the device that started them.

## Always the same state everywhere

Before a chat starts or resumes, Bruny collects from every computer it can reach,
combines the work here, and brings the result to the computer the chat runs on.

It also collects every project that was used elsewhere, with or without an open chat:

- when it starts, after sleep, and every three minutes while it runs;
- before you start or resume a chat here in the same project;
- after each turn of a connected chat.

Chats that lost their connection reconnect by themselves. **Settings >
Computers** lists the projects with the last time, and **Collect now**.

If a computer that has work of this project cannot be reached before a chat, Bruny says when it
last collected and whether a chat was still running, and asks whether to start anyway.

Commits go directly between your two computers over SSH. Bruny never pushes to
GitHub; push when you have reviewed the work.

### When both sides changed something

- **Different files:** combined, and your uncommitted changes stay as they are.
- **A file you have not committed yet:** Bruny asks to commit yours first, then
  combines both. With **Always commit automatically** it does not ask.
- **The same lines:** nothing changes. The other version is the branch
  `mrmak-<computer>/<branch>`, and **Let Claude combine** opens a chat that merges it. Files that
  are not text, such as `.blend` files, images and sounds, need your choice.
- **An agent is in the middle of a turn here:** the work waits until it finishes.

### Files outside Git

Exports, renders, `.env` and other files that Git ignores are copied back too. A
different file already on this computer is never replaced: the other version is added
as `name.from-miniserver.ext` and kept out of commits. A notice above the footer names it
until you press **Got it**, also after a restart. If you delete a copied file
here, it does not return until it changes there.

Not copied: `node_modules`, `.godot`, virtual environments and tool caches, which
their tools write again, and separate Git repositories inside the project.

## Limits

- `.env` files, MCP credentials and programs installed on this
  computer are not sent there. Git LFS content and submodules are not copied.
- Only the project folder returns. Claude is told so at the start of each chat; tell other agents.
- Attached files are copied to `.mrmak-files` in the project there, up to 100 MB each.
- Your phone reaches these chats through this computer. It [needs this one switched on](mobile-access.md#while-your-computer-is-off).
- A chat started there from the phone begins with the work that is there. What only exists on another computer follows when that one collects again.
- The phone chooses the computer and answers all of these questions as well.

## For developers

`desktop/service/remote.mjs` holds SSH, the exchange, collecting and the transcript
mirror; `remote-scripts.mjs` the shell that runs there; `remote-files.mjs` the copies
of files outside Git; `project-git.mjs` and `project-setup.mjs` the local Git steps.

The terminal is `ssh -tt` joined to a private `tmux` server (`~/mrmak/.run/tmux`).
On Windows targets the same scripts run in Git for Windows' shell, without `tmux`.
Claude's `UserPromptSubmit` and `Stop` hooks, passed with `--settings`, mark its turns
and commit after each one; the other agents count as finished when their terminal has
been still for ten seconds; a turn in progress is never committed or pushed into.
Claude's transcript is copied byte for byte to `.mrmak/remote/<chat>/`, so finish
notices, Conversation and the phone read it like a local one. Known projects are in
`.mrmak/remote/projects.json`.

Every chat there has a `<chat>.json` in `~/mrmak/.run` that says what it is, and a
`<chat>.closed` once a device ended it. One light connection per computer follows that list
(`LIST_CHATS`); its values are checked before one becomes a tab or a path. `always-on.mjs`
installs the service on such a computer. `main.mjs --always-on` runs it there: `RemoteComputer`
then has a `self`, uses the clones in place and runs the same scripts without SSH.
`shared-chats.test.mjs` covers both with stand-ins and never touches the real service manager.

`remote.test.mjs` and `remote-ui.mjs` run against stand-ins for SSH and for the agents,
including a second computer and Windows answering with cmd and PowerShell.
`MRMAK_LIVE=user@host node desktop/service/test/remote-live.mjs` checks a real
computer, including `tmux` and one short Claude turn, in a throwaway project.
