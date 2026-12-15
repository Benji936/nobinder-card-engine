"""Build public/data/banlists.json from vendor/LFLists (Project Ignis), for the combo simulator.

Output: [{"format": "TCG", "name": "2026.10 TCG", "commit": "<sha>", "cards": {"<code>": 0|1|2}}], newest first per format
(past lists come from LFLists' git history). Cards not listed are unlimited (3). No Master Duel or Genesys list exists upstream.
Whitelist formats (GOAT, Speed, Rush) are skipped: the simulator's universal Deck is a blacklist model.
"""
import json, os, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "vendor", "LFLists")

def git(*a):
    return subprocess.check_output(["git", "-C", SRC, *a], text=True, encoding="utf-8")

def parse(text):
    name, cards, whitelist = None, {}, False
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("!"):
            name = line[1:].strip()
        elif line.startswith("$whitelist"):
            whitelist = True
        elif line[:1].isdigit():
            code, count = line.split()[:2]
            cards[code] = int(count)
    return name, cards, whitelist

# format -> (file, how many past lists to keep from git history; needs a full clone: git fetch --unshallow)
FORMATS = {"TCG": ("0TCG.lflist.conf", 8), "OCG": ("OCG.lflist.conf", 8), "Worlds": ("World.lflist.conf", 1), "Traditional": ("Traditional.lflist.conf", 1)}
out = []
for fmt, (fn, keep) in FORMATS.items():
    seen = set()
    for c in git("log", "--format=%H", "--", fn).split():  # newest first
        try:
            name, cards, whitelist = parse(git("show", f"{c}:{fn}"))
        except subprocess.CalledProcessError:
            continue  # file was named differently back then
        if name and not whitelist and name not in seen:
            seen.add(name)
            out.append({"format": fmt, "name": name, "commit": c, "cards": cards})
        if len(seen) >= keep:
            break
with open(os.path.join(ROOT, "public", "data", "banlists.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, separators=(",", ":"))
print([(b["format"], b["name"], len(b["cards"])) for b in out])
