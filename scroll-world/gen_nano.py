#!/usr/bin/env python3
"""Generate scroll-world scene stills with Google's Nano Banana (Gemini image
model) via the REST API — no SDK, stdlib only, so no cryptography wheel needed.

Usage:
    GEMINI_API_KEY=...  python3 scroll-world/gen_nano.py          # all 6 scenes
    GEMINI_API_KEY=...  python3 scroll-world/gen_nano.py 1 4      # just scenes 1 and 4
    NANO_MODEL=gemini-3-pro-image-preview python3 ... gen_nano.py # Nano Banana Pro

Reads the clean-diorama prompts in scroll-world/prompts/still_N.txt and sends the
user's own reference stills (assets/4.jpg, assets/2.jpg) as style anchors.
Saves results to scroll-world/stills_nano/sceneN.png. Nothing is printed except
status; the API key is never echoed.
"""
import os, sys, json, base64, pathlib, urllib.request, urllib.error

KEY = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
if not KEY:
    sys.exit("ERROR: set GEMINI_API_KEY (free key from https://aistudio.google.com/apikey)")

MODEL = os.environ.get("NANO_MODEL", "gemini-2.5-flash-image")
WORK = pathlib.Path(__file__).resolve().parent
REF_DIR = WORK / "assets"
REFS = ["4.jpg", "2.jpg"]                 # cleanest diorama references
OUT = WORK / "stills_nano"
OUT.mkdir(exist_ok=True)
ENDPOINT = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent?key={KEY}"

STYLE_TAIL = (" Match the art style, tilt-shift miniature scale, dark glossy floor, rainbow "
              "floor congestion heatmap and glowing floating product bubble pins of the "
              "attached reference images, but render a CLEAN scene: no UI panels, no "
              "dashboards, no charts, no text, no letters, no numbers. Wide 3:2 landscape.")

def b64(p): return base64.b64encode(pathlib.Path(p).read_bytes()).decode()

def gen(i):
    prompt = (WORK / f"prompts/still_{i}.txt").read_text().strip() + STYLE_TAIL
    parts = [{"text": prompt}]
    for r in REFS:
        parts.append({"inline_data": {"mime_type": "image/jpeg", "data": b64(REF_DIR / r)}})
    body = {"contents": [{"parts": parts}],
            "generationConfig": {"responseModalities": ["IMAGE"]}}
    req = urllib.request.Request(ENDPOINT, data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        data = json.load(urllib.request.urlopen(req, timeout=180))
    except urllib.error.HTTPError as e:
        print(f"[{i}] HTTP {e.code}: {e.read().decode()[:400]}")
        return False
    except Exception as e:
        print(f"[{i}] ERROR: {e}")
        return False
    try:
        for part in data["candidates"][0]["content"]["parts"]:
            blob = part.get("inlineData") or part.get("inline_data")
            if blob:
                (OUT / f"scene{i}.png").write_bytes(base64.b64decode(blob["data"]))
                print(f"[{i}] OK -> stills_nano/scene{i}.png")
                return True
    except (KeyError, IndexError):
        pass
    print(f"[{i}] no image in response: {json.dumps(data)[:400]}")
    return False

ids = sys.argv[1:] or [str(x) for x in range(1, 7)]
ok = sum(gen(i) for i in ids)
print(f"done: {ok}/{len(ids)} generated")
