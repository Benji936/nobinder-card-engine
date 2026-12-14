"""Build public/data/banlists.json from vendor/LFLists (Project Ignis), for the combo simulator.

Output: [{"name": "2026.10 TCG", "commit": "<sha>", "cards": {"<code>": 0|1|2}}]. Cards not listed are unlimited (3).
Whitelist formats (GOAT, Speed, Rush) are skipped: the simulator's universal Deck is a blacklist model.
"""
import json, os, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "vendor", "LFLists")
FILES = ["0TCG.lflist.conf", "OCG.lflist.conf", "World.lflist.conf", "Traditional.lflist.conf"]

commit = subprocess.check_output(["git", "-C", SRC, "rev-parse", "HEAD"], text=True).strip()
out = []
for fn in FILES:
    name, cards, whitelist = None, {}, False
    with open(os.path.join(SRC, fn), encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line.startswith("!"):
                name = line[1:].strip()
            elif line.startswith("$whitelist"):
                whitelist = True
            elif line[:1].isdigit():
                code, count = line.split()[:2]
                cards[code] = int(count)
    if name and not whitelist:
        out.append({"name": name, "commit": commit, "cards": cards})
with open(os.path.join(ROOT, "public", "data", "banlists.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, separators=(",", ":"))
print([(b["name"], len(b["cards"])) for b in out])
