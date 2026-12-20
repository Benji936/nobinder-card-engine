# Shipping the combo engine inside NoBinder: legal analysis

**This is not legal advice.** It is an engineering reading of licence texts and public pages, written to frame
questions for a lawyer. Every point marked **[LAWYER]** needs one. Points marked **[UNVERIFIED]** could not be
checked from a primary source during this research and must not be relied on.

Date of research: 2026-12-18. Scope: this repo (`nobinder-card-engine`, branch `combo-sim-poc`) and NoBinder
(`TradeMarket`), both read only. Extends `docs/LEGAL-QUESTIONS.md` (open questions written during the POC).

---

## 1. What is shipped, and under what licence (from the files)

| Component | What the files say | Source of the finding |
|---|---|---|
| `ocgcore-wasm` 0.1.7 (npm) | `package.json`: `"license": "MIT"`. `LICENSE.md`: "MIT License, Copyright (c) 2025 Simone Miraglia". The npm package ships `lib/ocgcore.sync.wasm` / `.jspi.wasm` but no C++ source. | `node_modules/ocgcore-wasm/package.json:42`, `node_modules/ocgcore-wasm/LICENSE.md` (main checkout) |
| EDOPro core (ygopro-core) compiled into that `.wasm` | AGPL-3.0, commit `1e3bcfd9…` (submodule `cpp/ygo` of ocgcore-wasm `70003ac`). The MIT label covers only the JS/TS wrapper and `wasm.cpp` glue; the binary contains AGPL code. | `THIRD_PARTY_NOTICES` items 1 and 3; `public/data/version.json`; upstream README: "licensed under the GNU Affero General Public License, version 3 or later" — https://github.com/edo9300/edopro |
| Lua 5.4 (inside the core) | MIT | `THIRD_PARTY_NOTICES` item 2; https://www.lua.org/license.html |
| CardScripts (`vendor/CardScripts`) | `COPYING` = "GNU AFFERO GENERAL PUBLIC LICENSE Version 3, 19 November 2007". README: "Copyright (C) 2020 Project Ignis contributors", AGPL "either version 3 of the License, or (at your option) any later version". Shipped as `public/data/scripts.json` (34 MB, the `.lua` files unmodified). | `vendor/CardScripts/COPYING`, `vendor/CardScripts/README.md:36-51`; https://github.com/ProjectIgnis/CardScripts |
| BabelCDB (`vendor/BabelCDB`) | **No LICENSE / COPYING file.** README says nothing about licence ("External contributions are not allowed here"). Shipped as `cards.json` (stats, setcodes, English names) **and `texts.json` (6 MB: full English card text + effect strings)**. | `ls -a vendor/BabelCDB`; `vendor/BabelCDB/README.md`; `scripts/build-data.py:3-7,65-78`; https://github.com/ProjectIgnis/BabelCDB |
| LFLists (`vendor/LFLists`) | **No LICENSE file.** Content is banlist dates + passcodes (largely facts copied from Konami's published lists). Shipped as `banlists.json`. | `ls -a vendor/LFLists`; https://github.com/ProjectIgnis/LFLists |
| YGOPRODeck card list | Fetched once at build time (`https://db.ygoprodeck.com/api/v7/cardinfo.php?misc=yes`), cached in `vendor/ygoprodeck/cardinfo.json`, used only to add region bits (`ot`) to `cards.json`. Not shipped as such. | `scripts/build-data.py:35-63` |
| Card images | **Hotlinked** from `https://images.ygoprodeck.com/images/cards_small/{id}.jpg` and `/cards/{id}.jpg`. NoBinder by contrast mirrors images to Cloudflare R2. | `src/sim/main.ts:13,26`, `src/demo/explorer.ts:11-12`; `TradeMarket/README.md` ("card images mirrored to Cloudflare R2") |
| This repo's own code | `LICENSE` = AGPL-3.0; `package.json`: `"license": "AGPL-3.0-or-later"`. **No git remote: the source is not public yet.** | `LICENSE`, `package.json:6`, `git remote -v` (empty) |
| NoBinder | GitHub `Benji936/0nefor0ne`, **visibility PRIVATE**, no licence (`licenseInfo: null`), `package.json` `"private": true`. Website on Vercel + phone app in **Capacitor shells** (same Vue code base). Terms page already carries a Konami non-affiliation notice and credits YGOProdeck. | `gh repo view` in `TradeMarket`; `TradeMarket/package.json:3`; `TradeMarket/README.md` tech stack table; `frontend/src/components/Pages/App/TermsPage.vue:86` |

### Discrepancies found in this repo (fix before shipping, whatever option is chosen)

Items 1-3 and the image hotlinks (§5) are now fixed: `THIRD_PARTY_NOTICES` now takes its
pins from `version.json` and lists LFLists, YGOPRODeck and card images; `src/images.ts` reads NoBinder's R2 mirror
(`VITE_R2_CARDS_BASE` in `.env`). Item 4: every page (explorer, sim, tools) shows a "Source · AGPL" link to https://github.com/Benji936/nobinder-card-engine at the built commit (`src/source-link.ts`, `__COMMIT__` set in `vite.config.ts`).

1. `THIRD_PARTY_NOTICES` item 5 says "Card text is not shipped". The build now ships `texts.json` with full card text.
2. `THIRD_PARTY_NOTICES` pins CardScripts `35c181d2…` and BabelCDB `59c0a67a…`; the build actually used CardScripts
   `87253b31…` and BabelCDB `4eb71528…` (`public/data/version.json`). Generate the notices from `version.json`.
3. LFLists and YGOPRODeck (build input) are not listed in `THIRD_PARTY_NOTICES`.
4. No "Source" link exists in the sim UI yet (grep of `src/sim`, `sim.html`); `docs/INTEGRATION.md:17` plans one.

---

## 2. Copyleft obligations by shipping option

Licence texts used: AGPL-3.0 — https://www.gnu.org/licenses/agpl-3.0.html ; GPL FAQ — https://www.gnu.org/licenses/gpl-faq.html

Key clauses:

- **Sec. 0 "convey"**: "any kind of propagation that enables other parties to make or receive copies", and "Mere
  interaction with a user through a computer network, with no transfer of a copy, is not conveying."
- **Sec. 6**: conveying object code requires also conveying "the machine-readable Corresponding Source".
  Sec. 1 defines Corresponding Source as all source needed to generate, install, run and modify the object code.
- **Sec. 13**: "if you modify the Program, your modified version must prominently offer all users interacting with it
  remotely … an opportunity to receive the Corresponding Source … at no charge".
- **Sec. 5 (aggregate)**: a covered work placed beside separate works, "not combined with it such as to form a
  larger program", does not extend the licence to the other parts.
- **Sec. 10**: no "further restrictions" on the rights granted.
- FAQ **#MereAggregation**: pipes, sockets, command-line arguments are "communication mechanisms normally used between
  two separate programs"; "If modules are designed to run linked together in a shared address space, that almost
  surely means combining them into one program." — https://www.gnu.org/licenses/gpl-faq.html#MereAggregation
- FAQ **#GPLPlugins**: plug-ins that "make function calls to each other and share data structures" form "a single
  combined program". — https://www.gnu.org/licenses/gpl-faq.html#GPLPlugins
- FAQ **#DoesTheGPLAllowMoney**: "Yes, the GPL allows everyone to do this." — https://www.gnu.org/licenses/gpl-faq.html#DoesTheGPLAllowMoney

Reading (mine, not the licence's words): sending the `.wasm`, the JS and `scripts.json` to a browser transfers a
copy, so it is **conveying** (sec. 0, 6), not mere network interaction. Every client-side option therefore owes the
Corresponding Source to every user, independent of sec. 13. **[LAWYER]** confirm.

### (a) Engine bundled into NoBinder's frontend (same Vite build, imported as a module)

- **Network clause**: moot — copies are conveyed, so sec. 6 applies directly; sec. 13 also applies (the engine is
  modified/extended by our own code).
- **What must be published**: the Corresponding Source of the conveyed work. If the engine is linked into NoBinder's
  bundle (same JS realm, direct function calls, shared data structures), the FAQ's reading is that this is one combined
  program — so the Corresponding Source would arguably include **NoBinder's frontend code that forms the program with
  it** (at least the Vue app/bundle that imports it). That would require offering NoBinder's frontend source under
  AGPL to every user. **[LAWYER]** — this is the core risk; how far "the program" extends inside one SPA bundle
  (code-split chunk vs whole app) is not settled by the texts.
- **Reaches NoBinder's code?** Likely yes, for the frontend. Supabase backend / Edge Functions talk over HTTP and are
  not part of the conveyed bundle — probably not reached. **[LAWYER]**
- **Paid plans**: charging is allowed (FAQ #DoesTheGPLAllowMoney), but anyone who receives the AGPL work may
  redistribute it (sec. 10: no further restrictions); a paywall cannot stop a paying user from republishing the
  engine — and, if the frontend is a combined work, the frontend too.
- **Phone app (Capacitor)**: bundling AGPL code into store-distributed apps raises a separate known conflict between
  GPL-family terms and app-store terms of use (sec. 10 "no further restrictions"). **[UNVERIFIED]** — the FSF's
  position on App Store distribution was not fetched in this research. **[LAWYER]**

### (b) Separate app from this repo, on its own origin (e.g. `engine.nobinder.com`), embedded by iframe + `postMessage`

This is the design in `docs/INTEGRATION.md` (two repos, two origins, Web Worker, JSON over `postMessage`).

- **Network clause**: copies are still conveyed to the browser, so sec. 6 applies; sec. 13 applies to the engine app.
  Practical duty: publish this repo (it has no remote today), pinned vendor commits, ygopro-core `1e3bcfd` + ocgcore-wasm
  `wasm.cpp`/`build.sh` (`docs/BUILD-WASM.md`), the build scripts, and show a visible "Source" link to the exact deployed
  tag inside the engine UI.
- **What must be published**: the whole engine app (it is AGPL-3.0-or-later already). Not NoBinder.
- **Reaches NoBinder's code?** The argument that it does not: separate program, separate origin (no shared address
  space — the browser isolates cross-origin frames), communication by serialized JSON messages, i.e. the "pipes,
  sockets" end of FAQ #MereAggregation. The counter-argument: NoBinder's Combos tab is designed around the engine and
  useless without it, and the JSON protocol may be "intimate" (FAQ #GPLPlugins) if it exposes engine internals. Keep
  the protocol narrow and documented (`docs/PROTOCOL.md`), keep NoBinder working without the engine, never import
  engine code into NoBinder. **[LAWYER]** — this is a well-reasoned position, not a guarantee (already listed in
  `docs/LEGAL-QUESTIONS.md` §1).
- **Paid plans**: NoBinder may gate *access to the tab* by plan; the engine's code stays AGPL and anyone can self-host
  it from the public repo. Accept that a competitor could run the same engine — that is the price of the licence.
- **Phone app**: load the engine origin in a WebView/iframe at runtime rather than packaging its files into the store
  binary; then the store binary contains no AGPL code. **[LAWYER]** confirm.

### (c) Server-side service (engine runs on our servers, browser receives only states/prompts)

- **Network clause**: no copy is conveyed (sec. 0 carve-out), so sec. 6 does not bite; **sec. 13 does** if we modify
  the program — and our host/bridge/server code around ocgcore and the scripts is a modification. So the source of the
  *service* must still be offered to its users, at no charge.
- **What must be published**: the service's Corresponding Source (engine + server wrapper). Not NoBinder, as long as
  NoBinder talks to it over HTTP/WebSocket.
- **Reaches NoBinder's code?** Least likely of the three.
- **Paid plans**: same as (b).
- **Other consequences**: scripts and card DB stay on the server (helps §3 below); but every duel step is a round
  trip, the sim is stateful per user (memory, scaling, cost), and offline/mobile use is lost. Large engineering change
  from the current all-in-browser POC.

---

## 3. Can scripts and card DBs be sent to browsers?

- **CardScripts (AGPL-3.0)**: yes, on AGPL terms. They are shipped in source form already (`.lua` text), so sending
  them satisfies "Corresponding Source" for themselves; keep `COPYING`, the README copyright notice and per-file
  author lines (`THIRD_PARTY_NOTICES` item 4 says they are concatenated "unmodified" — keep that true), and link the
  upstream commit. Sources: `vendor/CardScripts/COPYING`, `vendor/CardScripts/README.md:36-51`.
- **BabelCDB (no licence)**: **no permission is declared.** Default copyright rules mean no right to redistribute is
  granted, to whatever extent the DB is protectable. Mitigating: the fields used are mostly facts (IDs, ATK/DEF,
  types) and Konami's own card text; in the EU a database right may still protect the compilation (Directive
  96/9/EC — https://eur-lex.europa.eu/eli/dir/1996/9/oj) **[LAWYER]**. Shipping `texts.json` (Konami's card text,
  compiled by Project Ignis) is the most exposed part. Options: (1) ask Project Ignis for written permission;
  (2) rebuild `cards.json`/`texts.json` from NoBinder's own card data (YGOPRODeck-sourced, which NoBinder already uses
  under the same Konami exposure) and keep from BabelCDB only what the engine needs and nothing else supplies
  (setcodes, Lua-relevant flags) — still a BabelCDB extract **[LAWYER]**; (3) option (c) keeps the DB server-side, which
  reduces but does not remove the question (it is still copied and used).
- **LFLists (no licence)**: same position as BabelCDB, much lower stakes — banlists are Konami's published facts and
  NoBinder could rebuild them from Konami's official lists. Source: `ls -a vendor/LFLists`.
- **Generated JSON outputs**: `scripts.json` is the AGPL scripts themselves (AGPL). `relations.json` etc. are outputs
  of AGPL code run on AGPL scripts — status open (`docs/INTEGRATION.md:42`). **[LAWYER]**

---

## 4. Konami IP

- **What is Konami's**: card names, card text, card artwork, the "Yu-Gi-Oh!" word mark and logos. YGOPRODeck's footer:
  card images and text are "copyright 4K Media Inc, a subsidiary of Konami Digital Entertainment, Inc." —
  https://ygoprodeck.com/api-guide/ (site-wide footer). EDOPro README: "Yu-Gi-Oh! is a trademark of Shueisha and
  Konami." — https://github.com/edo9300/edopro . Game rules/mechanics as such are generally not protected by copyright,
  but their expression (text, art) is **[LAWYER]**.
- **How comparable sites handle it** (fetched 2026-12-18):
  - **YGOPRODeck**: commercial (Premium subscription, TCGplayer/Cardmarket partner links); footer: "not produced by,
    endorsed by, supported by, or affiliated with 4k Media or Konami". — https://ygoprodeck.com/
  - **EDOPro / Project Ignis**: free, AGPL, volunteer-run, explicit non-affiliation line; no monetisation seen on the
    repo page; no takedown found there. — https://github.com/edo9300/edopro
  - **Duelingbook**: live, shows card images from its own host `images.duelingbook.com`, third-party ads per its privacy
    policy and a donation store; no Konami disclaimer found on the homepage. — https://www.duelingbook.com/ ,
    https://www.duelingbook.com/privacy-policy
  - **Master Duel Meta / Duel Links Meta**: commercial (shop, ad cookies, "© … Duel Links Meta LLC"); no Konami
    disclaimer found in the fetched text (page partially failed to render). —
    https://www.masterduelmeta.com/terms-of-service/
  - **Dueling Network** (automated-ish fan sim shut down around 2016 after Konami legal action): **[UNVERIFIED]** — the
    source fetch failed; do not cite until checked.
  - **Konami fan-content policy**: none found; yugioh-card.com links only to general Terms of Use at
    https://legal.konami.com/kdeus/btob/terms/tou/en/ (not read). **[UNVERIFIED]**
  - **GitHub DMCA notices by Konami against ygopro/ocgcore repos**: not searched (https://github.com/github/dmca).
    **[UNVERIFIED]**
- **Realistic risk for NoBinder**: NoBinder already displays Konami names, text and images commercially with a
  disclaimer (`TermsPage.vue:86`), the same posture as YGOPRODeck. A combo *simulator* is a step closer to a playable
  game than a database or a trade site, which is the category Konami is believed to have acted against before
  (Dueling Network — unverified). Factors that lower risk: no PvP/online play, no "Yu-Gi-Oh!" mark in product names or
  logos, no paywall specifically on the sim's card content, keep the disclaimer visible in the tab. Factors that raise
  it: charging for the sim itself, mobile store distribution, marketing it as "play Yu-Gi-Oh!". This is a business-risk
  judgment, not a licence question. **[LAWYER]** (IP / trademark counsel).

---

## 5. YGOPRODeck terms (API and images)

Source for all: https://ygoprodeck.com/api-guide/ (the guide links no separate ToS; none was found).

- **Rate limit**: "20 requests per 1 second"; exceeding it blocks access "for 1 hour". The build makes one request
  and caches it — fine.
- **Caching**: "Please download and store all data pulled from this API locally". The build does this.
- **Images / hotlinking**: "Do not continually hotlink images directly from this site. Please download and re-host the
  images yourself." Failure "will result in an IP blacklist". → **The sim's hotlinks (`src/sim/main.ts:13,26`) break
  this rule at NoBinder scale.** Use NoBinder's R2 mirror instead.
- **Attribution**: none required by the guide (it has only a credits list). NoBinder credits YGOProdeck on its Terms
  page anyway.
- **Commercial use**: not mentioned either way; API described as "completely free to use". No licence for the data or
  images is granted — YGOPRODeck itself says the images/text are Konami's. **[LAWYER]** whether relying on the silence
  is enough; the image copyright is Konami's regardless.
- **Not found**: an image-download guide referenced by the page (link not extracted), any ToS page.

---

## 6. Options

| Option | AGPL obligations | Reaches NoBinder's code? | Data (BabelCDB/texts) | Konami | Effort | Overall risk |
|---|---|---|---|---|---|---|
| (a) Bundle into NoBinder frontend | Offer source of the conveyed bundle to all users | **Likely yes (frontend)** — would force publishing NoBinder's frontend under AGPL | Shipped to browsers | Same as (b) | Low now, high later if forced to open-source | **High** |
| (a′) Bundle into Capacitor apps | As (a) + app-store conflict | Likely yes | Shipped | Higher (store distribution) | Low | **High, avoid** |
| (b) Separate origin, iframe + `postMessage` (current design) | Publish this repo + core/wasm build sources; "Source" link to deployed tag | Arguably no, if the boundary is kept strict | Shipped to browsers (needs BabelCDB answer) | Medium; disclaimer in tab | Medium: public repo, separate deploy (mostly built) | **Medium-low** |
| (c) Server-side service | Sec. 13: offer service source to its users | Least likely | Stays on server (question remains, exposure lower) | Same | **High**: rewrite of the in-browser POC, per-user state servers, latency, cost | **Low (licence), high (engineering)** |

### Recommendation

**Option (b)**, as `docs/INTEGRATION.md` already plans, with these changes before launch:

1. Publish this repo publicly (it has no remote today) under AGPL-3.0-or-later, with the exact vendor commits and the
   ygopro-core/ocgcore-wasm build sources (`docs/BUILD-WASM.md`); tag every deploy.
2. Add a visible "Source" link (and licence notice) inside the engine UI pointing to the deployed tag.
3. Never import engine code into NoBinder; keep the `postMessage` protocol narrow and documented; NoBinder must work
   without the engine. Do not package engine files into the Capacitor binaries — load the engine origin at runtime.
4. Fix `THIRD_PARTY_NOTICES` (§1 discrepancies): card text is shipped, real commit pins, add LFLists and YGOPRODeck.
5. Replace YGOPRODeck image hotlinks with NoBinder's R2 mirror.
6. Resolve BabelCDB before launch: written permission from Project Ignis, or rebuild names/texts from NoBinder's own
   data and minimise the BabelCDB extract. Same for LFLists (lower stakes).
7. Show the Konami non-affiliation notice in the Combos tab; avoid "Yu-Gi-Oh!" in feature naming; prefer not to sell
   the simulator as a standalone paid product (gate it as part of a plan if needed — legal for AGPL, and a
   business call for Konami risk).

### Best solution by resources and complexity

Goal: ship legally with the least work and the least lasting cost. Each licence problem, cheapest fix first:

| Problem | Cheapest sound fix | Effort | Cost if skipped |
|---|---|---|---|
| AGPL reaching NoBinder's code | Option (b): it is already how the engine is built (separate repo, `bridge.ts` origin allowlist, `postMessage` JSON). No rewrite. | Done in code; keep the rule "never import engine code into NoBinder" | Forced to publish NoBinder's frontend (option a) |
| AGPL source offer (sec. 6 / 13) | Make this repo public on GitHub, tag each deploy, add a "Source" link + licence line in the engine UI pointing at the tag. ygopro-core is already public upstream; `docs/BUILD-WASM.md` names the commit. | ~1 hour: `gh repo create --public`, one link in `sim.html`, a tag step in the deploy | Licence breach the day it ships |
| BabelCDB + LFLists have no licence | **Ask Project Ignis for written permission** (Discord, which their README names as the contact) to redistribute the extract in a free-to-use web tool, naming the fields and the attribution shown. | One message; wait for an answer | See below |
| …if Project Ignis refuses or never answers | Card text (`texts.json[id][0]`) can come from NoBinder's YGOPRODeck data instead. But the core needs `setcodes` and exact `type`/`race`/`attribute` bitmasks (`src/engine/core.ts:23-26`) and the effect strings `str1..N` (`src/sim/main.ts:63`), which only BabelCDB provides in engine form. Rebuilding them is large and error-prone. | Days to weeks; correctness risk | Feature cannot ship without accepting the risk |
| Image hotlinks | Done: R2 mirror. | — | IP blacklist by YGOPRODeck |
| Konami | Keep the Combos tab free to use inside existing plans (no separate "pay to simulate" product), non-affiliation notice in the tab, no "Yu-Gi-Oh!" in the feature name, web only (no store-packaged engine). | Copy changes only | Higher takedown risk |

Not worth it: option (c) server-side. It removes the least of the risk (NoBinder's code is already safe under b,
and the data still gets copied) at the highest cost (rewrite, per-user state servers, latency).

**So, in order:** (1) publish the repo and add the Source link; (2) message Project Ignis about BabelCDB/LFLists;
(3) ship option (b) web-only with the Konami notice; (4) one paid hour with an open-source/IP lawyer on questions 1,
3 and 5 below before public launch — the rest are covered by the plan above.

### Questions for a lawyer (in priority order)

1. Does an AGPL engine on a separate origin, embedded by iframe and driven by JSON `postMessage`, keep NoBinder's
   proprietary frontend outside the "work based on the Program"? (§2b)
2. Is serving `.wasm`/JS to browsers "conveying" under AGPL sec. 0/6, and what exactly must the source offer contain? (§2)
3. Can BabelCDB (no licence) and LFLists be redistributed, and does EU database right apply? (§3)
4. AGPL code inside App Store / Play Store builds. (§2a′)
5. Konami exposure of a free-to-use vs plan-gated combo simulator on a commercial site. (§4)
6. Status of outputs generated by AGPL code (`relations.json`). (§3)

### Not verified in this research

- Dueling Network shutdown details; any Konami fan-content policy; Konami's Terms of Use text; GitHub DMCA history for
  ygopro/ocgcore; FSF position on app stores; the second half of the GPL FAQ (entries #UnchangedJustBinary,
  #GPLInProprietarySystem, #UnreleasedModsAGPL, #AGPLv3InteractingRemotely were seen only in summary, so are not cited
  as findings above); YGOPRODeck's separate image guide; whether Duelingbook/Meta sites carry disclaimers on pages not
  fetched; EU database-right applicability.
