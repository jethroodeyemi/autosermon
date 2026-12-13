#!/bin/bash
# Re-reads (glimpse-pass.mjs) over the three song stretches of the 29 Nov clip only (NkwBbg 660+900),
# each started early enough that every re-read near a truth line sees the same window a whole-clip pass would.
#   bash tests/asr/separation/glimpse-songs.sh <audio16k.wav> <out.jsonl> [extra glimpse-pass args, e.g. --window 6]
set -e
cd /c/Users/jethr/Documents/autosermon
audio="$1"
out="$2"
shift 2
: > "$out"
for span in "0 170" "305 130" "495 110"; do
  set -- $span "$@"
  from=$1
  secs=$2
  shift 2
  part="$out.part"
  if [ "$from" = "0" ]; then
    npx vite-node --config vitest.config.ts tests/asr/glimpse-pass.mjs -- "$audio" "$part" --seconds "$secs" "$@" 2>&1 | tail -n 1
  else
    npx vite-node --config vitest.config.ts tests/asr/glimpse-pass.mjs -- "$audio" "$part" --from "$from" --seconds "$secs" "$@" 2>&1 | tail -n 1
  fi
  cat "$part" >> "$out"
  rm -f "$part"
done
echo "$(wc -l < "$out") re-reads -> $out"
