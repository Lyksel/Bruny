// Stands in for ssh: runs the remote command in a local bash whose home folder is
// the first argument, or for the host "office" a second one next to it. A file named "offline" there makes every connection fail.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

let [home, bash, ...args] = process.argv.slice(2);
while (args[0]?.startsWith('-')) { const option = args.shift(); if (['-o', '-e'].includes(option)) args.shift(); }
const host = args.shift().split('@').at(-1);
if (host === 'office') home += '-office';
if (existsSync(path.join(home, 'offline'))) { console.error('ssh: connect to host mini port 22: Connection timed out'); process.exit(255); }
// "winbox" answers like Windows' own SSH server, with cmd; "winshell" with PowerShell.
const windows = { winbox: ['cmd.exe', ['/d', '/s', '/c', `"${args.join(' ')}"`]], winshell: ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', args.join(' ')]] }[host];
const env = { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1', TERM: 'xterm-256color' };
for (const name of Object.keys(env)) if (/^(GIT_(?!CONFIG_NOSYSTEM)|CLAUDE_CONFIG_DIR$)/.test(name)) delete env[name];
// MSYS puts Windows folders first; its own tools must win, as they would on Linux.
if (windows) Object.assign(env, { USERPROFILE: home, HOMEDRIVE: '', HOMEPATH: '' });
const child = windows ? spawn(windows[0], windows[1], { env, cwd: home, stdio: 'inherit', windowsHide: true, windowsVerbatimArguments: host === 'winbox' }) : spawn(bash, ['-c', `export PATH=/usr/bin:/bin:/mingw64/bin:$PATH; cd "$HOME"; ${args.join(' ')}`], { env, stdio: 'inherit', windowsHide: true });
child.on('exit', code => process.exit(code ?? 1));
