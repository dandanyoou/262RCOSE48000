#!/bin/bash
# Generate one scene still via Codex image_gen, using the user's Google Flow
# reference images (2.jpg + 4.jpg = cleanest miniature-diorama frames) as style anchors.
WORK="/Users/test/rodo/scroll-world"
IMGDIR="/private/tmp/claude-501/-Users-test-rodo/f0fa4876-c695-42db-975f-cfde95d033c9/images"
MODEL="${MODEL:-gpt-5.1-codex-mini}"   # free ChatGPT tier only supports mini models
i="$1"
PROMPT="$(cat "$WORK/prompts/still_$i.txt")"

codex exec -m "$MODEL" -C "$WORK" -s workspace-write --skip-git-repo-check \
  'Use the image generation tool ($imagegen) to generate the following image and save it. '"$PROMPT"' Match the art style, miniature tilt-shift scale, dark glossy reflective floor, rainbow floor congestion heatmap and glowing floating product bubble pins of the attached reference images, but render a CLEAN scene with NO UI panels, NO dashboards, NO charts, NO text, NO letters, NO numbers. Wide 3:2 landscape, high resolution. Save it as ./stills/still_'"$i"'.png. Do not do anything else.' \
  -i "$IMGDIR/4.jpg" -i "$IMGDIR/2.jpg" \
  < /dev/null > "$WORK/logs/still_$i.log" 2>&1

if [ -f "$WORK/stills/still_$i.png" ]; then
  echo "OK still_$i.png ($(ls -la "$WORK/stills/still_$i.png" | awk '{print $5}') bytes)"
else
  echo "FAIL still_$i (see logs/still_$i.log)"
fi
