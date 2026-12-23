# Several accounts

Claude Code and Codex can keep more than one account on this computer, for
example a private one and one for work. You choose the account of every new chat.

## Add an account

1. Open **Settings > Accounts** and choose **Add a Claude Code account** or
   **Add a Codex account**. Give it a name.
2. The provider's own sign-in page opens in a browser of its own: a clean, private window with
   an empty profile, separate from your usual one. It has no cookies, so no other account is signed in there. Bruny
   deletes the profile when you close that window. Chrome, Edge, Brave, Chromium and
   Firefox work; without one of them, copy the link into a private window. Bruny
   says so when two entries turn out to be the same account.
3. **Make default** decides which one new chats use when you choose nothing.
   Settings > Projects can fix another one for a project.

With several accounts, New chat and the plus of a project ask **Which account?**,
on the phone too. A chat stays with its account, also when you continue it later.
Its history, models, commands and MCP servers come from that account.

Sign in from **Settings > Accounts**, not with `/login` in a chat: that is the CLI's own
sign-in and opens your usual browser. Starting a chat with an account that is not signed in
opens the clean window first. **Open the window again** helps when you closed it too early.

## Limits

The page, and the phone above its chats and in its Settings, shows how much of each limit is used and when it resets. The numbers
come from the agents themselves:

- **Codex**, **Antigravity** and **Claude Code** answer whenever the page asks. No
  model is used for it.
- An older **Claude Code** that does not answer reports its limits only in a running
  chat, after its first answer. The page then shows the newest report and its time. A
  chat with your own Claude status line reports nothing.

Bruny never switches accounts by itself when a limit is near. OpenAI's terms do
not allow getting around rate limits, and Google does not allow pooling several
accounts in Antigravity. Use accounts to keep work apart.

## Where it is stored

Your usual account stays where its CLI keeps it (`~/.claude`, `~/.codex`). Every
further account has its own folder under `~/.bruny/accounts`, which the CLIs use
through `CLAUDE_CONFIG_DIR` and `CODEX_HOME`. It lies outside the Bruny folder, so
reports and Git never reach it. Bruny does not read the tokens in it.

A new account starts with a copy of your personal settings, instructions, skills
and MCP servers. Later changes to them stay separate. Your sign-in, history and API
keys are not copied. Skills and settings of a project apply to every account.

**Remove** deletes that folder with its sign-in and the history of its chats. Close
its chats first. The account itself stays with the provider.

## Not included

- Antigravity keeps one account at a time. Bruny shows its limits only.
- Other computers use the sign-in they have.
- **Talk to Bruny** uses the usual account of the agent chosen for it.
