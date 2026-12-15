"""Build the engine's static data from vendored Project Ignis repos.

Outputs (public/data/, git-ignored, regenerated from pinned vendor commits):
  cards.json    [id, alias, [setcodes], type, atk, def, level, race, attribute, name, ot]
  scripts.json  { "constant.lua": "...", "c32807846.lua": "...", ... }
  texts.json    { id: [card text, str1..strN] } for display; strN labels effect description aid(id, N-1)
  version.json  vendor commit SHAs (used as cache key)

Databases read: cards.cdb + release-*.cdb + prerelease-*.cdb (no rush, skills, unofficial).
"""
import glob, json, os, sqlite3, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VENDOR = os.path.join(ROOT, "vendor")
OUT = os.path.join(ROOT, "public", "data")
os.makedirs(OUT, exist_ok=True)

def sha(repo):
    return subprocess.check_output(["git", "-C", os.path.join(VENDOR, repo), "rev-parse", "HEAD"], text=True).strip()

cards = {}
# prerelease first so cards.cdb / release-*.cdb win when a card is in both (no rush)
dbs = sorted(p for p in glob.glob(os.path.join(VENDOR, "BabelCDB", "prerelease-*.cdb")) if "rush" not in p)
dbs += [os.path.join(VENDOR, "BabelCDB", "cards.cdb")] + sorted(glob.glob(os.path.join(VENDOR, "BabelCDB", "release-*.cdb")))
for path in dbs:
    con = sqlite3.connect(path)
    for row in con.execute("select d.id, d.alias, d.setcode, d.type, d.atk, d.def, d.level, d.race, d.attribute, t.name, d.ot from datas d join texts t on t.id = d.id"):
        cid, alias, setcode, typ, atk, df, level, race, attr, name, ot = row
        setcode &= 0xFFFFFFFFFFFFFFFF
        setcodes = [(setcode >> (16 * i)) & 0xFFFF for i in range(4)]
        cards[cid] = [cid, alias, [s for s in setcodes if s], typ, atk, df, level, race, attr, name, ot]
    con.close()

texts = {}
for path in dbs:
    con = sqlite3.connect(path)
    cols = ", ".join(f"str{i}" for i in range(1, 17))
    for row in con.execute(f"select id, desc, {cols} from texts"):
        if row[0] not in cards:
            continue
        vals = [v or "" for v in row[1:]]
        while len(vals) > 1 and not vals[-1]:
            vals.pop()
        texts[row[0]] = vals
    con.close()
with open(os.path.join(OUT, "texts.json"), "w", encoding="utf-8") as f:
    json.dump(texts, f, ensure_ascii=False, separators=(",", ":"))

with open(os.path.join(OUT, "cards.json"), "w", encoding="utf-8") as f:
    json.dump(sorted(cards.values()), f, ensure_ascii=False, separators=(",", ":"))

cs = os.path.join(VENDOR, "CardScripts")
scripts = {}
for p in glob.glob(os.path.join(cs, "*.lua")):
    scripts[os.path.basename(p)] = open(p, encoding="utf-8", errors="replace").read()
for p in glob.glob(os.path.join(cs, "official", "c*.lua")) + [os.path.join(cs, "unofficial", "proc_unofficial.lua")]:
    scripts[os.path.basename(p)] = open(p, encoding="utf-8", errors="replace").read()
# EDOPro also searches these folders; official/ wins when a name exists in several
for sub in ("pre-release", "pre-errata"):
    for p in glob.glob(os.path.join(cs, sub, "c*.lua")):
        scripts.setdefault(os.path.basename(p), open(p, encoding="utf-8", errors="replace").read())
missing = [c[0] for c in cards.values() if c[3] & 0x20 and f"c{c[0]}.lua" not in scripts and not c[1]]
print(f"effect cards without a script: {len(missing)} {missing[:10]}")
with open(os.path.join(OUT, "scripts.json"), "w", encoding="utf-8") as f:
    json.dump(scripts, f, ensure_ascii=False, separators=(",", ":"))

version = {k: sha(k) for k in ("CardScripts", "BabelCDB", "ocgcore-wasm")}
version["ygopro-core"] = subprocess.check_output(
    ["git", "-C", os.path.join(VENDOR, "ocgcore-wasm"), "ls-tree", "HEAD", "cpp/ygo"], text=True).split()[2]
# content hash of what we ship: the browser cache key, so a rebuild from the same vendor commits still invalidates caches
import hashlib
h = hashlib.sha256()
for name in ("cards.json", "scripts.json", "texts.json"):
    with open(os.path.join(OUT, name), "rb") as f:
        h.update(f.read())
version["build"] = h.hexdigest()[:16]
with open(os.path.join(OUT, "version.json"), "w") as f:
    json.dump(version, f, indent=2)

print(f"{len(cards)} cards from {len(dbs)} dbs, {len(scripts)} scripts")
print(version)
