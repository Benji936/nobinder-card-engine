"""Build the engine's static data from vendored Project Ignis repos.

Outputs (public/data/, git-ignored, regenerated from pinned vendor commits):
  cards.json    [id, alias, [setcodes], type, atk, def, level, race, attribute, name, ot]
  scripts.json  { "constant.lua": "...", "c32807846.lua": "...", ... }
  texts.json    { id: [card text, str1..strN] } for display; strN labels effect description aid(id, N-1)
  version.json  vendor commit SHAs (used as cache key)

Databases read: cards.cdb + release-*.cdb + prerelease-*.cdb (no rush, skills, unofficial).
Region bits (ot 1 OCG, 2 TCG) are completed from YGOPRODeck release dates, cached in vendor/ygoprodeck/cardinfo.json.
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

# Region fix: BabelCDB's ot lags behind real releases (a card out in the TCG can still be OCG only). YGOPRODeck's
# release dates add the missing region bits; bits are only ever added. Cached once: delete the file to refresh.
import datetime, urllib.request
YGO = os.path.join(VENDOR, "ygoprodeck", "cardinfo.json")
if not os.path.exists(YGO):
    os.makedirs(os.path.dirname(YGO), exist_ok=True)
    req = urllib.request.Request("https://db.ygoprodeck.com/api/v7/cardinfo.php?misc=yes", headers={"User-Agent": "card-data-build"})
    with urllib.request.urlopen(req, timeout=120) as r, open(YGO, "wb") as f:
        f.write(r.read())
ygo_date = datetime.date.fromtimestamp(os.path.getmtime(YGO)).isoformat()
today = datetime.date.today().isoformat()
ygo = json.load(open(YGO, encoding="utf-8"))["data"]

# Official passcodes for prerelease cards: BabelCDB keeps a prerelease card under a placeholder id (1xxxxxxxx) until
# it migrates, while hosts (NoBinder) send the printed passcode. Matched by exact name; the card is added under the
# official id too (row, text, script with placeholder ids rewritten). Once BabelCDB migrates, cards.cdb has it.
by_name = {}
for x in ygo:
    by_name.setdefault(x["name"], x["id"])
official = {}
for c in list(cards.values()):
    pid = c[0]
    if pid >= 100000000 and not c[1]:
        oid = by_name.get(c[9])
        if oid and oid < 100000000 and oid not in cards:
            official[pid] = oid
            cards[oid] = [oid] + c[1:]
            c[1] = oid  # the placeholder becomes an alternate id of the official card: one search entry
print(f"prerelease cards also under their official passcode: {len(official)}")

fixed = {1: [], 2: []}
for x in ygo:
    mi = (x.get("misc_info") or [{}])[0]
    for bit, key in ((2, "tcg_date"), (1, "ocg_date")):
        d = mi.get(key)
        if not d or d > today:
            continue  # unreleased (or only announced) there
        for cid in {x["id"], *(i["id"] for i in x.get("card_images", []))}:
            c = cards.get(cid)
            if c and not c[10] & bit:
                c[10] |= bit
                if not c[1]:
                    fixed[bit].append(c[9])
for c in cards.values():  # alternate artworks follow their original
    if c[1] in cards:
        c[10] |= cards[c[1]][10] & 3
for bit, region in ((2, "TCG"), (1, "OCG")):
    print(f"region fix (YGOPRODeck {ygo_date}): {len(fixed[bit])} cards now also {region}, e.g. {fixed[bit][:5]}")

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
for pid, oid in official.items():
    if pid in texts:
        texts[oid] = texts[pid]
with open(os.path.join(OUT, "texts.json"), "w", encoding="utf-8") as f:
    json.dump(texts, f, ensure_ascii=False, separators=(",", ":"))

with open(os.path.join(OUT, "cards.json"), "w", encoding="utf-8") as f:
    json.dump(sorted(cards.values()), f, ensure_ascii=False, separators=(",", ":"))

# Archetype names for the search filter. The cdbs hold setcodes but no names; YGOPRODeck gives each card one archetype
# name. A setcode takes the name most of its cards agree on, read first from cards with a single setcode, then from
# cards whose other setcodes are already named. shortcut: a setcode no card names (or under 60% agreement) is left out
# of the filter; ship a setname table (EDOPro strings.conf) if one is vendored later.
import collections
arch = {c["id"]: c["archetype"] for c in ygo if c.get("archetype")}
setnames = {}
for _ in range(3):
    votes = collections.defaultdict(collections.Counter)
    for c in cards.values():
        a = arch.get(c[0]) or arch.get(c[1])
        if not a or not c[2]:
            continue
        open_ = [s for s in c[2] if s not in setnames]
        if len(open_) == 1 and a not in (setnames[s] for s in c[2] if s in setnames):
            votes[open_[0]][a] += 1
    for s, cnt in votes.items():
        a, k = cnt.most_common(1)[0]
        if k / sum(cnt.values()) >= 0.6:
            setnames[s] = a
with open(os.path.join(OUT, "setnames.json"), "w", encoding="utf-8") as f:
    json.dump({str(k): v for k, v in sorted(setnames.items())}, f, ensure_ascii=False, separators=(",", ":"))
print(f"archetype names for {len(setnames)} of {len({s for c in cards.values() for s in c[2]})} setcodes")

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
import re
for pid, oid in official.items():
    src = scripts.get(f"c{pid}.lua")
    if src is not None and f"c{oid}.lua" not in scripts:
        scripts[f"c{oid}.lua"] = re.sub(r"\b1\d{8}\b", lambda m: str(official.get(int(m.group()), m.group())), src)
missing = [c[0] for c in cards.values() if c[3] & 0x20 and f"c{c[0]}.lua" not in scripts and not c[1]]
print(f"effect cards without a script: {len(missing)} {missing[:10]}")
with open(os.path.join(OUT, "scripts.json"), "w", encoding="utf-8") as f:
    json.dump(scripts, f, ensure_ascii=False, separators=(",", ":"))

version = {k: sha(k) for k in ("CardScripts", "BabelCDB", "ocgcore-wasm")}
version["ygoprodeck"] = ygo_date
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
