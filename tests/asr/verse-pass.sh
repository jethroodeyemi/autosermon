#!/bin/bash
# tests/asr/verse-pass.sh <id...>: the shipped director with the verse detector and the reading follower
# (VERSES=1 READALONG=1, verse-director-pass.test.ts: director-pass plus the gate that held each detection) over each service's engine pass, with its real sheet, clock, sound shapes and voices;
# rows to $O/<id>.jsonl (O=.cache/campaign/verses unless set), scored against the operator's scripture where there is any,
# and against the hand-checked readings (.cache/campaign/verses/truth/<id>.json, verse-readings.mjs) where there are some.
# The hashes of the code it ran go to $O/code-<time>.txt (src is edited in parallel).
# T=<test file> runs another copy of the replay (default tests/asr/verse-director-pass.test.ts). A replay that fails is tried once more
# (on 8 Dec one died of the machine running out of memory, not of the code).
cd /c/Users/jethr/Documents/autosermon
O=${O:-.cache/campaign/verses}
T=${T:-tests/asr/verse-director-pass.test.ts}
mkdir -p $O
sha1sum src/main/services/transcription/detect*.ts src/main/services/bible/parser.ts src/main/services/director/index.ts \
  src/main/services/director/segments.ts src/main/services/director/session-model.ts src/main/services/bible/read-along*.ts src/main/services/transcription/reading.ts \
  src/renderer/src/store/index.ts src/shared/passage.ts tests/asr/director-pass.test.ts $T > $O/code-$(date +%H%M%S).txt
for id in "$@"; do
  D=.cache/campaign/$id
  start=$(node -e "import('./tests/asr/sessions/common.mjs').then(m => console.log(m.STARTS['$id'] ?? m.HELD_OUT['$id']))")
  replay() {
    VERSES=1 READALONG=1 SHEET=$D/sheet.json START=$start AUDIOFEAT=.cache/corpus/audiofeat/$id.jsonl VOICES=.cache/corpus/spk/$id.f32 ENGINE=.cache/corpus/engine/$id.jsonl SONGS=$D/songs.json OUT=$O/$id.jsonl \
      npx vitest run --config tests/asr/vitest.asr.config.ts $T > $O/$id.log 2>&1
  }
  replay || replay || { echo "$id replay failed"; tail -30 $O/$id.log; continue; }
  if [ -f .cache/corpus/scripture/$id.json ]; then
    adj=.cache/corpus/scripture/$id.adjust.json
    node tests/asr/score-verses.mjs .cache/corpus/scripture/$id.json $O/$id.jsonl --engine .cache/corpus/engine/$id.jsonl $( [ -f $adj ] && echo --adjust $adj ) --print > $O/$id.score.txt 2>&1
    echo "== $id $(date +%H:%M:%S)"; head -1 $O/$id.score.txt
  else
    echo "== $id $(date +%H:%M:%S) (no OCR truth)"
  fi
  node tests/asr/verse-audit.mjs $id --dir $O
done
