#!/bin/bash
# Every browser suite against the local site (see README.md): one line per suite, failures below it.
cd "$(dirname "$0")" && mkdir -p shots
PY=${PYTHON:-python3}
fails=0
for t in auth_ui auto_ui course_ui lesson_ui lsnext_ui map_ui mentor_ui new_ui plan_ui progress_ui pulse_ui quest_ui quiz_ui streak_ui \
         nodevice_ui hint_ui focus_ui data_ui errors_ui sw_ui a11y_ui en_smoke en_layout_ui en_features_ui en_enonly_ui en_weeks_ui focus_move_ui arrows_ui tutor_ui en_mute_ui en_mic_ui library_ui rename_ui; do
  out=$($PY $t.py 2>&1); p=$(grep -c '^PASS' <<<"$out"); f=$(grep -c '^FAIL' <<<"$out")
  if grep -q 'Traceback' <<<"$out"; then f=$((f+1)); fi
  echo "$t: pass=$p fail=$f"; grep -E '^FAIL|Traceback|Error|находок' <<<"$out" | head -8
  fails=$((fails+f))
done
echo "== всего провалов: $fails"; exit $((fails>0))
