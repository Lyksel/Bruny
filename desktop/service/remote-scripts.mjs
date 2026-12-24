import { REGENERATED } from './project-git.mjs';

// Shell that runs on the other computer. It uses only sh, Git, Perl and, when it is
// installed, tmux; everything it writes stays under ~/mrmak.
export const posix = value => `'${String(value).replaceAll("'", "'\\''")}'`;

// A non-login SSH shell does not search the folders where these CLIs are installed.
const TOOLS = `export PATH="$HOME/.local/bin:$HOME/.claude/local:$HOME/.npm-global/bin:$HOME/bin:$HOME/.opencode/bin:$HOME/.kimi-code/bin:$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
`;
// Looks a CLI up, also where only the person's login shell finds it, for example with nvm.
export const FIND = `${TOOLS}find_cli() {
  cli=$(command -v "$1" || true)
  [ -n "$cli" ] || cli=$("\${SHELL:-bash}" -lic "command -v $1" 2>/dev/null </dev/null | grep '^/' | tail -n 1)
  [ -z "$cli" ] || PATH="$(dirname "$cli"):$PATH"
}
`;
export const TRANSCRIPT = id => `find "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -maxdepth 2 -name ${posix(`${id}.jsonl`)} 2>/dev/null | head -n 1`;
export const values = text => Object.fromEntries(text.split('\n').map(item => /^([a-z]+)=(.*)$/.exec(item.trim())).filter(Boolean).map(match => [match[1], match[2]]));

const PRIVATE_FILES = ["':(exclude,glob,icase)**/.env'", "':(exclude,glob,icase)**/.env.*'", ...['*.pem', '*.pfx', '*.p12', '*.key', '.npmrc', '.netrc', 'credentials.json', 'auth.json', 'token.json', 'tokens.json'].map(name => `':(exclude,glob,icase)**/${name}'`), ...['id_rsa', 'id_ed25519', 'id_ecdsa'].map(name => `':(exclude,glob)**/${name}'`)].join(' ');

// Shared by the exchange and by Claude's own hooks there, so a commit made while this
// computer is off is the same as one made for an exchange.
//   lock DIR      one commit or exchange at a time; released when the shell ends
//   save MESSAGE  commits the project in the current folder, without credentials
//   alive ID      a chat's Claude is running; busy ID: in the middle of a turn
export const FUNCTIONS = `${TOOLS}run="$HOME/mrmak/.run"; sock="$run/tmux"
# A path as the programs on that computer write it.
native() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s\\n' "$1"; fi; }
lock() {
  l="$run/$(basename "$1").lock"; n=0
  while ! mkdir "$l" 2>/dev/null; do
    # Without the folder, or when it cannot be written, no lock ever succeeds: every turn must
    # count and end, or this loop keeps a processor busy for ever.
    [ -d "$run" ] || { echo "The folder $run is gone." >&2; return 1; }
    p=$(cat "$l/pid" 2>/dev/null || :); n=$((n + 1))
    if [ "$n" -gt 300 ]; then echo "The project is busy there. Try again in a moment." >&2; return 1
    elif [ -n "$p" ] && ! kill -0 "$p" 2>/dev/null; then rm -rf "$l"
    elif [ -z "$p" ] && [ "$n" -gt 25 ]; then rm -rf "$l"; sleep 0.2
    else sleep 0.2; fi
  done
  echo $$ > "$l/pid"; trap 'rm -rf "$l"' EXIT; trap 'exit 1' HUP INT TERM
}
unfinished() { [ -e .git/MERGE_HEAD ] || [ -d .git/rebase-merge ] || [ -d .git/rebase-apply ]; }
save() {
  ! unfinished && git rev-parse -q --verify HEAD >/dev/null || return 0
  git add -u || { sleep 1; git add -u; } || return 1
  git add -A -- . ${PRIVATE_FILES} || return 1
  for name in example sample template; do git add -A -- ":(glob)**/.env.$name" 2>/dev/null || :; done
  git diff --cached --quiet || git -c commit.gpgsign=false commit -q --no-verify -m "$1"
}
alive() {
  if command -v tmux >/dev/null && tmux -S "$sock" has-session -t "=mrmak-$1" 2>/dev/null; then return 0; fi
  p=$(cat "$run/$1.pid" 2>/dev/null || :); [ -n "$p" ] && kill -0 "$p" 2>/dev/null
}
busy() {
  [ -e "$run/$1.working" ] || return 1
  t=; { IFS= read -r t < "$run/$1.transcript" || :; } 2>/dev/null
  # Esc ends a turn without telling a hook; the transcript says so.
  if [ -n "$t" ] && [ "$t" -nt "$run/$1.working" ] && tail -n 3 "$t" 2>/dev/null | grep -q 'Request interrupted by user'; then return 1; fi
  return 0
}
`;
const HELPER = `# Written by Bruny. Marks a chat's turns and commits its project after each one.
${FUNCTIONS}
id=$2
case "$1" in
  prompt) input=$(cat); : > "$run/$id.working"
    t=$(printf '%s' "$input" | sed -n 's/.*"transcript_path" *: *"\\([^"]*\\)".*/\\1/p' | head -n 1); [ -z "$t" ] || printf '%s' "$t" > "$run/$id.transcript";;
  stop) rm -f "$run/$id.working"; dir=$(cat "$run/$id.dir") || exit 0; cd "$HOME/$dir" || exit 0; lock "$dir" && save "$(cat "$run/$id.title")";;
esac >/dev/null 2>&1
exit 0
`;
const TMUX = `set -gq status off
set -gq prefix None
unbind-key -aq
unbind-key -aq -T root
set -gq mouse off
set -sq escape-time 10
set -gq history-limit 5000
set -gq default-terminal "tmux-256color"
set -gaq terminal-features ",xterm*:RGB:clipboard:focus:strikethrough:usstyle:hyperlinks"
set -gaq terminal-overrides ",xterm*:smcup@:rmcup@"
set -sq extended-keys on
set -gq allow-passthrough on
set -gq focus-events on
set -sq set-clipboard on
set -gq window-size latest
set -gq update-environment ""
`;
const END = 'MRMAK_END_OF_FILE';
const write = (file, text) => `cat > "$run/${file}.new" <<'${END}'\n${text}${text.endsWith('\n') ? '' : '\n'}${END}\nmv -f "$run/${file}.new" "$run/${file}"\n`;

// Files sent with a message. Inside the project Claude may read them without another
// question; the clone's own exclude list keeps them out of commits, and they are not copied back.
export const ATTACHED = '.mrmak-files';
// Everything Git does not carry, except what tools write again.
const UNTRACKED = `git ls-files -o -z ${[...REGENERATED, ATTACHED].map(name => `-x ${posix(name)}`).join(' ')}`;
// size, modification time and name of each file Git does not carry; "dir/" is a nested repository.
export const LIST_FILES = `${UNTRACKED} | perl -0 -ne 'chomp; if (m{/$}) { print "-\\t0\\t$_\\0"; next } my @s = lstat $_; next unless @s && -f _; print "$s[7]\\t$s[9]\\t$_\\0"'`;
// Reads names from stdin and answers with each file's size, time, name and bytes.
export const SEND_FILES = `perl -0 -e 'binmode STDIN; binmode STDOUT; while (<STDIN>) { chomp; open(my $f, "<:raw", $_) or next; my @s = stat $f; my $n = $s[7]; print "$n\\t$s[9]\\t$_\\0"; while ($n > 0) { my $r = read($f, my $b, $n < 65536 ? $n : 65536); die "$_ changed while it was read\\n" unless $r; print $b; $n -= $r } }'`;

// Commits what is finished there and reports the project's state. `ended` is the chat
// whose turn has just ended, before its hook may have said so.
export const exchangeScript = ({ dir, branch, name, email, message, create, ended }) => `set -e
mkdir -p "$HOME/mrmak/.run"
${FUNCTIONS}
if [ ! -d "$HOME"/${posix(dir)}/.git ]; then
  ${create ? ':' : 'echo "missing=1"; exit 0'}
fi
mkdir -p "$HOME"/${posix(dir)}; cd "$HOME"/${posix(dir)}
lock ${posix(dir)}
[ -d .git ] || { git init -q .; git symbolic-ref HEAD ${posix(`refs/heads/${branch}`)}; ! command -v cygpath >/dev/null 2>&1 || git config core.autocrlf false; }
git config receive.denyCurrentBranch updateInstead
mkdir -p .git/info; grep -qxF '/${ATTACHED}/' .git/info/exclude 2>/dev/null || echo '/${ATTACHED}/' >> .git/info/exclude
git config user.name >/dev/null || git config user.name ${posix(name || 'Bruny')}
git config user.email >/dev/null || git config user.email ${posix(email || 'mrmak@localhost')}
live=""; busy=""
for f in "$run"/*.dir; do
  [ -e "$f" ] && [ "$(cat "$f")" = ${posix(dir)} ] || continue
  id=$(basename "$f" .dir); alive "$id" || continue
  live="$live $id"; if [ "$id" != ${posix(ended || '-')} ] && busy "$id"; then busy="$busy $id"; fi
done
if unfinished; then echo "unfinished=1"; elif [ -z "$busy" ]; then save ${posix(message)}; fi
echo "root=$(native "$(pwd -P)")"; echo "branch=$(git symbolic-ref -q --short HEAD || :)"; echo "head=$(git rev-parse -q --verify HEAD || :)"
echo "refs=$(git for-each-ref --format='%(refname) %(objectname)' refs/heads | cksum)"
echo "live=$live"; echo "busy=$busy"; echo "tmux=$(command -v tmux || :)"
[ -n "$busy" ] || echo "files=$(${LIST_FILES} | cksum)"`;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// The newest Codex file that this chat's own terminal wrote: Codex records who started it.
export const ROLLOUT = id => `for f in $(find "\${CODEX_HOME:-$HOME/.codex}/sessions" -name 'rollout-*.jsonl' -newer "$HOME/mrmak/.run/${id}.born" 2>/dev/null | sort -r); do
  head -n 1 "$f" | grep -F 'mrmak_chat_${id}' | grep -q '"source" *: *"cli"' && { printf '%s\\n' "$f"; break; }; done`;

// How each CLI starts there. `given` is the conversation this computer knows, `known`
// says that one took place; `args` builds the CLI's own options.
const missing = host => `echo ${posix(`This conversation is no longer on ${host}. Its text is kept in Bruny.`)}; (exit 66)`;
const START = {
  claude: ({ nativeId, host, known, args }) => `if [ -n "$(${TRANSCRIPT(nativeId)})" ]; then "$cli" ${args({ resumeId: nativeId })}
else ${known ? missing(host) : `"$cli" ${args({ nativeId })}`}; fi`,
  codex: ({ id, host, known, args }) => `export CODEX_INTERNAL_ORIGINATOR_OVERRIDE=mrmak_chat_${id}
thread=$(${ROLLOUT(id)} | sed -nE 's/.*-(${UUID})(_[0-9a-f-]+)?\\.jsonl$/\\1/p')
if "$cli" --help 2>/dev/null </dev/null | grep -q -e '--no-daemon'; then set -- --no-daemon; else set --; fi
if [ -n "$thread" ]; then "$cli" resume "$thread" "$@" ${args({ resuming: true })}
else ${known ? missing(host) : `"$cli" "$@" ${args()}`}; fi`,
  antigravity: ({ id, nativeId, args }) => `log="$run/${id}.agy.log"
thread=$(sed -nE 's/^[IWEF][0-9]{4} .*(Created|Resuming|Streaming) conversation (${UUID}).*/\\2/p' "$log" 2>/dev/null | tail -n 1); thread=\${thread:-${nativeId || ''}}
if [ -n "$thread" ]; then set -- --conversation "$thread"; else set --; fi
"$cli" "$@" --log-file "$(native "$log")" ${args()}`,
  // Its observer reports which conversation this is, and when a turn ends.
  opencode: ({ id, nativeId, args }) => `state="$run/${id}.opencode.json"
thread=$(sed -nE 's/.*"nativeId" *: *"(ses[A-Za-z0-9_-]+)".*/\\1/p' "$state" 2>/dev/null); thread=\${thread:-${nativeId || ''}}; rm -f "$state"
major=$("$cli" --version 2>/dev/null </dev/null | sed -nE 's/^[^0-9]*([0-9]+)\\..*/\\1/p' | head -n 1)
base=$(native "$run/observer/opencode" | sed 's/ /%20/g'); case "$base" in /*) ;; *) base="/$base";; esac
if [ "\${major:-1}" -ge 2 ]; then plugin="\\"plugins\\":[\\"file://$base/v2/\\"]"; set -- --standalone; else plugin="\\"plugin\\":[\\"file://$base/v1.mjs\\"]"; set --; fi
[ -n "$OPENCODE_CONFIG_CONTENT" ] || export OPENCODE_CONFIG_CONTENT="{$plugin}"
export MRMAK_OPENCODE_STATE="$(native "$state")" MRMAK_OPENCODE_CHAT_ID=${id} MRMAK_OPENCODE_LAUNCH_ID=${id} MRMAK_OPENCODE_SESSION_ID="$thread" MRMAK_OPENCODE_STARTED_AT="$(date +%s)000"
if [ -n "$thread" ]; then set -- "$@" --session "$thread"; fi
"$cli" "$@" ${args()}`,
  kimi: ({ nativeId, args }) => `"$cli" ${args({ resumeId: nativeId || undefined })}`,
};
// Claude's hooks say when a turn ends. For the others a quiet screen does: every one of
// them keeps drawing while it works. This also saves work while the owner's computer is off.
const QUIET = id => `if command -v tmux >/dev/null && [ -n "$TMUX" ]; then ( last=""; still=0
while kill -0 $$ 2>/dev/null; do sleep 5
  now=$(tmux -S "$sock" display-message -p -t "=mrmak-${id}:" '#{window_activity}' 2>/dev/null)
  if [ "$now" != "$last" ]; then last=$now; still=0; : > "$run/${id}.working"
  else still=$((still + 1)); [ "$still" -ne 2 ] || sh "$run/helper.sh" stop ${id} </dev/null; fi
done ) >/dev/null 2>&1 & fi
`;

// Starts a chat, or joins it when it is still running (-u: an SSH shell may lack a UTF-8 locale). With tmux the agent belongs to the
// other computer and keeps working when the connection ends; without it, it ends too.
// `info` tells the owner's other devices what this chat is. With `rejoin` nobody asked for
// the chat just now: one that was closed on another device stays closed (exit CLOSED).
// One that ended there is not started again by itself either (exit GONE).
export const CLOSED = 75, GONE = 76;
// Each device that has the chat as a tab leaves a mark with its name. The last one to close it ends it.
const PRESENT = (id, device) => device ? `printf '%s\\n' ${posix(device.name)} > "$run/${id}.at.${device.id}"` : ':';
export const presentScript = (id, device) => `run="$HOME/mrmak/.run"; [ ! -e "$run/${id}.json" ] || ${PRESENT(id, device)}`;
export const startScript = ({ id, agent, command, label, nativeId, host, dir, prefix, message, cols, rows, known, args, info = {}, rejoin, quiet, device }) => `${rejoin ? `[ ! -e "$HOME/mrmak/.run/${id}.closed" ] || exit ${CLOSED}
` : ''}${FIND}find_cli ${command}
if [ -z "$cli" ]; then echo ${posix(`${label} is not installed on ${host}.`)}; exit 127; fi
mkdir -p "$HOME/mrmak/.run"; chmod 700 "$HOME/mrmak/.run"
${FUNCTIONS}
${write('helper.sh', HELPER)}${write('tmux.conf', TMUX)}printf '%s' ${posix(dir)} > "$run/${id}.dir"; printf '%s' ${posix(message)} > "$run/${id}.title"
[ -e "$run/${id}.born" ] || : > "$run/${id}.born"
${write(`${id}.json`, JSON.stringify({ id, agent, nativeId, dir, prefix, ...info }))}rm -f "$run/${id}.closed"
join() {
${quiet ? `  # Reads along: the size of the terminal belongs to the devices someone sits at.
  case "$(tmux -V)" in *' '[12].*|*' '3.[01]*) flags=;; *) flags='-f ignore-size';; esac
` : ''}  ${PRESENT(id, device)}
  tmux -u -S "$sock" attach-session ${quiet ? '$flags ' : ''}-t "=mrmak-${id}"
  if [ -e "$run/${id}.exit" ]; then exit "$(cat "$run/${id}.exit")"; fi
  # Still running: only this connection ended, which ssh itself reports as 255.
  ! tmux -S "$sock" has-session -t "=mrmak-${id}" 2>/dev/null; exit $(($? * 255))
}
if command -v tmux >/dev/null && tmux -S "$sock" has-session -t "=mrmak-${id}" 2>/dev/null; then join; fi
${rejoin ? `if command -v tmux >/dev/null; then rm -f "$run/${id}.at."*; exit ${GONE}; fi
` : ''}rm -f "$run/${id}.at."*
old=$(cat "$run/${id}.pid" 2>/dev/null || :)
if [ -n "$old" ] && { [ -r "/proc/$old/cmdline" ] && tr '\\0' ' ' < "/proc/$old/cmdline" 2>/dev/null || ps -p "$old" -o command= 2>/dev/null; } | grep -qF -e ${posix(nativeId || id)} -e ${posix(id)}; then
  pkill -TERM -P "$old" 2>/dev/null; kill "$old" 2>/dev/null; for step in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$old" 2>/dev/null || break; sleep 0.3; done
fi
rm -f "$run/${id}.exit" "$run/${id}.working" "$run/${id}.pid"
${write(`${id}.sh`, `${FIND}${FUNCTIONS}find_cli ${command}
cd "$HOME"/${posix(dir)} && mkdir -p ./${posix(prefix || '.')} && cd ./${posix(prefix || '.')} || exit 1
echo $$ > "$run/${id}.pid"
export COLORTERM=truecolor; [ -n "$LANG" ] || { if [ "$(uname)" = Darwin ]; then export LANG=en_US.UTF-8; else export LANG=C.UTF-8; fi; }
${agent === 'claude' ? '' : QUIET(id)}${START[agent]({ id, nativeId, host, known, args })}
code=$?
sh "$run/helper.sh" stop ${id} </dev/null
echo "$code" > "$run/${id}.exit"; rm -f "$run/${id}.pid"
exit "$code"
`)}if command -v tmux >/dev/null; then
  tmux -u -S "$sock" -f "$run/tmux.conf" new-session -d -s "mrmak-${id}" -x ${cols} -y ${rows} "exec sh \\"$run/${id}.sh\\"" && join
fi
exec sh "$run/${id}.sh"`;

// What this computer reads along: a growing file, or for OpenCode its latest state. The
// first line names the file, because Codex starts another one after a rewind.
export const followScript = (agent, id, { file, size }) => {
  const find = agent === 'codex' ? ROLLOUT(id) : `ls "$HOME/mrmak/.run/${id}.${agent === 'opencode' ? 'opencode.json' : 'agy.log'}" 2>/dev/null`;
  const body = agent === 'opencode' ? `last=""; while :; do now=$(cat "$HOME/mrmak/.run/${id}.opencode.json" 2>/dev/null | tr -d '\\n'); [ "$now" = "$last" ] || { last=$now; printf '%s\\n' "$now"; }; sleep 1; done`
    : `while :; do f=$(${find}); [ -z "$f" ] || break; sleep 1; done
name=$(basename "$f"); printf '%s\\n' "$name"; from=1; [ "$name" != ${posix(file || '-')} ] || from=${size + 1}
tail -c +$from -F "$f" & t=$!; trap 'kill $t 2>/dev/null' EXIT; trap 'exit 0' HUP INT TERM
while kill -0 $t 2>/dev/null; do sleep 3; [ "$(${find})" = "$f" ] || exit 0; done`;
  return `( ${body} ) 2>/dev/null & reader=$!; cat >/dev/null; kill "$reader" 2>/dev/null`;
};

// Every chat that runs there, for tabs on all of the owner's devices. One block is written
// whenever something changes:
//   chat ID busy|idle COLSxROWS {what startScript wrote}
//   closed ID        closed on one of the devices
//   .                end of the block
export const LIST_CHATS = `${FUNCTIONS}
mkdir -p "$run"; find "$run" -maxdepth 1 -name '*.closed' -mtime +30 -exec rm -f {} + 2>/dev/null
# Runs every few seconds for each device, so it starts tmux once and otherwise no program
# for a chat that rests: names, sizes and files are read by the shell itself.
chats() {
  names="
$(tmux -S "$sock" list-sessions -F '#{session_name} #{window_width}x#{window_height}' 2>/dev/null)
"
  for f in "$run"/*.json; do
    [ -e "$f" ] || continue; id=\${f##*/}; id=\${id%.json}; case "$id" in *.*) continue;; esac
    if [ -e "$run/$id.closed" ]; then echo "closed $id"; continue; fi
    case "$names" in *"
mrmak-$id "*) ;; *) continue;; esac
    size=\${names#*"
mrmak-$id "}; size=\${size%%"
"*}; line=; { IFS= read -r line < "$f" || :; } 2>/dev/null
    if busy "$id"; then state=busy; else state=idle; fi; printf 'chat %s %s %s %s\\n' "$id" "$state" "$size" "$line"
    for m in "$run/$id.at."*; do [ -f "$m" ] || continue; line=; { IFS= read -r line < "$m" || :; } 2>/dev/null; printf 'at %s %s %s\\n' "$id" "\${m##*.at.}" "$line"; done
  done; echo .
}`;
export const watchScript = every => `${LIST_CHATS}
( last=""; while :; do now=$(chats); [ "$now" = "$last" ] || { last=$now; printf '%s\\n' "$now"; }; sleep ${every}; done ) 2>/dev/null &
watcher=$!; trap 'kill "$watcher" 2>/dev/null' EXIT; trap 'exit 0' HUP INT TERM; cat >/dev/null`;
// What a chat that was started elsewhere has said so far: its file's name, then the file.
export const historyScript = (agent, id, nativeId) => `f=$(${agent === 'codex' ? ROLLOUT(id) : TRANSCRIPT(nativeId)}); [ -n "$f" ] || exit 0; basename "$f"; cat "$f"`;

// Closes a chat for one device. While another one still has it as a tab it keeps running, and
// the answer names those. Otherwise, or with `everywhere`, it ends and commits what it left;
// the mark `closed` tells the other devices.
export const closeScript = (id, { device, everywhere, polite } = {}) => `${FUNCTIONS}
mkdir -p "$run"; ${everywhere ? `rm -f "$run/${id}.at."*` : device ? `rm -f "$run/${id}.at.${device.id}"` : ':'}
running() { command -v tmux >/dev/null && tmux -S "$sock" has-session -t "=mrmak-${id}" 2>/dev/null; }
if running; then
  kept=; for m in "$run/${id}.at."*; do [ ! -f "$m" ] || { kept=1; printf 'at %s %s %s\\n' ${id} "\${m##*.at.}" "$(head -n 1 "$m")"; }; done
  [ -z "$kept" ] || exit 0
fi
: > "$run/${id}.closed"; rm -f "$run/${id}.at."*
if running; then
${polite ? `  # Its CLI ends the way it expects: Ctrl+C cancels, a second one exits.
  tmux -S "$sock" send-keys -t "=mrmak-${id}:" C-c 2>/dev/null; sleep 0.5; tmux -S "$sock" send-keys -t "=mrmak-${id}:" C-c 2>/dev/null
  for step in 1 2 3 4 5 6 7 8 9 10; do running || break; sleep 0.3; done
` : ''}  tmux -S "$sock" kill-session -t "=mrmak-${id}" 2>/dev/null
fi
p=$(cat "$run/${id}.pid" 2>/dev/null || :)
for step in 1 2 3 4 5 6 7 8 9 10; do [ -n "$p" ] && kill -0 "$p" 2>/dev/null || break; sleep 0.3; done
[ -f "$run/helper.sh" ] && sh "$run/helper.sh" stop ${id} </dev/null
rm -f "$run/${id}.pid"; exit 0`;

export const HOOKS = id => JSON.stringify({ hooks: Object.fromEntries([['UserPromptSubmit', 'prompt'], ['Stop', 'stop']].map(([event, step]) => [event, [{ hooks: [{ type: 'command', command: `sh "$HOME/mrmak/.run/helper.sh" ${step} ${id}`, timeout: 120 }] }]])) });
