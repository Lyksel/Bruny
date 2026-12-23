#!/bin/bash
# Minimal Claude Code: one transcript per session; "write <file> <text>" is a turn.
# "slow <file> <text>" writes the file and then stays in its turn until ~/go exists.
[ "$1" = --version ] && { echo "9.9.9 (Claude Code)"; exit 0; }
[ "$1" = auth ] && exit 0
mode=new
while [ $# -gt 0 ]; do case "$1" in --session-id) id=$2; shift;; --resume) id=$2; mode=resumed; shift;; --settings) settings=$2; shift;; esac; shift; done
folder="$HOME/.claude/projects/$(pwd | sed 's/[^a-zA-Z0-9]/-/g')"; mkdir -p "$folder"; log="$folder/$id.jsonl"
chat=$(printf '%s' "$settings" | sed -n 's/.*helper.sh[^ ]* stop \([0-9a-f-]*\).*/\1/p')
hook() { [ -z "$chat" ] || printf '{"transcript_path":"%s"}' "$log" | sh "$HOME/mrmak/.run/helper.sh" "$1" "$chat"; }
echo "READY $mode $(pwd)"
count=0
while IFS= read -r input; do
  input=$(printf '%s' "$input" | tr -d '\r' | sed 's/\x1b\[20[01]~//g')
  case "$input" in
    write*|slow*) set -- $input; count=$((count + 1))
      hook prompt
      echo "{\"type\":\"user\",\"uuid\":\"u$$-$count\",\"message\":{\"role\":\"user\",\"content\":\"write $2\"}}" >> "$log"
      echo "$3" > "$2"
      if [ "$1" = slow ]; then echo "WORKING $2"; while [ ! -e "$HOME/go" ]; do sleep 0.2; done; echo "$3 finished" > "$2"; fi
      echo "{\"type\":\"assistant\",\"uuid\":\"a$$-$count\",\"message\":{\"id\":\"m$$-$count\",\"role\":\"assistant\",\"stop_reason\":\"end_turn\",\"content\":[{\"type\":\"text\",\"text\":\"Wrote $2\"}]}}" >> "$log"
      hook stop
      echo "DONE $2";;
    quit) exit 0;;
  esac
done
