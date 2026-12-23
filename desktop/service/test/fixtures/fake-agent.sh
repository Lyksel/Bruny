#!/bin/bash
# Stands in for Codex, OpenCode, Antigravity and Kimi, whichever name it is started as.
# "write <file> <text>" is a turn; each one records it the way the real CLI would.
name=$(basename "$0"); given="$*"
case " $given " in *' --version '*) [ "$name" = opencode ] && echo "1.9.0" || echo "$name 9.9.9"; exit 0;; *' --help '*) echo "  --no-daemon  run here"; exit 0;; esac
uuid() { cat /proc/sys/kernel/random/uuid 2>/dev/null || printf '%08x-0000-4000-8000-%012x' "$RANDOM$RANDOM" "$RANDOM"; }
mode=new
while [ $# -gt 0 ]; do case "$1" in resume|--conversation|--session) id=$2; mode=resumed; shift;; --log-file) log=$2; shift;; esac; shift; done
case "$name" in
  codex) folder="$HOME/.codex/sessions/2026/12/23"; mkdir -p "$folder"; id=${id:-$(uuid)}
    log=$(ls "$folder"/*"$id".jsonl 2>/dev/null | head -n 1); [ -n "$log" ] || { log="$folder/rollout-2026-12-23T10-00-00-$id.jsonl"
    echo "{\"type\":\"session_meta\",\"payload\":{\"id\":\"$id\",\"cwd\":\"$(pwd)\",\"originator\":\"$CODEX_INTERNAL_ORIGINATOR_OVERRIDE\",\"source\":\"cli\"}}" > "$log"; };;
  agy) id=${id:-$(uuid)}; echo "I1223 10:00:00.000000 1 main.go:1] Created conversation $id" >> "$log";;
  kimi) id=${id:-session_$(uuid)}; echo "Session: $id";;
  opencode) id=${id:-ses_$RANDOM$RANDOM};;
esac
revision=0
state() { revision=$((revision + 1)); printf '{"chatId":"%s","launchId":"%s","nativeId":"%s","activity":"%s","completion":%s,"revision":%s}' "$MRMAK_OPENCODE_CHAT_ID" "$MRMAK_OPENCODE_LAUNCH_ID" "$id" "$1" "$2" "$revision" > "$MRMAK_OPENCODE_STATE.t"; mv -f "$MRMAK_OPENCODE_STATE.t" "$MRMAK_OPENCODE_STATE"; }
[ "$name" != opencode ] || { state idle null; case "$OPENCODE_CONFIG_CONTENT" in *observer/opencode/v1.mjs*) [ ! -s "$HOME/mrmak/.run/observer/native-context.mjs" ] || echo OBSERVED;; esac; }
echo "READY $name $mode $id [$given]"
while IFS= read -r input; do
  input=$(printf '%s' "$input" | tr -d '\r' | sed 's/\x1b\[20[01]~//g')
  case "$input" in
    write*) set -- $input
      [ "$name" != codex ] || echo '{"type":"event_msg","payload":{"type":"task_started"}}' >> "$log"
      [ "$name" != opencode ] || state working null
      echo "$3" > "$2"
      [ "$name" != codex ] || { echo "{\"type\":\"event_msg\",\"payload\":{\"type\":\"agent_message\",\"message\":\"Wrote $2\"}}"; echo "{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_complete\",\"turn_id\":\"t-$2\",\"last_agent_message\":\"Wrote $2\"}}"; } >> "$log"
      [ "$name" != opencode ] || state idle "\"m-$2\""
      echo "DONE $2";;
    quit) exit 0;;
  esac
done
