// Combo simulator, one screen: your field and hand, a card search that adds to your hand, the steps down the left.
// Card actions open from a right-click (or click) menu. The engine runs in sim.worker.ts.
// The combo's log is the source of truth (localStorage): undo, going back a step and saved combos all replay it.
import type { Answer, LogEntry, Prompt, SimSetup } from "../engine/session.ts";
import { capture, forward, play, rewind } from "./anim.ts";
import { openVideoDialog, type Shot } from "./record.ts";
import { optionalChain, wantOf } from "../engine/remap.ts";
import { deckOnlyProblem } from "../engine/deckonly.ts";
import { ATTRS, FRAMES, RACES as RACE_BITS, SUBS, TRAITS, archIndex, chips, empty, isActive, matches, toggle, without, type Filter } from "./filter.ts";
import { cardImage, cardThumb, installThumbFallback } from "../images.ts";
import { stepWindows, windowSummary, shortName } from "./interrupts.ts";
import { actOf, connect, hostOptions, outsideCards, parseOrigins, zonesOf, type Bridge, type ComboStep } from "./embed.ts";
installThumbFallback();
/** embed.html: NoBinder's deck in a cross-origin iframe (src/sim/embed.ts). The deck and format are locked, saves go to the parent. */
const EMBED = document.body.hasAttribute("data-embed");

type Row = [number, number, number[], number, number, number, number, number, number, string, number];
interface Combo { id: string; name: string; setup: SimSetup; log: LogEntry[]; updated: number }

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const thumb = cardThumb;

// ---------- card data ----------
let rows = new Map<number, Row>();
let texts: Record<string, string[]> = {};
let allBanlists: typeof banlists = [], defaultBanlist = "";
let banlists: { format: string; name: string; cards: Record<string, number> }[] = [];
const T = { MONSTER: 0x1, SPELL: 0x2, TRAP: 0x4, FUSION: 0x40, SYNCHRO: 0x2000, TOKEN: 0x4000, XYZ: 0x800000, LINK: 0x4000000, FIELD: 0x80000 };
const EXTRA_T = T.FUSION | T.SYNCHRO | T.XYZ | T.LINK;
const nm = (c: number) => rows.get(c)?.[9] ?? `#${c}`;
const typ = (c: number) => rows.get(c)?.[3] ?? 0;
/** Effects negated now: the engine's STATUS_DISABLED on a face-up card that has effects (a Normal monster has none to lose). */
const negated = (c: any) => !!(c && c.status & 0x1 && !(c.position & 0xA) && !(typ(c.code) & T.MONSTER && !(typ(c.code) & 0x20)));
const edKind = (c: number) => (typ(c) & T.LINK ? "Link" : typ(c) & T.XYZ ? "Xyz" : typ(c) & T.SYNCHRO ? "Synchro" : "Fusion");
const kindOf = (c: number) => (typ(c) & T.MONSTER ? (typ(c) & EXTRA_T ? "Extra Deck monster" : "Monster") : typ(c) & T.SPELL ? "Spell" : "Trap");
const img = (c: number, w = 59, h = 86) => `<img src="${thumb(c)}" alt="" loading="lazy" width="${w}" height="${h}">`;
const big = cardImage;
const RACES = ["Warrior", "Spellcaster", "Fairy", "Fiend", "Zombie", "Machine", "Aqua", "Pyro", "Rock", "Winged Beast", "Plant", "Insect", "Thunder", "Dragon", "Beast", "Beast-Warrior", "Dinosaur", "Fish", "Sea Serpent", "Reptile", "Psychic", "Divine-Beast", "Creator God", "Wyrm", "Cyberse", "Illusion"];
const ATTR = ["EARTH", "WATER", "FIRE", "WIND", "LIGHT", "DARK", "DIVINE"];
const lowBit = (n: number) => Math.log2(n & -n);
const MTAGS: [number, string][] = [[T.FUSION, "Fusion"], [0x80, "Ritual"], [T.SYNCHRO, "Synchro"], [T.XYZ, "Xyz"], [0x1000000, "Pendulum"], [T.LINK, "Link"], [0x200000, "Flip"], [0x1000, "Tuner"], [0x200, "Spirit"], [0x400, "Union"], [0x800, "Gemini"], [0x400000, "Toon"], [0x20, "Effect"], [0x10, "Normal"]];
/** The card's type line ("Spellcaster / Effect", "Quick-Play Spell") and stats ("Level 8 · DARK · ATK 2800 / DEF 2600"). */
function cardLines(c: number): [string, string] {
  const r = rows.get(c);
  if (!r) return ["", ""];
  const t = r[3];
  if (!(t & T.MONSTER)) return [`${t & 0x10000 ? "Quick-Play " : t & 0x20000 ? "Continuous " : t & 0x40000 ? "Equip " : t & T.FIELD ? "Field " : t & 0x100000 ? "Counter " : t & 0x80 ? "Ritual " : ""}${t & T.SPELL ? "Spell" : "Trap"}`, ""];
  const lv = r[6] & 0xff, n = (v: number) => (v < 0 ? "?" : String(v));
  return [[RACES[lowBit(r[7])] ?? "", ...MTAGS.filter(([b]) => t & b).map(([, s]) => s)].filter(Boolean).join(" / "),
    [t & T.LINK ? `Link-${lv}` : t & T.XYZ ? `Rank ${lv}` : `Level ${lv}`, ATTR[lowBit(r[8])] ?? "", `ATK ${n(r[4])}${t & T.LINK ? "" : ` / DEF ${n(r[5])}`}`, t & 0x1000000 ? `Scale ${(r[6] >>> 24) & 0xff}` : ""].filter(Boolean).join(" · ")];
}

const SYS: Record<number, string> = {
  500: "Choose the monster(s) to Tribute", 501: "Choose the card(s) to discard", 502: "Choose the card(s) to destroy", 503: "Choose the card(s) to banish",
  504: "Choose the card(s) to send to the GY", 505: "Choose the card(s) to return to the hand", 506: "Choose the card(s) to add to your hand", 507: "Choose the card(s) to return to the Deck",
  508: "Choose the monster to Normal Summon", 509: "Choose the monster(s) to Special Summon", 510: "Choose the card(s) to Set", 511: "Choose the Fusion Material(s)",
  512: "Choose the Synchro Material(s)", 513: "Choose the Xyz Material(s)", 515: "Choose a face-up card", 516: "Choose a face-down card", 518: "Choose the card to equip",
  519: "Choose the material(s) to detach", 520: "Choose the card(s) to change position", 526: "Choose the card(s) to confirm", 527: "Choose the card(s) to place on the field",
  528: "Choose a zone", 529: "Choose your card(s)", 530: "Choose your opponent's card(s)", 531: "Choose the monster(s) to Tribute", 533: "Choose the Link Material(s)",
  549: "Choose the target", 550: "Choose the effect to activate", 551: "Choose the target(s)", 553: "Choose the card(s) for the cost", 555: "Choose the effect", 560: "Choose a card",
  569: "Choose the location", 570: "Choose the card(s) to negate", 571: "Choose a monster", 574: "Choose the monster(s) to destroy", 575: "Choose the card(s) to return to the Extra Deck",
  578: "Choose the card(s) to attach as material", 579: "Choose the card(s) to return to the GY",
  30: "Use this effect?", 31: "Activate it?", 93: "Continue?", 94: "Activate it now?", 200: "Activate its effect here?", 203: "Start a chain?", 210: "Keep choosing?",
  218: "Pay LP instead?", 221: "Activate its trigger effect?", 222: "Activate its effect?",
  1150: "Activate", 1151: "Normal Summon", 1152: "Special Summon", 1153: "Set", 1154: "Change position", 1160: "Activate as Pendulum Scale",
};
/** Effect description id (EDOPro: code << 20 | n) → the card's own string. Small ids are system strings. */
function desc(d: number | null | undefined): string {
  if (!d) return "";
  if (d < 2 ** 20) return SYS[d] ?? "";
  const code = Math.floor(d / 2 ** 20), n = d % 2 ** 20;
  return texts[code]?.[n + 1] ?? (rows.has(code) ? `${nm(code)}: effect ${n + 1}` : "");
}
const hintTitle = (h: number | null) => (h == null ? "" : h >= 2 ** 20 ? desc(h) : SYS[h] ?? "");
const LOC: Record<number, string> = { 1: "Deck", 2: "hand", 4: "Monster Zone", 8: "Spell & Trap Zone", 16: "GY", 32: "banished", 64: "Extra Deck", 128: "material" };
const zoneName = (c: { controller: number; location: number; sequence: number }) => {
  const their = c.controller === 1 ? "their " : "";
  if (c.location === 4) return their + (c.sequence >= 5 ? "Extra Monster Zone" : `Monster Zone ${c.sequence + 1}`);
  if (c.location === 8) return their + (c.sequence === 5 ? "Field Zone" : `Spell & Trap Zone ${c.sequence + 1}`);
  return their + (LOC[c.location] ?? `zone ${c.location}`);
};
const PHASE: Record<number, string> = { 1: "Draw Phase", 2: "Standby Phase", 4: "Main Phase 1", 8: "Battle Phase", 0x100: "Main Phase 2", 0x200: "End Phase" };

// ---------- state ----------
const STORE = "nbsim.v2";
const newSetup = (): SimSetup => ({
  seed: 1 + Math.floor(Math.random() * 99999), hand: [], field: [], grave: [], banished: [], opponent: { field: [], activate: [] },
  main: { mode: "universal", copies: 3, region: "TCG", refill: true }, extra: { mode: "list", cards: [], fusions: true }, banlist: null, top: [],
});
const EXAMPLE_HAND = [9674034, 80845034, 60764609, 24224830, 89023486];
const EXAMPLE_EXTRA = [58071334, 2463794, 49867899, 46640168, 82135803, 2772337, 65741786, 29301450, 86066372];
let banlistName = "2026.10 TCG";
let work: Combo = { id: "work", name: "", setup: newSetup(), log: [], updated: Date.now() };
let combos: Combo[] = [];
let st: any = null; // worker state for the step being shown
let fullSteps: any[] = []; // steps of the whole log (kept while looking at an earlier step)
let viewAt: number | null = null; // looking at step N (log.slice(0, N)); null = latest
let picks: number[] = [];

let lastError = "";
let targets = new Map<string, any>();

function save() { if (EMBED) { embedDirty(); return; } localStorage.setItem(STORE, JSON.stringify({ work, combos, banlistName })); }
// view settings, apart from the combos: the search panel open or not, positions picked for you
const UI = "nbsim.ui";
let ui = { side: true, autoPos: false };
try { ui = { ...ui, ...JSON.parse(localStorage.getItem(UI) ?? "{}") }; } catch { /* defaults */ }
const saveUi = () => localStorage.setItem(UI, JSON.stringify(ui));
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? "null");
    if (s) { work = s.work ?? work; combos = s.combos ?? []; banlistName = s.banlistName ?? banlistName; }
  } catch { /* fresh start */ }
}
const limitOf = (c: number) => { const bl = banlists.find((b) => b.name === banlistName); if (!bl) return 3; const a = rows.get(c)?.[1] || c; return bl.cards[String(c)] ?? bl.cards[String(a)] ?? 3; };

// ---------- worker ----------
let worker: Worker;
let seq = 0;
const waiting = new Map<number, (m: any) => void>();
function spawn() {
  // embedded, the host says which cards before any script is fetched
  worker = new Worker(new URL("./sim.worker.ts", import.meta.url), { type: "module", name: EMBED ? "sim" : "all" });
  worker.onmessage = (e) => { const f = waiting.get(e.data.id); waiting.delete(e.data.id); f?.(e.data); };
}
spawn();
/** One request; past `ms` the worker is killed (OCGCore can't be interrupted) and a fresh one replaces it. */
function call(msg: any, ms = 180_000): Promise<any> {
  const id = ++seq;
  return new Promise((res) => {
    const t = setTimeout(() => { waiting.delete(id); worker.terminate(); spawn(); res({ id, error: "TIMEOUT" }); }, ms);
    waiting.set(id, (m) => { clearTimeout(t); res(m); });
    worker.postMessage({ ...msg, id });
  });
}
function busy(text: string | null) {
  document.body.classList.toggle("busy", !!text);
  const s = $("status"); s.classList.toggle("work", !!text);
  s.textContent = s.title = text ?? (st ? `last step ${(st.timing.lastStepMs / 1000).toFixed(1)} s · Deck ${st.deckSize.main.toLocaleString()}` : "");
}
// new combos (main.region set) only get cards released in the format's region; older ones keep their Deck so their steps replay
const regionOf = () => (EMBED && !embed.free ? embed.region : /\bOCG\b/.test(banlistName) ? "OCG" : /Worlds/.test(banlistName) ? undefined : "TCG") as "TCG" | "OCG" | undefined;
/** The format's region when the every-card Deck (and the every-monster Extra Deck) is filtered by it, and the card data (ot) leaves this card out. */
const offRegion = (r: Row) => { const reg = work.setup.main.mode === "universal" && work.setup.main.region ? regionOf() : undefined; return reg && (!(r[3] & EXTRA_T) || work.setup.extra.mode === "all") && !(r[10] & (reg === "TCG" ? 2 : 1)) ? reg : null; };
const effective = (s: SimSetup): SimSetup => ({ ...s, main: s.main.mode === "universal" && s.main.region ? { ...s.main, region: regionOf() } : s.main, banlist: banlists.find((b) => b.name === banlistName)?.cards ?? null });
const shownLog = () => (viewAt == null ? work.log : work.log.slice(0, viewAt));

/** Rebuild the duel from the setup and the log (or the part of it being looked at). Going back, the cards of the dropped steps fly back. */
let goingForward = false; // set by the callers that move to a later step
async function rebuild(note = "Rebuilding the duel…") {
  const shown = st?.steps.length ?? 0, prev = st;
  busy(note);
  const r = await call({ op: "replay", setup: effective(work.setup), log: shownLog() });
  if (r.error) { lastError = r.error === "TIMEOUT" ? "The engine did not answer in time and was restarted." : `Engine error: ${r.error}`; busy(null); render(); return; }
  st = r.state; lastError = ""; picks = [];
  if (st.diverged) {
    lastError = `Your steps stop at step ${st.diverged.at + 1}: with this change the engine asks something else there.`;
    work.log = st.log; viewAt = null;
  }
  if (viewAt == null) { work.log = st.log; fullSteps = st.steps; }
  // the same line, shorter: the steps it drops are undone on screen (rects read before the new board is drawn)
  const back = prev && !st.diverged && st.steps.length < shown && st.steps.every((x: any, i: number) => JSON.stringify(prev.steps[i]?.answer) === JSON.stringify(x.answer))
    ? rewind(prev.steps.slice(st.steps.length).flatMap((x: any) => x.events)) : [];
  // moving to a later step of the same line (only when asked: not for another combo or setup): the cards fly to where it puts them
  const fwd = goingForward && prev && !st.diverged && !back.length ? forward(prev.steps, st.steps) : [];
  goingForward = false;
  const moves = back.length ? back : fwd;
  const rects = capture(moves);
  work.updated = Date.now(); save(); busy(null); render();
  play(moves, rects, (c) => img(c));
}

async function answer(a: Answer) {
  const p: Prompt | null = st?.prompt;
  // cancelling a summon/activation before it starts leaves nothing to keep: drop the whole action
  if (viewAt == null && p?.kind === "SELECT_UNSELECT_CARD" && a.t === "index" && a.index == null && !p.msg.can_finish) { await undo(); return; }
  const from = viewAt == null ? st.steps.length : -1; // the steps this answer adds start here
  if (viewAt != null) { work.log = work.log.slice(0, viewAt); viewAt = null; } // acting from an earlier step drops the later ones
  busy("The engine is working…");
  const r = await call({ op: "answer", answer: a });
  picks = []; closePile();
  if (r.error) {
    lastError = r.error === "TIMEOUT" ? "That step did not finish in time and was rolled back." : `Engine error: ${r.error}`;
    const why = lastError;
    busy(null); await rebuild(); lastError ||= why; renderAsk(); return;
  }
  // what this answer did, animated: rects are read from the board still on screen, then the new one is drawn
  const events = from >= 0 ? r.state.steps.slice(from).flatMap((x: any) => x.events) : [];
  const rects = capture(events);
  st = r.state; fullSteps = st.steps;
  lastError = r.ok ? "" : "The engine refused that answer. Choose again.";
  work.log = st.log; work.updated = Date.now(); save(); busy(null); render();
  play(events, rects, (c) => img(c));
  if (r.ok) await autoPosition();
}

/**
 * With "Summon position: Auto", a position question is answered for you: face-up Attack, else face-up Defense (else what
 * is allowed). Not for a Normal Summon (cards that may be Normal Summoned in Defense). The answer is logged like any other,
 * so replays don't depend on the setting.
 */
async function autoPosition() {
  const p: Prompt | null = st?.prompt;
  if (!ui.autoPos || viewAt != null || p?.kind !== "SELECT_POSITION") return;
  const gs = groups(st.steps), from = gs[gs.length - 1].start, a: any = st.steps[from]?.answer;
  if (a?.t === "idle" && a.action === "summon" && !st.steps.slice(from).some((x: any) => x.events.some((e: any) => e.name === "SUMMONING"))) return;
  const v = [1, 4, 8, 2].find((b) => p.msg.positions & b);
  if (!v) return;
  toast(`${nm(p.msg.code)}: ${{ 1: "face-up Attack", 4: "face-up Defense", 8: "face-down Defense", 2: "face-down Attack" }[v]} (auto)`);
  await answer({ t: "position", position: v });
}
function renderAutoPos() {
  $("autoPos").setAttribute("aria-pressed", String(ui.autoPos));
  $("autoPosVal").textContent = ui.autoPos ? "Auto" : "Ask";
}

/** The search panel folds to a tab on the right edge (like the deck builder's); the field takes its room. Remembered. */
function setSide(open: boolean, focus = true) {
  ui.side = open; saveUi();
  document.querySelector(".app")!.classList.toggle("noside", !open);
  $("sideOpen").hidden = open;
  $("sideOpen").setAttribute("aria-expanded", String(open)); $("sideClose").setAttribute("aria-expanded", String(open));
  if (focus) (open ? $("q") : $("sideOpen")).focus();
}

/**
 * Deck-only: a card joins (or leaves) the opening hand, so its copy comes out of the Deck. Every answer is played again,
 * matched by the card it chose; nothing changes unless all of them still fit.
 */
async function changeHand(hand: number[], c: number, done: string) {
  const at = viewAt, prev = { setup: work.setup, log: work.log, steps: fullSteps }, setup = { ...work.setup, hand };
  const rest = work.log.map((l, j) => ({ answer: l.answer, want: wantOf(fullSteps[j + 1].prompt, l.answer) }));
  busy(rest.length ? "Replaying your steps…" : "Dealing your hand…");
  const r = await call({ op: "remap", setup: effective(setup), log: [], rest });
  if (r.error || r.kept < rest.length) {
    busy(null); await rebuild();
    const w: any = rest[r.kept ?? 0]?.want, k = w?.idle ?? w?.one ?? w?.many?.[0], n = groups(prev.steps).findIndex((g) => g.start <= r.kept + 1 && r.kept + 1 <= g.end);
    lastError = r.error ? `${nm(c)}: ${r.error === "TIMEOUT" ? "the engine did not answer in time" : r.error}. Nothing changed.`
      : `Nothing changed: ${k?.code === c ? `step ${n} uses that copy of ${nm(c)}` : `step ${n}${k ? ` (${nm(k.code)})` : ""} would no longer work`}. Remove step ${n} first.`;
    renderAsk(); return;
  }
  work.setup = setup; st = r.state; work.log = st.log; fullSteps = st.steps; picks = []; lastError = ""; viewAt = null; work.updated = Date.now(); save(); busy(null);
  if (at != null && at < work.log.length) { viewAt = at; await rebuild("Back to the step you were on…"); } else render();
  toast(done);
}

/** Put a card in your hand without making a step: it rides on the last answer (or the starting hand) and is replayed. */
async function addToHand(c: number) {
  if (work.setup.deckOnly) return changeHand([...work.setup.hand, c], c, `${nm(c)} added to your opening hand`);
  if (viewAt != null) { work.log = work.log.slice(0, viewAt); viewAt = null; }
  const last = work.log.at(-1);
  if (last) last.adds = [...(last.adds ?? []), c]; else work.setup.hand.push(c);
  await rebuild(`Adding ${nm(c)}…`);
  toast(`${nm(c)} added to your hand`);
}
/** Take back a card added from the search (the latest copy). */
async function removeAdded(c: number) {
  if (work.setup.deckOnly) { const i = work.setup.hand.lastIndexOf(c); return i < 0 ? undefined : changeHand(work.setup.hand.filter((_, j) => j !== i), c, `${nm(c)} back in your Deck`); }
  for (let i = work.log.length - 1; i >= 0; i--) {
    const k = work.log[i].adds?.lastIndexOf(c) ?? -1;
    if (k >= 0) { work.log[i].adds!.splice(k, 1); work.log = work.log.slice(0, viewAt ?? work.log.length); viewAt = null; await rebuild(); return; }
  }
  const k = work.setup.hand.lastIndexOf(c);
  if (k >= 0) { work.setup.hand.splice(k, 1); await rebuild(); }
}
/** Put an Extra Deck monster from the board check into the duel's Extra Deck (not a step), then start its summon. */
async function pullExtra(c: number, summon = true) {
  closeMenu();
  if (viewAt != null) { work.log = work.log.slice(0, viewAt); viewAt = null; }
  const last = work.log.at(-1), wasIdle = st?.prompt?.kind === "SELECT_IDLECMD";
  if (last) last.extra = [...(last.extra ?? []), c]; else if (work.setup.extra.mode === "list") work.setup.extra.cards.push(c);
  await rebuild(`Bringing ${nm(c)} into your Extra Deck…`);
  if (!summon) { toast(`${nm(c)} added to your Extra Deck`); return; }
  // a chain window the new card opened (you were at the Main Phase before): pass it and go on to the summon you chose
  for (let n = 0; n < 8 && wasIdle && optionalChain(st?.prompt); n++) await answer({ t: "index", index: null });
  const i = st?.prompt?.kind === "SELECT_IDLECMD" ? st.prompt.msg.special_summons.findIndex((x: any) => x.code === c && x.location === 64) : -1;
  if (i >= 0) await answer({ t: "idle", action: "spsummon", index: i });
  else toast(`The engine doesn't allow ${nm(c)} here (the board check is approximate). It stays in your Extra Deck.`);
}
const addedCodes = () => [...work.setup.hand, ...work.log.flatMap((l) => l.adds ?? [])];

async function undo() {
  const base = viewAt ?? work.log.length;
  const g = groups(fullSteps).filter((x) => x.start <= base).at(-1);
  if (!g || g.start === 0) return;
  const log = work.log.slice(0, g.start - 1); // step i is log entry i - 1
  const dropped = work.log.slice(g.start - 1, base).flatMap((l) => l.adds ?? []);
  // cards you added stay in your hand: they move to the answer before
  if (dropped.length) { const prev = log.at(-1); if (prev) prev.adds = [...(prev.adds ?? []), ...dropped]; else work.setup.hand.push(...dropped); }
  const pulled = work.log.slice(g.start - 1, base).flatMap((l) => l.extra ?? []);
  if (pulled.length) { const prev = log.at(-1); if (prev) prev.extra = [...(prev.extra ?? []), ...pulled]; else if (work.setup.extra.mode === "list") work.setup.extra.cards.push(...pulled); }
  work.log = log; viewAt = null;
  await rebuild("Undoing…");
}

/**
 * Take one step out of the middle of the combo. The answers after it are matched again by the card they chose (src/engine/
 * remap.ts): they are kept up to the first one whose card the engine no longer offers. Undo from the message puts it back.
 */
async function removeStep(n: number) {
  const gs = groups(fullSteps), g = gs[n];
  if (!g || !n) return;
  const prev = { log: structuredClone(work.log), setup: structuredClone(work.setup) };
  const full = work.log, keep = full.slice(0, g.start - 1).map((l) => ({ ...l })), later = full.slice(g.end);
  // cards you added stay: they move to the answer before, as with undo
  const moveOn = (ls: LogEntry[]) => {
    const adds = ls.flatMap((l) => l.adds ?? []), extra = ls.flatMap((l) => l.extra ?? []), last = keep.at(-1);
    if (last) { if (adds.length) last.adds = [...(last.adds ?? []), ...adds]; if (extra.length) last.extra = [...(last.extra ?? []), ...extra]; }
    else { work.setup.hand.push(...adds); if (work.setup.extra.mode === "list") work.setup.extra.cards.push(...extra); }
  };
  moveOn(full.slice(g.start - 1, g.end));
  const rest = later.map((l, j) => ({ answer: l.answer, adds: l.adds, extra: l.extra, want: wantOf(fullSteps[g.end + 1 + j].prompt, l.answer) }));
  viewAt = null; busy(`Removing step ${n}…`);
  const r = await call({ op: "remap", setup: effective(work.setup), log: keep, rest });
  if (r.error) { work.log = prev.log; work.setup = prev.setup; busy(null); await rebuild(); lastError = `Couldn't remove step ${n}: ${r.error}`; renderAsk(); return; }
  let note = `Step ${n} removed.`;
  if (r.kept < rest.length) {
    const w: any = rest[r.kept].want, k = w.idle ?? w.one ?? w.many?.[0];
    const lost = gs.filter((x) => x.start - 1 >= g.end + r.kept).length;
    note += ` The last ${lost} step(s) were dropped${k ? `: ${nm(k.code)} is no longer offered there` : ": the engine asks something else there"}.`;
    keep.length = 0; keep.push(...r.state.log);
    moveOn(later.slice(r.kept));
    work.log = keep; busy(null); await rebuild();
  } else { st = r.state; work.log = st.log; fullSteps = st.steps; picks = []; lastError = ""; work.updated = Date.now(); save(); busy(null); render(); }
  toast(note, "Undo", async () => { work.log = prev.log; work.setup = prev.setup; viewAt = null; await rebuild("Putting the step back…"); });
}

/**
 * Combos made before the refill Deck hold every card ×3 (~35,000 cards): every answer costs 3× more. Rebuild the steps on
 * the refill Deck, each answer matched by the card it chose (Deck searches find the same card). Nothing changes unless all fit.
 */
async function toRefill() {
  if (work.setup.main.mode !== "universal" || work.setup.main.refill || viewAt != null) return;
  const prev = structuredClone(work.setup), log = work.log;
  const rest = log.map((l, j) => ({ answer: l.answer, adds: l.adds, extra: l.extra, want: wantOf(fullSteps[j + 1].prompt, l.answer) }));
  const next = { ...prev, main: { ...prev.main, refill: true } };
  closePop(); busy(`Moving your ${log.length} answers to the faster Deck…`);
  const r = await call({ op: "remap", setup: effective(next), log: [], rest });
  if (r.error || r.kept < rest.length) {
    busy(null); await rebuild();
    const w: any = rest[r.kept ?? 0]?.want, k = w?.idle ?? w?.one ?? w?.many?.[0];
    lastError = `The faster Deck was not applied: ${r.error ?? `answer ${r.kept + 1}${k ? ` (${nm(k.code)})` : ""} doesn't fit there`}. Your combo is unchanged.`;
    renderAsk(); return;
  }
  work.setup = next; st = r.state; work.log = st.log; fullSteps = st.steps; lastError = ""; work.updated = Date.now(); save(); busy(null); render();
  toast(`Faster Deck: all ${log.length} answers kept`, "Undo", async () => { work.setup = prev; work.log = log; await rebuild("Putting the old Deck back…"); });
}

/** Setup changes (format, deck, seed, opponent cards) keep your steps and replay them. */
async function changeSetup(fn: (s: SimSetup) => void, note = "Replaying your steps…") { fn(work.setup); closePop(); await rebuild(note); }

// ---------- rendering ----------
const key = (c: { controller: number; location: number; sequence: number }) => `${c.controller}.${c.location}.${c.sequence}`;
interface Offer { label: string; detail: string; answer: Answer; card: any }
function offers(): Offer[] {
  const p: Prompt | null = st?.prompt;
  if (!p || p.kind !== "SELECT_IDLECMD" || p.opponent) return [];
  const m = p.msg, out: Offer[] = [];
  const add = (cards: any[], action: any, label: (c: any) => string, detail: (c: any) => string = () => "") =>
    cards.forEach((c: any, index: number) => out.push({ label: label(c), detail: detail(c), answer: { t: "idle", action, index }, card: c }));
  add(m.activates, "activate", () => "Activate", (c) => desc(c.description));
  add(m.summons, "summon", () => "Normal Summon");
  add(m.special_summons, "spsummon", (c) => (c.location === 64 ? "Summon from the Extra Deck" : "Special Summon"));
  add(m.monster_sets, "mset", () => "Set");
  add(m.spell_sets, "sset", () => "Set");
  add(m.pos_changes, "repos", () => "Change position");
  return out;
}
const offersAt = (k: string) => offers().filter((o) => key(o.card) === k);
const offersIn = (loc: number) => offers().filter((o) => o.card.controller === 0 && o.card.location === loc);

function cardBtn(c: any, k: string, extraCls = "") {
  const act = offersAt(k).length ? " act" : "";
  const loc = +k.split(".")[1]; // board query has no location field: the key carries it
  const face = (loc === 4 || loc === 8) && c.position & 0xA; // face-down on the field (hand cards report face-down too)
  const def = c.position & 0xC && loc === 4;
  const neg = (loc === 4 || loc === 8) && negated(c);
  const stat = loc === 4 && !face && c.attack != null ? `<span class="stat">${c.attack}${typeof c.link === "number" && c.link ? ` · L${c.link}` : typeof c.defense === "number" ? `/${c.defense}` : ""}</span>` : "";
  return `<button type="button" class="cardbtn${act}${face ? " fd" : ""}${def ? " def" : ""}${neg ? " neg" : ""} ${extraCls}" data-card="${k}" data-code="${c.code}" aria-haspopup="menu" aria-label="${esc(nm(c.code))}${face ? " (face-down)" : ""}${neg ? ", effects negated" : ""}${act ? ", has actions" : ""}">${img(c.code)}${neg ? NEG_BADGE : ""}${c.overlayCards?.length ? `<b class="ov">${c.overlayCards.length}</b>` : ""}${stat}</button>`;
}

const NEG_BADGE = `<b class="negb" title="Effects negated"><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="6" cy="6" r="4.6"/><path d="m2.8 9.2 6.4-6.4"/></svg></b>`;
function renderMat() {
  const P = st.board.players[0];
  const zone = (loc: 4 | 8, sq: number, label: string, cls = "") => {
    const c = (loc === 4 ? P.monsters : P.spells)[sq], k = `0.${loc}.${sq}`;
    if (targets.has(k) && !c) return `<button type="button" class="z target ${cls}" data-z="${k}" data-target="${k}" aria-label="Choose ${label}">${label}</button>`;
    if (c) return `<div class="z ${cls}" data-z="${k}">${cardBtn(c, k, targets.has(k) ? "target" : "")}</div>`;
    return `<div class="z ${cls}" data-z="${k}">${label}</div>`;
  };
  const pile = (loc: number, label: string, cards: any[] | null, n: number) => {
    const act = offersIn(loc).length ? " act" : "";
    const top = cards?.at(-1);
    const face = top ? img(top.code) : n && !cards ? `<span class="back"></span>` : `<span>${label}</span>`;
    return `<div class="z pile"><button type="button" class="cardbtn${act}${n ? "" : " empty"}" data-pile="${loc}"${top ? ` data-code="${top.code}"` : ""} aria-haspopup="menu" aria-label="${label}, ${n} card(s)${act ? ", has actions" : ""}">${face}</button>${n ? `<span class="n">${n.toLocaleString()}</span>` : ""}</div>`;
  };
  const gap = `<div class="z gap"></div>`;
  $("mat").innerHTML = [
    gap, gap, zone(4, 5, "EMZ", "emz"), gap, zone(4, 6, "EMZ", "emz"), gap, pile(32, "Banished", P.banished, P.banished.length),
    zone(8, 5, "Field"), ...[0, 1, 2, 3, 4].map((q) => zone(4, q, `M${q + 1}`)), pile(16, "GY", P.grave, P.grave.length),
    pile(64, "Extra", null, P.extra), ...[0, 1, 2, 3, 4].map((q) => zone(8, q, `S${q + 1}`)), pile(1, "Deck", null, P.deck),
  ].join("");
}

/** Lingering effects on you this turn, as the scripts announce them (EDOPro's player hints): a strip under the opponent bar. */
function renderLocks() {
  // the same restriction from two cards (Witness of the Ancient, Synchro Rumble) shows once, with both names
  const by = new Map<string, number[]>();
  for (const [p, d] of (st.hints ?? []) as [number, number][]) {
    if (p !== 0) continue;
    const t = desc(d).replace(/^Affected by "[^"]*":\s*/, "") || "Restriction", code = Math.floor(d / 2 ** 20);
    by.set(t, [...new Set([...(by.get(t) ?? []), code])]);
  }
  $("table").classList.toggle("locked", by.size > 0);
  $("locks").innerHTML = by.size ? `<span class="lbl">On you this turn</span><ul>${[...by].map(([t, codes]) =>
    `<li data-code="${codes[0]}" title="${esc(codes.map(nm).join(", "))}">${img(codes[0], 16, 23)}<span>${esc(t[0].toUpperCase() + t.slice(1))}</span><span class="sr">, from ${esc(codes.map(nm).join(", "))}</span>${codes.length > 1 ? `<small>×${codes.length}</small>` : ""}</li>`).join("")}</ul>` : "";
}

function renderHand() {
  const H = st.board.players[0].hand;
  $("handLbl").innerHTML = `<b>Hand ${H.length}</b><br><span class="hint">Right-click (or click) a card for its actions</span>`;
  $("hand").classList.toggle("many", H.length > 7);
  $("hand").innerHTML = H.length
    ? H.map((c: any) => `<li>${cardBtn(c, `0.2.${c.sequence}`)}</li>`).join("")
    : EMBED && !embed.free && work.log.length ? `<li class="empty">Your hand is empty. Add cards from the search on the right.</li>` // dealing a new hand would drop the steps
    : EMBED && !embed.free ? `<li class="empty">Your hand is empty. <button type="button" class="linkish" id="dealHand">Draw 5 from your deck</button>,<br>or add cards from the search on the right.</li>`
    : `<li class="empty">Your hand is empty. Add cards from the search on the right,<br>or <button type="button" class="linkish" id="example">load an example hand</button>.</li>`;
}

function renderOpp() {
  const o = work.setup.opponent;
  const B = st?.board?.players[1];
  const onField = (p: (typeof o.field)[number]) => B?.[p.location === "MZONE" ? "monsters" : "spells"]?.[p.sequence];
  const chip = (c: number, when: string, rm: string, neg = false) => `<span class="fg">${img(c, 22, 32)}<span>${esc(nm(c))}</span><span class="when">${when}</span>${neg ? `<span class="negt">Effects negated</span>` : ""}<button type="button" data-rmopp="${rm}" aria-label="Remove ${esc(nm(c))}">✕</button></span>`;
  $("opp").innerHTML = `<span class="lbl">Opponent</span>
    ${o.field.map((p, i) => chip(p.code, "on their field", `f${i}`, negated(onField(p)))).join("")}
    ${o.activate.map((c, i) => chip(c, "activated before your turn", `a${i}`)).join("")}
    ${o.hand?.length ? `<span class="fg hand"><span class="when">In hand</span>${o.hand.map((c, i) => `<span class="hc" title="${esc(nm(c))}">${img(c, 22, 32)}<button type="button" data-rmopp="h${i}" aria-label="Remove ${esc(nm(c))} from their hand">✕</button></span>`).join("")}</span>` : ""}
    ${work.setup.deckOnly ? "" : `<button type="button" class="addfg" id="addOpp">+ Opponent card</button>`}
    <span class="spacer"></span><span class="muted small">They never respond during your turn${o.hand?.length ? "; their hand shows where they could" : ""}</span>
    ${o.hand?.length && st ? `<p class="imap">${interruptSummary()}</p>` : ""}`;
  $("table").classList.toggle("mapped", !!(o.hand?.length && st));
}

/** The interruption map, per step: the opponent-hand cards the engine would have let them chain (index = step number, 0 = Start). */
const windowsNow = () => { const steps = fullSteps.length ? fullSteps : st.steps; return stepWindows(steps, groups(steps)); };
const stepList = (ns: number[]) => ns.map((n) => (n ? String(n) : "Start")).join(", ");
function interruptSummary() {
  const per = windowsNow(), hit = per.filter((c) => c.length).length;
  const rows = windowSummary(per, work.setup.opponent.hand ?? []).map(({ code, steps }) =>
    `<span class="${steps.length ? "y" : "n"}" title="${esc(nm(code))}">${esc(shortName(nm(code)))} ${steps.length ? `✓ ${steps.length > 1 ? "steps" : "step"} ${stepList(steps)}` : "✗ never"}</span>`);
  return `<b>They could interrupt ${hit} of ${per.length - 1} step(s)</b>${rows.join("")}`;
}
// on the narrow rail (no step text) only their count shows; the names stay in the step's tooltip
const pips = (codes: number[]) => (codes.length ? `<span class="pips">${codes.map((c) => `<span class="pip">${esc(shortName(nm(c)))}</span>`).join("")}<span class="pipn" aria-hidden="true">${codes.length}</span></span>` : "");
const pipTip = (codes: number[]) => (codes.length ? `\nYour opponent could chain: ${codes.map(nm).join(", ")}` : "");

/** Engine questions (and the pile viewer, keyed "pile:<loc>") open in a modal over the field (the rest of the page goes inert); `null` closes it. */
let dlgFor: unknown = null, dlgBack: HTMLElement | null = null;
const dlgFocusables = () => [...$("dlg").querySelectorAll<HTMLElement>("button:not(:disabled):not([tabindex='-1']),input,[tabindex='0']")];
const dlgKey = (b: HTMLElement) => b.id || [b.dataset.pick, b.dataset.answer, b.dataset.fx, b.dataset.auto, b.dataset.undo, b.dataset.i, b.dataset.tab, b.dataset.jump, b.dataset.pull].join("|");
function setDlg(p: unknown, html = "") {
  const wrap = $("dlgwrap"), dlg = $("dlg"), app = document.querySelector(".app") as HTMLElement;
  if (!p) {
    if (wrap.hidden) return;
    wrap.hidden = true; dlg.innerHTML = ""; app.inert = false; dlgFor = null;
    if (dlgBack?.isConnected) dlgBack.focus();
    dlgBack = null; return;
  }
  if (wrap.hidden) dlgBack = document.activeElement as HTMLElement | null;
  const fresh = dlgFor !== p, was = $("dlg").contains(document.activeElement) ? dlgKey(document.activeElement as HTMLElement) : null;
  dlg.innerHTML = html; wrap.hidden = false; app.inert = true; dlgFor = p;
  dlg.querySelector(".q b")?.setAttribute("id", "dlgQ");
  dlg.classList.toggle("wide", !!dlg.querySelector(".acts"));
  dlg.classList.toggle("fanmode", !!dlg.querySelector(".fan"));
  // a new question: its current fan card, else its first answer (not "Back to the latest step" / "Undo"); a redraw of the same one keeps your place
  const fs = dlgFocusables();
  ((!fresh && was != null && fs.find((b) => dlgKey(b) === was)) || dlg.querySelector<HTMLElement>(".fc[tabindex='0']") || fs.find((b) => !b.matches("#latest,[data-undo]")) || dlg).focus();
}

function renderAsk() {
  const p: Prompt | null = st.prompt, el = $("ask");
  const err = lastError ? `<p class="err">${esc(lastError)}</p>` : "";
  const chainCards = st.board.chain ?? [];
  const chain = chainCards.length ? `<div class="chain">Chain: ${chainCards.map((c: any, i: number) => `<span class="${c.controller ? "opp" : ""}">${i + 1}. ${esc(nm(c.code))}</span>`).join("")}</div>` : "";
  const viewing = viewAt != null ? `<div class="row" style="margin-bottom:8px"><p class="q"><b>You're looking at step ${groupOf(groups(fullSteps), viewAt)}.</b><small>Act here to try something else: the steps after it are dropped (save the combo first to keep them).</small></p><button type="button" class="btn" id="latest">Back to the latest step</button></div>` : "";
  // the docked strip: what's left when no dialog is open (step being looked at, errors, Extra Deck effects, zone choice)
  const dock = (html: string, cls = "") => { el.className = "ask" + cls; el.innerHTML = html; el.hidden = !html; el.classList.toggle("big", !!el.querySelector(".acts")); };
  const turnBtn = (t: string, action: string, label: string) => `<button type="button" class="btn" data-answer='{"t":"${t}","action":"${action}"}'>${label}</button>`;
  $("turn").innerHTML = p?.kind === "SELECT_IDLECMD" ? (p.msg.to_bp ? turnBtn("idle", "bp", "Battle Phase") : "") + (p.msg.to_ep ? turnBtn("idle", "ep", "End the turn") : "")
    : p?.kind === "SELECT_BATTLECMD" ? turnBtn("battle", "m2", "Main Phase 2") + turnBtn("battle", "ep", "End the turn") : "";
  if (!p) { if (pileLoc != null && !show) renderPile(); else setDlg(null); dock(viewing + `<div class="row"><p class="q"><b>${st.ended ? "Your turn is over." : "No question."}</b><small>${st.ended ? "This is your end board. Save it as a combo, or click a step below to try another line." : ""}</small></p></div>${err}`); return; }
  const who = p.opponent ? `<div class="who opp">Your opponent's choice (you answer for them)</div>` : "";
  const src = p.source ? img(p.source, 34, 50) : "";
  const auto = `<button type="button" class="linkish" data-auto="1">Let the engine choose</button>`;
  const m = p.msg;
  const bar = (q: string, sub: string, buttons: string, lead = src) => `<div class="row">${lead}<p class="q"><b>${q}</b>${sub ? `<small>${sub}</small>` : ""}</p>${buttons}</div>`;
  let html = "", fanPick: (Fan & { title: string; sub: string; buttons: string; lead?: string }) | null = null;
  const yes = (v: boolean): Answer => ({ t: "yesno", yes: v });
  switch (p.kind) {
    case "SELECT_IDLECMD": case "SELECT_BATTLECMD": break; // the turn buttons in the field's corner
    case "SELECT_CHAIN": {
      // each card you can chain (one card, several effects = several buttons by its big card); Don't respond in the footer
      const by = new Map<string, FanCard>();
      m.selects.forEach((c: any, i: number) => {
        const k = key(c);
        if (!by.has(k)) by.set(k, { code: c.code, group: locGroup(c.location), where: zoneName(c), acts: [] });
        by.get(k)!.acts!.push({ label: m.forced ? "Activate" : "Chain it", detail: desc(c.description), answer: { t: "index", index: i }, card: c });
      });
      fanPick = { cards: byLoc([...by.values()]), idle: true, lead: "", title: m.forced ? "Activate a mandatory effect" : "Respond?", sub: m.forced ? "One of these must be activated." : "You can chain one of these, or not.",
        buttons: m.forced ? "" : `<button type="button" class="btn" data-answer='{"t":"index","index":null}'>Don't respond</button>` };
      break;
    }
    case "SELECT_EFFECTYN": case "SELECT_YESNO": {
      const q = p.kind === "SELECT_EFFECTYN" ? `Use the effect of ${nm(m.code)}?` : desc(m.description) || "Yes or no?";
      const code = p.kind === "SELECT_EFFECTYN" ? m.code : p.source;
      // the card asking, big with its text, Yes / No beside it; a yes/no with no card keeps the plain bar
      if (code && rows.has(code)) fanPick = { cards: [{ code, group: "", note: "", acts: [{ label: "Yes", detail: p.kind === "SELECT_EFFECTYN" ? desc(m.description) : "", answer: yes(true), card: null }, { label: "No", detail: "", answer: yes(false), card: null }] }], idle: true, lead: "", title: q, sub: "", buttons: "" };
      else html = bar(esc(q), "", `<button type="button" class="btn gold" data-answer='{"t":"yesno","yes":true}'>Yes</button><button type="button" class="btn" data-answer='{"t":"yesno","yes":false}'>No</button>`);
      break;
    }
    case "SELECT_OPTION": {
      // options come from one card's effect strings (code << 20 | n): that card big, the options as equal buttons beside it
      const code = p.source || Math.floor((m.options.find((o: number) => o >= 2 ** 20) ?? 0) / 2 ** 20);
      const opts: Offer[] = m.options.map((o: number, i: number) => ({ label: desc(o) || `Option ${i + 1}`, detail: "", answer: { t: "index", index: i }, card: null }));
      if (code && rows.has(code)) fanPick = { cards: [{ code, group: "", note: "", acts: opts, even: true }], idle: true, lead: "", title: "Choose an option", sub: "", buttons: "" };
      else html = bar("Choose an option", "", "") + `<ul class="acts">${opts.map((o) => `<li><button type="button" class="opt" style="grid-template-columns:1fr" data-answer='${esc(JSON.stringify(o.answer))}'><b>${esc(o.label)}</b></button></li>`).join("")}</ul>`;
      break;
    }
    case "SELECT_CARD": case "SELECT_TRIBUTE": case "SELECT_SUM": {
      const cands = m.selects, must = p.kind === "SELECT_SUM" ? m.selects_must : [], sumK = p.kind === "SELECT_SUM";
      const min = sumK ? 1 : m.min, max = sumK ? cands.length : m.max, full = picks.length >= max;
      const cards: FanCard[] = [], deck = new Map<number, FanCard>(); // Deck copies are interchangeable: one card, ×N
      cands.forEach((c: any, i: number) => {
        const on = picks.includes(i), dup = c.location === 1 ? deck.get(c.code) : undefined;
        if (dup && !on) { dup.n = (dup.n ?? 1) + 1; return; }
        const f: FanCard = { code: c.code, group: locGroup(c.location), where: zoneName(c), on, no: !on && full, pick: !on && full ? "" : `data-pick="${i}"`, amt: sumK ? c.amount & 0xffff : undefined };
        if (c.location === 1) deck.set(c.code, f);
        cards.push(f);
      });
      const sum = sumK ? [...must, ...picks.map((i) => cands[i])].reduce((a: number, c: any) => a + (c.amount & 0xffff), 0) : 0;
      fanPick = { cards: byLoc(cards), pick: { min, max, chosen: picks.map((i) => ({ code: cands[i].code, attr: `data-pick="${i}"` })) },
        title: hintTitle(p.hint) || "Choose card(s)", sub: sumK ? `Reach ${m.amount}: now ${sum}.` : `Choose ${min === max ? min : `${min} to ${max}`}.`,
        buttons: `<button type="button" class="linkish" data-auto="1">Let the engine choose</button><span class="count">${picks.length} / ${sumK ? "–" : max}</span><button type="button" class="btn gold" id="confirmPick" ${picks.length >= min && picks.length <= max ? "" : "disabled"}>Confirm</button>` };
      break;
    }
    case "SELECT_UNSELECT_CARD": {
      // the engine takes these one card at a time, and what it offers next depends on the cards already chosen (a Synchro
      // offers the non-Tuners once its Tuner is in): each click is sent at once, chosen cards stay marked, Confirm finishes
      const done = m.unselect_cards.length, ans = (i: number) => `data-answer='{"t":"index","index":${i}}'`;
      const chosen = m.unselect_cards.map((c: any, i: number) => ({ c, attr: ans(m.select_cards.length + i) }));
      fanPick = { cards: byLoc([...chosen.map(({ c, attr }: any) => ({ code: c.code, group: locGroup(c.location), where: zoneName(c), on: true, pick: attr })),
          ...m.select_cards.map((c: any, i: number) => ({ code: c.code, group: locGroup(c.location), where: zoneName(c), on: false, pick: ans(i) }))]),
        pick: { min: m.min, max: m.max, chosen: chosen.map(({ c, attr }: any) => ({ code: c.code, attr })) },
        title: hintTitle(p.hint) || "Choose card(s)",
        sub: m.can_finish ? "Choose more, or Confirm." : done ? "Choose the next one." : `Choose ${m.min === m.max ? m.min : `${m.min} to ${m.max}`}.`,
        buttons: `<span class="count">${done} / ${m.max}</span>${m.can_cancel && !done ? `<button type="button" class="btn" data-cancel="1" data-answer='{"t":"index","index":null}'>Cancel</button>` : ""}<button type="button" class="btn gold" data-answer='{"t":"index","index":null}' ${m.can_finish ? "" : "disabled"}>Confirm</button>` };
      break;
    }
    case "SELECT_PLACE": case "SELECT_DISFIELD":
      html = bar(p.kind === "SELECT_PLACE" ? "Choose a zone" : "Choose a zone to disable", "The zones you can use glow on your field.", `<button type="button" class="btn" data-auto="1">Any zone</button>`);
      break;
    case "SELECT_POSITION": {
      const P: [number, string][] = [[1, "Face-up Attack"], [4, "Face-up Defense"], [2, "Face-down Attack"], [8, "Face-down Defense"]];
      html = bar(`Position for ${esc(nm(m.code))}`, "", `<div class="choices">${P.filter(([v]) => m.positions & v).map(([v, t]) => `<button type="button" class="btn" data-answer='{"t":"position","position":${v}}'>${t}</button>`).join("")}</div>`, img(m.code, 34, 50));
      break;
    }
    case "ANNOUNCE_CARD":
      html = bar("Declare a card name", "If the effect doesn't allow that card, the engine refuses and you choose again.", `<div id="cbAnnounce" style="width:300px"></div>`);
      break;
    case "ANNOUNCE_NUMBER":
      html = bar("Declare a number", "", `<div class="choices">${m.options.map((v: number, i: number) => `<button type="button" class="btn" data-answer='{"t":"number","index":${i}}'>${v}</button>`).join("")}</div>`);
      break;
    case "ANNOUNCE_RACE": case "ANNOUNCE_ATTRIB": {
      const race = p.kind === "ANNOUNCE_RACE", t = race ? "races" : "attributes";
      html = bar(race ? "Declare a Type" : "Declare an Attribute", "", "") + `<div class="choices" style="margin-top:8px">${(race ? RACES : ATTR).map((n, i) => (m.available & 2 ** i ? `<button type="button" class="btn" data-answer='{"t":"${t}","${t}":[${2 ** i}]}'>${n}</button>` : "")).join("")}</div>`;
      break;
    }
    case "SORT_CARD": case "SORT_CHAIN":
      html = bar(p.kind === "SORT_CHAIN" ? "Order the triggers" : "Order the cards", `${m.cards.map((c: any) => esc(nm(c.code))).join(", ")} (reordering is not in this POC: the engine's order is kept)`, `<button type="button" class="btn gold" data-answer='{"t":"order","order":null}'>Keep this order</button>`);
      break;
    default:
      html = bar(p.kind, "No panel for this question yet.", auto);
  }
  const body = viewing + who + html + (FX_KINDS.has(p.kind) ? fxLine() : "") + chain;
  const undoLink = viewAt ?? work.log.length ? `<button type="button" class="linkish" data-undo="1">Undo<span class="long"> the last step (Ctrl+Z)</span></button>` : "";
  const fxF = fxPicking >= 0 ? fx.list?.[fxPicking] : null;
  if (fxF && fxGrid(fxF) && !show) {
    // which Extra Deck monsters to bring in for an effect: a multi-pick fan; Back (Esc) returns to the question
    const ts = [...fxF.targets!].sort(byKind), fresh = dlgFor !== `fx:${fxPicking}`;
    if (fresh) fanQ = "";
    pileLoc = null;
    setDlg(`fx:${fxPicking}`, fanBody({ cards: ts.map((c) => ({ code: c, group: edKind(c), where: "Extra Deck", on: fxChosen.includes(c), pick: `data-fxtoggle="${c}"` })), pick: { min: 1, max: ts.length, chosen: fxChosen.map((c) => ({ code: c, attr: `data-fxtoggle="${c}"` })) } },
      `<header class="fhead">${img(fxF.code, 34, 50)}<h2 id="dlgQ">Which Extra Deck monsters for ${esc(nm(fxF.code))}?</h2><span class="h-sp"></span>${ts.length > 8 ? findBox() : ""}</header>`,
      `<footer class="pickbar"><p class="sub">They go into your Extra Deck (not a step), then ${fxF.via === "pick" ? "you choose" : "the effect is used"}.</p><button type="button" class="btn" id="fxBack" data-cancel="1">Back</button><span class="count">${fxChosen.length}</span><button type="button" class="btn gold" id="fxGoFan" ${fxChosen.length ? "" : "disabled"}>Bring in ${fxChosen.length || ""} and ${fxF.via === "pick" ? "choose" : "use"}</button></footer>`, "", fresh));
    dock(""); fanFocus(fanCur, false, false); return;
  }
  if (fanPick && !show) {
    // card picks: the same fan as the piles, the question in the header, Confirm in the footer
    pileLoc = null;
    const fresh = dlgFor !== p;
    if (fresh) fanQ = ""; // a new question starts unfiltered
    setDlg(p, fanBody(fanPick, `<header class="fhead">${fanPick.lead ?? src}<h2 id="dlgQ">${esc(fanPick.title)}</h2><span class="h-sp"></span>${fanPick.cards.length > 8 ? findBox() : ""}</header>`,
      `<footer class="pickbar"><p class="sub">${esc(fanPick.sub)}</p>${undoLink}${fanPick.buttons}</footer>`, viewing + who + (FX_KINDS.has(p.kind) ? fxLine() : "") + chain + err, fresh));
    dock(""); fanFocus(fanCur, false, false);
  } else if (html && !show && p.kind !== "SELECT_PLACE" && p.kind !== "SELECT_DISFIELD") {
    // zone choice stays docked under the field, without a backdrop: you answer it by clicking the glowing zones
    pileLoc = null;
    setDlg(p, body + err + (undoLink ? `<div class="foot">${undoLink}</div>` : ""));
    dock("");
  } else {
    dock(body + err, html ? (p.opponent ? " opp-q" : " need") : "");
    if (pileLoc != null && !show) renderPile(); else setDlg(null);
  }
  if (fxPicking >= 0) mountFxPick();
  const h = document.getElementById("cbAnnounce");
  if (h) combobox(h, "Search a card name", () => true, (c) => answer({ t: "card", code: c }));
}

// SELECT_PLACE: player 0 zones the engine allows → response place
function computeTargets() {
  targets = new Map();
  const p: Prompt | null = st?.prompt;
  if (!p || (p.kind !== "SELECT_PLACE" && p.kind !== "SELECT_DISFIELD") || p.player !== 0) return;
  const mask = p.msg.field_mask;
  for (let b = 0; b < 16; b++) {
    if (mask & (1 << b)) continue;
    if (b < 7) targets.set(`0.4.${b}`, { player: 0, location: 4, sequence: b });
    else if (b >= 8 && b < 13) targets.set(`0.8.${b - 8}`, { player: 0, location: 8, sequence: b - 8 });
    else if (b === 13) targets.set(`0.8.5`, { player: 0, location: 0x100, sequence: 0 });
    else if (b >= 14) targets.set(`0.8.${b === 14 ? 0 : 4}`, { player: 0, location: 0x200, sequence: b - 14 });
  }
}

function answerLabel(s: any): { text: string; card: number | null; pass?: boolean } {
  const p: Prompt = s.prompt, a: Answer = s.answer, m = p.msg;
  const card = (c: any) => (c ? nm(c.code) : "?");
  switch (a.t) {
    case "idle": {
      const list = { activate: m.activates, summon: m.summons, spsummon: m.special_summons, mset: m.monster_sets, sset: m.spell_sets, repos: m.pos_changes } as any;
      const c = list[a.action]?.[a.index ?? 0];
      if (a.action === "ep") return { text: "End the turn", card: null };
      if (a.action === "bp") return { text: "Battle Phase", card: null };
      const verb = { activate: "Activate", summon: "Normal Summon", spsummon: c?.location === 64 ? "Summon" : "Special Summon", mset: "Set", sset: "Set", repos: "Change position of" }[a.action];
      return { text: `${verb} ${card(c)}${a.action === "activate" && desc(c?.description) ? `: ${desc(c.description)}` : ""}`, card: c?.code ?? null };
    }
    case "index":
      if (p.kind === "SELECT_CHAIN") return a.index == null ? { text: "Pass", card: null, pass: true } : { text: `Chain ${card(m.selects[a.index])}`, card: m.selects[a.index]?.code };
      if (p.kind === "SELECT_OPTION") return { text: desc(m.options[a.index ?? 0]) || "Option", card: p.source };
      if (p.kind === "SELECT_UNSELECT_CARD") { const c = [...m.select_cards, ...m.unselect_cards][a.index ?? -1]; return c ? { text: `Choose ${card(c)}`, card: c.code } : { text: "Done", card: null, pass: true }; }
      return { text: `Choice ${a.index}`, card: p.source };
    case "indices": return { text: `${hintTitle(p.hint).replace(/^Choose (the )?/, "") || "Chose"}: ${a.indices.map((i) => card(m.selects[i])).join(", ")}`, card: m.selects[a.indices[0]]?.code ?? null };
    case "yesno": return { text: `${p.kind === "SELECT_EFFECTYN" ? `${nm(m.code)}: use effect` : desc(m.description) || "Yes/No"}: ${a.yes ? "yes" : "no"}`, card: p.kind === "SELECT_EFFECTYN" ? m.code : p.source };
    case "places": return { text: "Zone", card: null, pass: true };
    case "position": return { text: { 1: "ATK", 2: "Set", 4: "DEF", 8: "Set" }[a.position] ?? "Position", card: null, pass: true };
    case "card": return { text: `Declare ${nm(a.code)}`, card: a.code };
    case "order": return { text: "Order", card: null, pass: true };
    case "auto": return { text: "Auto", card: null, pass: true };
    default: return { text: a.t, card: p.source };
  }
}

function eventSummary(evs: any[]): string {
  return evs.map((e) => {
    if (e.name === "SPSUMMONING") return `${nm(e.code)} Special Summoned`;
    if (e.name === "SUMMONING") return `${nm(e.code)} Normal Summoned`;
    if (e.name === "MOVE" && e.card && e.from.location === 1 && e.to.location === 2) return `${nm(e.card)} added to hand`;
    if (e.name === "MOVE" && e.card && e.to.location === 16) return `${nm(e.card)} to GY`;
    if (e.name === "MOVE" && e.card && e.to.location === 32) return `${nm(e.card)} banished`;
    if (e.name === "CHAINING") return `${e.controller ? "Opponent: " : ""}${nm(e.code)} activated`;
    if (e.name === "NEW_PHASE") return PHASE[e.phase] ?? "";
    return "";
  }).filter(Boolean).join("\n");
}

/**
 * A step is one game action: a summon, an activation, a chain response, a trigger used, ending the turn. The answers
 * that only finish it (zone, position, cards chosen, passes) fold into it. Indices are engine step indices.
 */
function groups(steps: any[]): { start: number; end: number }[] {
  const out = [{ start: 0, end: 0 }];
  steps.forEach((s: any, i: number) => {
    if (!i) return;
    const a = s.answer, k = s.prompt?.kind;
    const game = !s.prompt?.opponent && (a.t === "idle" || (k === "SELECT_CHAIN" && a.index != null) || (k === "SELECT_EFFECTYN" && a.yes));
    if (game) out.push({ start: i, end: i }); else out[out.length - 1].end = i;
  });
  return out;
}
const groupOf = (gs: { start: number; end: number }[], i: number) => gs.findIndex((g) => g.start <= i && i <= g.end);

function renderSteps() {
  const steps = fullSteps.length ? fullSteps : st.steps;
  const gs = groups(steps);
  const cur = groupOf(gs, viewAt ?? steps.length - 1);
  const wins = work.setup.opponent.hand?.length ? stepWindows(steps, gs) : [];
  const items = gs.map((g, n) => {
    const sub = steps.slice(g.start, g.end + 1);
    const ev = sub.map((s: any) => eventSummary(s.events)).filter(Boolean).join("\n");
    const cls = `${n === cur ? "cur" : ""} ${n > cur ? "future" : ""}`;
    if (n === 0) return `<li class="step ${cls}"><button type="button" data-step="${g.end}" title="${esc(ev + pipTip(wins[0] ?? []))}"><span class="noimg"></span><span><span class="i">Start</span><span class="t">${work.setup.hand.length} card(s) in hand${work.setup.opponent.activate.length ? ", opponent acts first" : ""}</span>${pips(wins[0] ?? [])}</span></button></li>`;
    const l = answerLabel(steps[g.start]);
    const details = sub.slice(1).map((s: any) => answerLabel(s).text).join(", ");
    const tip = esc(`Step ${n}: ${l.text}${details ? `\n(${details})` : ""}${ev ? `\n${ev}` : ""}${pipTip(wins[n] ?? [])}`);
    return `<li class="step ${cls}"><button type="button" data-step="${g.end}" title="${tip}">${l.card ? img(l.card, 30, 44) : `<span class="noimg"></span>`}<span><span class="i">Step ${n}</span><span class="t">${esc(l.text)}</span>${pips(wins[n] ?? [])}</span></button><button type="button" class="rm" data-rmstep="${n}" aria-label="Remove step ${n}" title="Remove this step (the steps after it are kept when they still work)"><svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m2 2 6 6M8 2 2 8"/></svg></button></li>`;
  });
  const tail = st.prompt && viewAt == null ? `<li class="step next">Your next step goes here</li>` : st.ended && viewAt == null ? `<li class="step next">Turn over</li>` : "";
  $("steps").innerHTML = items.join("") + tail;
  $("stepInfo").innerHTML = `${gs.length - 1} step(s)${viewAt != null ? ` · looking at step ${cur}` : ""}<br>Click a step to go back to it`;
  // keep the current step in view: a column on wide screens, a strip on narrow ones, so both axes (the other one just stays at 0)
  const sl = $("steps"), c = viewAt == null ? null : sl.querySelector<HTMLElement>(".cur");
  if (!c) sl.scrollTop = sl.scrollLeft = 1e6;
  else { sl.scrollTop = c.offsetTop - sl.clientHeight / 2 + c.offsetHeight / 2; sl.scrollLeft = c.offsetLeft - sl.clientWidth / 2 + c.offsetWidth / 2; } // not scrollIntoView: it scrolls the page too
  ($("stepPrev") as HTMLButtonElement).disabled = cur <= 0;
  ($("stepNext") as HTMLButtonElement).disabled = viewAt == null;
}
// previous/next step (buttons, ← →): same as clicking that step
async function stepBy(d: number) {
  if (document.body.classList.contains("busy")) return;
  const steps = fullSteps.length ? fullSteps : st.steps, gs = groups(steps);
  const n = groupOf(gs, viewAt ?? steps.length - 1) + d;
  if (n < 0 || n >= gs.length || (d > 0 && viewAt == null)) return;
  const i = gs[n].end;
  viewAt = i >= steps.length - 1 ? null : i; goingForward = d > 0;
  await rebuild(viewAt == null ? "Back to the latest step…" : `Going to step ${n}…`);
}

// ---------- Show: plays the combo from the start without the editing tools ----------
// It only moves `viewAt` (like clicking a step) and puts it back on exit: the log is never changed.
let show: { back: number | null; playing: boolean; timer: number } | null = null;
let showSpeed = 1;
const SHOW_MS = 1800; // time on each step at 1×, after its moves have been drawn
const isBusy = () => document.body.classList.contains("busy");
const showSteps = () => (fullSteps.length ? fullSteps : st.steps);
const showAt = () => groupOf(groups(showSteps()), viewAt ?? showSteps().length - 1);
const untilIdle = async () => { while (isBusy()) await new Promise((r) => setTimeout(r, 40)); };
/** Rebuild without flying the dropped steps' cards back (entering and leaving the show jump, they don't rewind). */
async function rebuildStill(note: string) { const keep = st; st = null; await rebuild(note); if (!st) { st = keep; render(); } }

async function showGo(n: number): Promise<boolean> {
  if (!show || isBusy()) return false;
  const steps = showSteps(), gs = groups(steps), cur = showAt();
  if (n < 0 || n >= gs.length || n === cur) return false;
  // rebuild flies the cards: forward() for a later step, the rewind for an earlier one
  viewAt = gs[n].end >= steps.length - 1 ? null : gs[n].end; goingForward = n > cur;
  await rebuild(`Step ${n}…`);
  renderShow();
  return true;
}
function showTick() {
  if (!show) return;
  clearTimeout(show.timer);
  if (!show.playing) return;
  show.timer = window.setTimeout(async () => {
    if (!show?.playing) return;
    if (showAt() >= groups(showSteps()).length - 1 || !(await showGo(showAt() + 1))) { if (show && !isBusy()) show.playing = false; }
    renderShow(); showTick();
  }, SHOW_MS / showSpeed);
}
function showPlay(on: boolean) {
  if (!show) return;
  show.playing = on;
  // play at the end starts over
  if (on && showAt() >= groups(showSteps()).length - 1) { showGo(0).then(() => { renderShow(); showTick(); }); return; }
  renderShow(); showTick();
}
async function showStep(d: number) { if (!show) return; show.playing = false; clearTimeout(show.timer); await showGo(showAt() + d); renderShow(); }
async function showStart() {
  if (show || !st || isBusy()) return;
  closeMenu(); closePile(); closePop(); hidePeek();
  show = { back: viewAt, playing: true, timer: 0 };
  document.body.classList.add("showing"); $("showbar").hidden = false;
  const steps = showSteps(), first = groups(steps)[0].end;
  const v = first >= steps.length - 1 ? null : first;
  if (v !== viewAt) { viewAt = v; await rebuildStill("Going to the start…"); }
  renderShow(); $("showPlay").focus(); showTick();
}
async function showEnd() {
  if (!show || embed.replay) return;
  const back = show.back; clearTimeout(show.timer); show = null;
  await untilIdle();
  document.body.classList.remove("showing"); $("showbar").hidden = true;
  if (viewAt !== back) { viewAt = back; await rebuildStill("Back to the editor…"); } else render();
  $("showBtn").focus();
}
/** Show's playback as a video file (record.ts): every step's board comes from replaying the log up to it, as Show does. */
function showVideo() {
  if (!show || isBusy()) return;
  show.playing = false; clearTimeout(show.timer); renderShow();
  const steps = showSteps(), gs = groups(steps), log = work.log, setup = effective(work.setup);
  openVideoDialog({
    name: work.name || embed.name || "Combo", steps: gs.length, nameOf: nm,
    opp: [...work.setup.opponent.field.map((p) => p.code), ...work.setup.opponent.activate],
    collect: async (onStep) => {
      const shots: Shot[] = [];
      for (let n = 0; n < gs.length; n++) {
        onStep(n);
        const end = gs[n].end, r = await call({ op: "replay", setup, log: end >= steps.length - 1 ? log : log.slice(0, end) });
        if (r.error) throw new Error(r.error === "TIMEOUT" ? "the engine did not answer in time" : r.error);
        const l = n ? answerLabel(steps[gs[n].start]) : null;
        shots.push({ board: r.state.board, events: n ? forward(steps.slice(0, gs[n - 1].end + 1), steps.slice(0, end + 1)) : [], card: l?.card ?? null,
          label: n === 0 ? "Start" : `Step ${n} of ${gs.length - 1}${n === gs.length - 1 ? " · end" : ""}`, text: l ? l.text : `${work.setup.hand.length} card(s) in hand` });
      }
      return shots;
    },
    // the engine was moved through every step: put it back on the one being shown
    after: async () => { await call({ op: "replay", setup: effective(work.setup), log: shownLog() }); },
  });
}
function renderShow() {
  if (!show || !st) return;
  const steps = showSteps(), gs = groups(steps), n = showAt(), last = gs.length - 1;
  const l = n > 0 ? answerLabel(steps[gs[n].start]) : null;
  $("showCap").innerHTML = (l?.card ? img(l.card, 30, 44) : `<span class="noimg"></span>`)
    + `<span><span class="i">${n === 0 ? "Start" : `Step ${n} of ${last}`}${n === last && n > 0 ? " · end" : ""}</span><span class="t">${esc(l ? l.text : `${work.setup.hand.length} card(s) in hand`)}</span></span>`;
  $("showProg").style.width = `${last ? (n / last) * 100 : 100}%`;
  const p = $("showPlay"), playing = show.playing;
  p.setAttribute("aria-label", playing ? "Pause" : n >= last ? "Play again from the start" : "Play");
  p.innerHTML = playing ? `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg>`
    : n >= last && last ? `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 8a5 5 0 1 0 1.5-3.5M3 2v3h3"/></svg>`
    : `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg>`;
  ($("showPrev") as HTMLButtonElement).disabled = n <= 0;
  ($("showNext") as HTMLButtonElement).disabled = n >= last;
  document.querySelectorAll("#showbar [data-speed]").forEach((x) => x.setAttribute("aria-pressed", String(+(x as HTMLElement).dataset.speed! === showSpeed)));
}

function renderSide() {
  const canAdd = !!st && (!work.log.length || viewAt != null || (st.prompt?.kind === "SELECT_IDLECMD" && !st.prompt.opponent));
  $("addHint").textContent = canAdd ? "Not a step" : "When it's your move";
  const q = ($("q") as HTMLInputElement).value.trim().toLowerCase();
  const list = $("results"), on = isActive(flt), deckCodes = deckScope();
  renderFilterBar();
  if (q.length < 2 && !on && !deckCodes) { $("fsum").hidden = true; list.innerHTML = `<li class="note">Type at least 2 letters, or open Filters. The card goes straight into your hand, without a step.</li>`; return; }
  const out: Row[] = [];
  const pool = deckCodes ? deckCodes.map((c) => rows.get(c)).filter((r): r is Row => !!r) : rows.values();
  for (const r of pool) {
    if (r[3] & T.TOKEN || (!deckCodes && r[1])) continue;
    if (q && !(r[9].toLowerCase().includes(q) || String(r[0]) === q)) continue;
    if (on && !matches(r, flt, archs)) continue;
    out.push(r);
  }
  if (q) out.sort((a, b) => Number(!a[9].toLowerCase().startsWith(q)) - Number(!b[9].toLowerCase().startsWith(q)) || a[9].length - b[9].length);
  else out.sort((a, b) => a[9].localeCompare(b[9]));
  $("fsum").hidden = false;
  $("fn").textContent = `${out.length.toLocaleString()} card${out.length === 1 ? "" : "s"}${deckCodes ? " in your deck" : ""}`;
  const P = st?.board.players[0];
  const inPlay = (c: number) => (P ? [...P.hand, ...P.monsters, ...P.spells, ...P.grave, ...P.banished].filter((x: any) => x && x.code === c).length : 0);
  list.innerHTML = out.slice(0, SHOWN).map((r) => {
    const only = work.setup.deckOnly, copies = (l: number[]) => l.filter((c) => c === r[0]).length;
    const lim = only ? copies((work.setup.main as { cards: number[] }).cards) : limitOf(r[0]), used = only ? copies(work.setup.hand) : inPlay(r[0]), full = used >= lim;
    return `<li>${img(r[0], 36, 52)}<div><div class="nm">${esc(r[9])}</div><div class="meta">${kindOf(r[0])}${only ? ` · ${used} of ${lim} in your opening hand` : lim < 3 ? ` · <span class="lim">${lim === 0 ? "Forbidden" : lim === 1 ? "Limited" : "Semi-Limited"}</span>` : ""}${used && !only ? ` · ${used} in play` : ""}${offRegion(r) ? ` · <span class="lim" title="The card data lists it for the ${offRegion(r) === "TCG" ? "OCG" : "TCG"} only, so your ${offRegion(r)} ${r[3] & EXTRA_T ? "Extra Deck" : "Deck"} leaves it out: effects can't find it there. Add it from here, or pick the Worlds format.">Not in your ${offRegion(r)} ${r[3] & EXTRA_T ? "Extra Deck" : "Deck"}</span>` : ""}</div></div>
      ${r[3] & EXTRA_T ? `<button type="button" data-addx="${r[0]}" ${!canAdd ? "disabled" : ""} title="${canAdd ? "Add to your Extra Deck, for effects that use it" : "Answer the engine's question first"}" aria-label="Add ${esc(r[9])} to your Extra Deck">Extra</button>`
        : `<button type="button" data-add="${r[0]}" ${full || !canAdd ? "disabled" : ""} title="${full ? (only ? `Your deck has ${lim}` : `${esc(banlistName)} allows ${lim}`) : canAdd ? "Add to your hand" : "Answer the engine's question first"}" aria-label="Add ${esc(r[9])} to your hand">Add</button>`}</li>`;
  }).join("") + (out.length > SHOWN ? `<li class="note">Showing the first ${SHOWN}. Type more of the name or add a filter.</li>` : "")
    || `<li class="note">No card matches${q ? ` “${esc(q)}”` : ""}${on ? " with these filters" : ""}${deckCodes ? " in your deck" : ""}.</li>`;
}

// ---------- search filters (logic in filter.ts) ----------
const SHOWN = 60;
let flt: Filter = empty(), archs = new Map<string, number[]>(), scopeAll = false;
/** Deck mode searches the deck's own cards first; "Every card" widens it. Null = every card. */
function deckScope(): number[] | null {
  const s = work.setup;
  if (s.deckOnly && s.main.mode === "list") return [...new Set(s.main.cards)]; // the Extra Deck is already in play
  if (scopeAll || s.main.mode !== "list") return null;
  return [...new Set([...s.main.cards, ...(s.extra.mode === "list" ? s.extra.cards : [])])];
}
const chipBtn = (g: string, v: string | number, label: string) => `<button type="button" data-tg="${g}:${v}" aria-pressed="false">${esc(label)}</button>`;
function buildFilterPanel() {
  const range = (id: string, label: string, max: number, step: number) => `<div class="fgrp" data-for="m"><span class="flbl" id="${id}L">${label}</span><div class="frange" role="group" aria-labelledby="${id}L">
    <input id="${id}0" type="number" inputmode="numeric" min="0" max="${max}" step="${step}" placeholder="From" aria-label="${label} from"><span aria-hidden="true">to</span><input id="${id}1" type="number" inputmode="numeric" min="0" max="${max}" step="${step}" placeholder="To" aria-label="${label} to"></div></div>`;
  $("fpanel").innerHTML = `
    <div class="fgrp" data-for="m"><span class="flbl">Frame</span><div class="fchips">${FRAMES.map(([id, l]) => chipBtn("frames", id, l)).join("")}<span class="fsep" aria-hidden="true"></span>${TRAITS.map(([id, l]) => chipBtn("traits", id, l)).join("")}</div></div>
    <div class="fgrp" data-for="m"><span class="flbl">Attribute</span><div class="fchips">${ATTRS.map(([b, l]) => chipBtn("attrs", b, l)).join("")}</div></div>
    <div class="fgrp" data-for="m"><label class="flbl" for="fRace">Type</label><select id="fRace"><option value="">Any type</option>${[...RACE_BITS].sort((a, b) => a[1].localeCompare(b[1])).map(([b, l]) => `<option value="${b}">${esc(l)}</option>`).join("")}</select></div>
    ${range("fLv", "Level, Rank or Link", 13, 1)}${range("fAtk", "ATK", 5000, 100)}${range("fDef", "DEF", 5000, 100)}
    <div class="fgrp" data-for="st"><span class="flbl">Spell or Trap</span><div class="fchips">${SUBS.map(([id, l]) => chipBtn("subs", id, l)).join("")}</div></div>
    <div class="fgrp"><label class="flbl" for="fArch">Archetype</label><input id="fArch" type="search" list="fArchList" placeholder="Any archetype" autocomplete="off" spellcheck="false"><datalist id="fArchList">${[...archs.keys()].sort((a, b) => a.localeCompare(b)).map((a) => `<option value="${esc(a)}">`).join("")}</datalist></div>`;
}
/** Put the filter's state on the panel's controls (after a chip is removed or Clear). */
function syncFilterPanel() {
  const p = $("fpanel");
  p.dataset.kind = flt.kind;
  p.querySelectorAll<HTMLElement>("[data-tg]").forEach((b) => { const [g, v] = b.dataset.tg!.split(":"); b.setAttribute("aria-pressed", String((flt as any)[g].map(String).includes(v))); });
  const val = (id: string, v: number | string | null) => { const el = document.getElementById(id) as HTMLInputElement | null; if (el && el !== document.activeElement) el.value = v == null ? "" : String(v); };
  val("fRace", flt.races[0] ?? ""); val("fArch", flt.arch);
  val("fLv0", flt.lv[0]); val("fLv1", flt.lv[1]); val("fAtk0", flt.atk[0]); val("fAtk1", flt.atk[1]); val("fDef0", flt.def[0]); val("fDef1", flt.def[1]);
  document.querySelectorAll(".filters [data-f]").forEach((x) => x.setAttribute("aria-pressed", String(((x as HTMLElement).dataset.f === "all" ? "" : (x as HTMLElement).dataset.f) === flt.kind)));
}
function renderFilterBar() {
  const cs = chips(flt).filter((c) => c.key !== "kind"), deck = work.setup.main.mode === "list";
  $("fCount").textContent = cs.length ? String(cs.length) : "";
  $("factive").innerHTML = cs.map((c) => `<button type="button" class="fchip" data-unf="${esc(c.key)}" aria-label="Remove filter ${esc(c.label)}">${esc(c.label)}<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg></button>`).join("")
    + `<div class="fsum" id="fsum" hidden><span id="fn" role="status"></span>${deck && !work.setup.deckOnly ? `<button type="button" class="flink" id="fScope">${scopeAll ? "Only my deck" : "Search every card"}</button>` : ""}${isActive(flt) ? `<button type="button" class="flink" id="fClear">Clear filters</button>` : ""}</div>`;
}
function setFilter(f: Filter) { flt = f; syncFilterPanel(); renderSide(); }
/** Changing the kind drops the filters that can't apply to it (a Spell has no ATK). */
function setKind(k: Filter["kind"]) {
  const n = { ...flt, kind: k };
  if (k === "s" || k === "t") Object.assign(n, { frames: [], traits: [], attrs: [], races: [], lv: [null, null], atk: [null, null], def: [null, null] });
  if (k === "m") n.subs = [];
  setFilter(n);
}
function readRanges() {
  const n = (id: string) => { const v = ($(id) as HTMLInputElement).value; return v === "" || isNaN(+v) ? null : +v; };
  flt = { ...flt, lv: [n("fLv0"), n("fLv1")], atk: [n("fAtk0"), n("fAtk1")], def: [n("fDef0"), n("fDef1")] };
  renderSide();
}

function renderTop() {
  const s = work.setup;
  if (EMBED) $("embedName").textContent = embed.name || (embed.free ? "Combo simulator" : "Deck");
  if (EMBED && !embed.free) {
    $("fmtStaticName").textContent = embed.ownSetup || banlists === allBanlists ? fmtLabel() : `${embed.region} · ${banlistName ? "banlist from your deck" : "no banlist"}`;
    $("embedName").title = `Main Deck ${s.main.mode === "list" ? s.main.cards.length : 0} · Extra Deck ${s.extra.mode === "list" ? s.extra.cards.length : 0} (from NoBinder)`;
    $("seed").textContent = String(s.seed);
    ($("undo") as HTMLButtonElement).disabled = !(viewAt ?? work.log.length);
    return;
  }
  $("fmtName").textContent = fmtLabel();
  $("deckName").textContent = $("deckBtn").title = `${s.main.mode === "universal" ? `Every card ×${s.main.copies}${s.main.refill ? " (1 in, refilled)" : ""}` : `My deck (${s.main.cards.length})`} · Extra ${s.extra.mode === "all" ? "all" : `${s.extra.cards.length}${s.extra.fusions ? " + Fusions" : ""}`}`;
  $("seed").textContent = String(s.seed);
  ($("undo") as HTMLButtonElement).disabled = !(viewAt ?? work.log.length);
  if (!EMBED) $("combosBtn").textContent = `My combos (${combos.length})`;
}

// ---------- effects that need Extra Deck monsters the duel doesn't hold ----------
interface Fx { code: number; description: number; targets: number[] | null; partial?: boolean; via?: "activate" | "trigger" | "pick" }
const FX_KINDS = new Set(["SELECT_IDLECMD", "SELECT_CHAIN", "SELECT_EFFECTYN", "SELECT_CARD", "SELECT_UNSELECT_CARD", "SELECT_SUM", "SELECT_TRIBUTE"]);
let fxChosen: number[] = [];
let fx: { key: string; list: Fx[] | null; done: boolean } = { key: "", list: null, done: false };
let fxWorker: Worker | null = null, fxStarted = 0, fxPicking = -1;
const PULL_ALL = 30; // more targets than this (Nadir Servant: any monster) and you pick the one to bring in
const fxActs = (p: Prompt | null): any[] => (!p || p.opponent ? [] : p.kind === "SELECT_IDLECMD" ? p.msg.activates : p.kind === "SELECT_CHAIN" ? p.msg.selects : []);
/** Starts the check in a second worker when the latest position changed; a running one is dropped (the worker is replaced). */
function scheduleFx() {
  if (work.setup.deckOnly || !st?.prompt || st.prompt.opponent || viewAt != null || work.setup.extra.mode !== "list" || !FX_KINDS.has(st.prompt.kind)) return;
  const key = JSON.stringify([effective(work.setup), work.log]);
  if (fx.key === key) return;
  fx = { key, list: null, done: false }; fxPicking = -1; fxChosen = [];
  fxPost({ op: "fx", setup: effective(work.setup), log: work.log, have: fxActs(st.prompt).map((a) => `${a.code}|${a.description}`), kind: st.prompt.kind }, (d) => {
    if (fx.key !== key) return;
    fx.list = d.fx ?? fx.list ?? []; fx.done = !d.partial;
    if (!document.body.classList.contains("busy")) renderAsk();
    // then the Extra Deck menu's summons check (~3 s of engine time), so the menu opens at once; skipped if you act first
    if (fx.done && st?.prompt?.kind === "SELECT_IDLECMD") setTimeout(() => { if (fx.key === key && viewAt == null) summonsFor(effective(work.setup), work.log); }, 1000);
  });
}
/** The second worker (Extra Deck checks). It keeps a warm duel (a cold one replays the whole combo): only a request stuck for minutes kills it. */
const fxHandlers = new Map<number, (d: any) => void>();
let fxSeq = 0;
function fxPost(msg: any, on: (d: any) => void) {
  if (fxStarted && Date.now() - fxStarted > 120_000) { fxWorker?.terminate(); fxWorker = null; fxHandlers.clear(); }
  if (!fxWorker) {
    fxWorker = new Worker(new URL("./sim.worker.ts", import.meta.url), { type: "module", name: "all" });
    fxWorker.onmessage = (e) => { if (!e.data.partial) { fxStarted = 0; } const h = fxHandlers.get(e.data.id); if (h) { if (!e.data.partial) fxHandlers.delete(e.data.id); h(e.data); } };
  }
  const id = ++fxSeq; fxStarted = Date.now(); fxHandlers.set(id, on);
  fxWorker.postMessage({ id, ...msg });
}
function fxLine(): string {
  if (!fx.key || viewAt != null || !st?.prompt || st.prompt.opponent) return "";
  const checking = `<p class="small muted" style="margin-top:8px">Checking effects that use Extra Deck monsters you haven't added…</p>`;
  if (!fx.list?.length) return fx.done ? "" : checking;
  const what = (f: Fx) => f.targets == null ? "reading which Extra Deck monsters it can use…"
    : f.partial ? `you pick the Extra Deck monster (it depends on your choices; e.g. ${f.targets.slice(0, 2).map(nm).join(", ")})`
    : !f.targets.length ? "you pick the Extra Deck monster"
    : `${f.targets.length} Extra Deck monster(s): ${f.targets.slice(0, 3).map(nm).join(", ")}${f.targets.length > 3 ? "…" : ""}${f.targets.length > PULL_ALL ? " (you pick which)" : ""}`;
  const pick = fx.list.some((f) => f.via === "pick");
  return `<p class="small muted" style="margin-top:8px">${pick ? "This choice could also use Extra Deck monsters you haven't added. Adding them is not a step:" : "These effects need Extra Deck monsters you haven't added. Using one adds them (not a step):"}</p><ul class="acts">${fx.list.map((f, i) =>
    `<li><button type="button" class="opt" data-fx="${i}" data-code="${f.code}" aria-pressed="${i === fxPicking}">${img(f.code, 34, 50)}<span><b>${esc(f.via === "pick" ? `${nm(f.code)}: add to this choice` : `${nm(f.code)}: ${desc(f.description) || "Activate"}`)}</b><span>${esc(what(f))}</span></span></button></li>`).join("")}</ul>${fxPicking >= 0 && !fxGrid(fx.list[fxPicking]) ? `<div id="fxPick" class="fxpick"></div>` : ""}${fx.done ? "" : `<p class="small muted">Still checking…</p>`}`;
}
/** The picker for an effect with many (or unknown) targets: only those it offers, or every allowed Extra Deck monster. */
function mountFxPick() {
  const host = document.getElementById("fxPick"), f = fx.list?.[fxPicking];
  if (!host || !f) return;
  const allow = f.targets?.length && !f.partial ? new Set(f.targets) : null;
  // several can be picked (Witness of the Ancient places up to 3): they are listed, then brought in together
  host.innerHTML = `<div></div><p class="small" style="margin:6px 0 0">${fxChosen.map((c) => `<button type="button" class="chip" data-fxdrop="${c}" aria-label="Remove ${esc(nm(c))}">${esc(nm(c))} ✕</button>`).join(" ")}</p>${fxChosen.length ? `<button type="button" class="btn gold" id="fxGo" style="margin-top:6px">Bring in ${fxChosen.length} and ${f.via === "pick" ? "choose" : "use"}</button>` : ""}`;
  const box = host.firstElementChild as HTMLElement;
  combobox(box, `Which Extra Deck monster for ${nm(f.code)}?`, (r) => !fxChosen.includes(r[0]) && (allow ? allow.has(r[0]) : (r[3] & EXTRA_T) !== 0 && limitOf(r[0]) > 0), (c) => { fxChosen.push(c); mountFxPick(); });
  host.querySelectorAll<HTMLElement>("[data-fxdrop]").forEach((b) => b.addEventListener("click", () => { fxChosen = fxChosen.filter((c) => c !== +b.dataset.fxdrop!); mountFxPick(); }));
  document.getElementById("fxGo")?.addEventListener("click", () => pullAndUse(f, fxChosen));
  (box.querySelector("input") as HTMLInputElement).focus();
}
/** An effect whose targets are known (and not thousands) picks them in the fan; the rest type a name (mountFxPick). */
const fxGrid = (f: Fx | undefined) => !!f?.targets?.length && !f.partial && f.targets.length <= 800;
async function useFx(f: Fx, i: number) {
  // more than a few: you choose which to bring in (all 500 Synchros for Witness of the Ancient made every later answer
  // 3-40 s: the engine tests each Extra Deck monster's summon at every "your move")
  if (f.targets?.length && f.targets.length <= PULL_ALL && !f.partial) { await pullAndUse(f, f.targets); return; }
  fxPicking = fxPicking === i ? -1 : i; fxChosen = []; renderAsk();
}
async function pullAndUse(f: Fx, cards: number[]) {
  const inDeck = new Set([...(work.setup.extra.mode === "list" ? work.setup.extra.cards : []), ...work.log.flatMap((l) => l.extra ?? [])]);
  const add = cards.filter((c) => !inDeck.has(c)), last = work.log.at(-1);
  if (last) last.extra = [...(last.extra ?? []), ...add];
  else if (work.setup.extra.mode === "list") work.setup.extra.cards.push(...add); // before your first answer: straight into the Extra Deck
  fxPicking = -1; fxChosen = [];
  await rebuild(`Bringing ${cards.length} monster(s) into your Extra Deck…`);
  const p = st?.prompt;
  if (f.via === "pick") { toast(`${cards.length} monster(s) added to this choice`); return; }
  if (f.via === "trigger") {
    if (p?.kind === "SELECT_EFFECTYN" && p.msg.code === f.code) await answer({ t: "yesno", yes: true });
    else toast(`The engine doesn't offer that effect of ${nm(f.code)} now. The monsters stay in your Extra Deck.`);
    return;
  }
  const i = fxActs(p).findIndex((a) => a.code === f.code && a.description === f.description);
  if (i >= 0) await answer(p.kind === "SELECT_IDLECMD" ? { t: "idle", action: "activate", index: i } : { t: "index", index: i });
  else toast(`The engine no longer offers that effect of ${nm(f.code)}. The monsters stay in your Extra Deck.`);
}

function render() {
  renderTop();
  if (!st) { $("ask").hidden = false; $("ask").innerHTML = lastError ? `<p class="err">${esc(lastError)}</p>` : `<p class="muted">Loading the engine…</p>`; return; }
  if (!document.body.classList.contains("busy")) scheduleFx();
  computeTargets();
  renderOpp(); renderLocks(); renderMat(); renderHand(); renderAsk(); renderSteps(); renderSide();
  if (!document.body.classList.contains("busy")) busy(null);
}

// ---------- card menu ----------
const menu = $("menu");
function cardAt(k: string): any {
  const [, loc, sq] = k.split(".").map(Number), P = st.board.players[0];
  return loc === 4 ? P.monsters[sq] : loc === 8 ? P.spells[sq] : loc === 2 ? P.hand.find((c: any) => c.sequence === sq) : null;
}
const menuItems = (os: Offer[]) => os.map((o) => `<button type="button" role="menuitem" class="legal" data-answer='${esc(JSON.stringify(o.answer))}'><b>${esc(o.label)}</b>${o.detail ? `<span>${esc(o.detail)}</span>` : ""}</button>`).join("");
const cardText = (c: number) => (texts[c]?.[0] ? `<div class="text">${esc(texts[c][0])}</div>` : "");
function openMenu(html: string, x: number, y: number, from: HTMLElement) {
  menu.innerHTML = html; menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
  (menu as any)._from = from;
  (menu.querySelector("[role=menuitem]") as HTMLElement | null)?.focus();
}
function closeMenu() { if (!menu.hidden) { menu.hidden = true; (menu as any)._from?.focus?.(); } }
function cardMenu(el: HTMLElement, x: number, y: number) {
  if (el.dataset.card) {
    const k = el.dataset.card, c = cardAt(k); if (!c) return;
    const os = offersAt(k);
    const [, loc, sq] = k.split(".").map(Number);
    const where = loc === 2 ? "Your hand" : zoneName({ controller: 0, location: loc, sequence: sq });
    const removable = loc === 2 && addedCodes().includes(c.code);
    const idle = st.prompt?.kind === "SELECT_IDLECMD";
    openMenu(`<div class="mh">${img(c.code, 44, 64)}<div><b>${esc(nm(c.code))}</b><small>${esc(where)}</small>${loc !== 2 && negated(c) ? `<span class="negt">Effects negated</span>` : ""}</div></div>
      <div class="grp">${os.length ? "You can do this now" : idle ? "No action for this card right now" : "Answer the engine's question first"}</div>${menuItems(os)}
      ${removable ? `<div class="grp">Hand</div><button type="button" role="menuitem" data-unadd="${c.code}"><b>Take it out of your hand</b><span>Removes a copy you added from the search</span></button>` : ""}${cardText(c.code)}`, x, y, el);
  } else if (el.dataset.pile) openPile(+el.dataset.pile);
}

// ---------- the card fan: Deck, GY, banished, Extra Deck and every card pick share one dialog ----------
// All cards overlap in one fan along the bottom; pointer or ←/→ riffles through them; the current card shows large above,
// with its full text and what you can do with it. GY / banished keep their order (newest left) as a timeline.
interface FanCard { code: number; group: string; note?: string; even?: boolean; n?: number; hot?: boolean; acts?: Offer[]; pull?: boolean; wait?: boolean; pick?: string; on?: boolean; no?: boolean; where?: string; amt?: number }
interface Fan { cards: FanCard[]; loc?: number; timeline?: boolean; idle?: boolean; empty?: string; pick?: { min: number; max: number; chosen: { code: number; attr: string }[] } }
let fan: Fan = { cards: [] }, fanSeq: FanCard[] = [], fanCur = 0, fanCode = 0, fanQ = "";
const FAN_CAP = 300;
const GROUP_ORDER = ["Hand", "Field", "GY", "Banished", "Deck", "Extra Deck", "Material", "Other"];
const locGroup = (loc: number) => ({ 1: "Deck", 2: "Hand", 4: "Field", 8: "Field", 16: "GY", 32: "Banished", 64: "Extra Deck", 128: "Material" } as Record<number, string>)[loc] ?? "Other";
/** Pick candidates grouped by where they are (hand, field, GY…), engine order within. */
const byLoc = (cs: FanCard[]) => [...cs].sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
const lvOf = (c: number) => (rows.get(c)?.[6] ?? 0) & 0xff;
const byKind = (a: number, b: number) => kindRank(a) - kindRank(b) || lvOf(a) - lvOf(b) || nm(a).localeCompare(nm(b));
const kindRank = (c: number) => (typ(c) & T.MONSTER ? (typ(c) & EXTRA_T ? 3 : 0) : typ(c) & T.SPELL ? 1 : 2);
const ACT_MARK = `<span class="act" aria-hidden="true"><svg viewBox="0 0 12 12" fill="currentColor"><path d="M3 1.5v9l7-4.5z"/></svg></span>`;
const findBox = () => `<label class="find"><span class="sr">Filter the cards</span><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="7" cy="7" r="5"/><path d="m11 11 3.5 3.5"/></svg><input id="ff" type="search" placeholder="Filter…" value="${esc(fanQ)}" autocomplete="off" spellcheck="false"><kbd>/</kbd></label>`;

/** The dialog's html: header, notes, the big card + its text (filled by fanFocus), the fan, footer. */
function fanBody(f: Fan, head: string, foot = "", notes = "", fresh = false): string {
  fan = f;
  const q = fanQ.trim().toLowerCase();
  fanSeq = q ? f.cards.filter((c) => c.on || (!c.wait && nm(c.code).toLowerCase().includes(q))) : f.cards;
  const at = fanCode ? fanSeq.findIndex((c) => c.code === fanCode) : -1;
  fanCur = at >= 0 ? at : fresh ? 0 : Math.min(fanCur, Math.max(0, fanSeq.length - 1));
  let prev = "";
  const solo = f.cards.length === 1 && !f.pick && !q; // one card, nothing to pick: the strip is hidden, its card not a tab stop
  const lis = fanSeq.slice(0, FAN_CAP).map((s, i) => {
    const first = s.group !== prev; prev = s.group;
    let k = i; while (first && k < fanSeq.length && fanSeq[k].group === s.group) k++;
    // a label never runs over the next group's: it is cut to its own cards' width (the jump buttons carry the full name)
    const lbl = first && s.group ? `${i && !f.timeline ? `<li class="gap" aria-hidden="true"></li>` : ""}<li class="lbl${s.hot || s.pull ? " hot" : ""}" aria-hidden="true"><span style="max-width:${(k - i - 1) * 34 + 76}px">${esc(s.group)}</span></li>` : "";
    const label = s.wait ? "Checking what else your field can summon" : `${nm(s.code)}${s.n && s.n > 1 ? `, ${s.n} copies` : ""}${s.where && f.pick ? `, ${s.where}` : ""}${s.acts?.length || s.pull ? ", you can act on it" : ""}`;
    const pressed = f.pick && !s.wait ? ` aria-pressed="${!!s.on}"` : "";
    return `${lbl}<li data-i="${i}"${i === fanCur ? ` class="cur"` : ""}><button type="button" class="fc${s.no ? " no" : ""}${s.wait ? " wait" : ""}" data-i="${i}" data-fc="${s.code}" ${s.pick ?? ""} tabindex="${i === fanCur && !solo ? 0 : -1}" aria-label="${esc(label)}"${pressed}${s.no ? ` aria-disabled="true"` : ""}>${s.wait ? `<span class="ph">Checking…</span>` : img(s.code, 72, 105)}${(s.acts?.length || s.pull) && !f.pick ? ACT_MARK : ""}${s.n && s.n > 1 ? `<span class="x">×${s.n}</span>` : ""}${s.amt != null ? `<span class="x amt">${s.amt}</span>` : ""}</button></li>`;
  }).join("") + (fanSeq.length > FAN_CAP ? `<li class="more">${fanSeq.length - FAN_CAP} more: type in the filter</li>` : "");
  // nothing in the pile (the every-card Deck): just say what it is, in a short dialog
  if (!f.cards.length) return head + (notes ? `<div class="fnotes">${notes}</div>` : "") + `<p class="fnone">${esc(f.empty ?? "No cards here.")}</p><ul class="fan" id="fan" hidden></ul>` + foot;
  return head + (notes ? `<div class="fnotes">${notes}</div>` : "")
    // the big card and its panel are drawn here too, so the dialog can focus its buttons as it opens
    + `<div class="fmain"><div class="fhero" id="fhero">${fanSeq[fanCur] ? fanHero(fanSeq[fanCur]) : ""}</div><div class="finfo" id="finfo">${fanSeq[fanCur] ? fanInfo(fanSeq[fanCur]) : emptyInfo()}</div></div>`
    + `<div class="fanwrap"${solo ? " hidden" : ""}><ul class="fan" id="fan" aria-label="Cards">${lis || `<li class="fempty">${esc(q ? "No card matches the filter." : f.empty ?? "No cards here.")}</li>`}</ul></div>` + foot;
}

const fanHero = (s: FanCard) => (s.wait ? `<span class="fbig wait"></span>` : `<span class="fbig" data-fc="${s.code}"><img src="${big(s.code)}" alt="" width="210" height="306"></span>`);
const emptyInfo = () => `<div class="fi-head"><p class="fstatus">${esc(fanQ ? "No card matches the filter." : fan.empty ?? "No cards here.")}</p></div>`;
/** Make card i the current one: the big card, its text and actions; `move` also puts keyboard focus on it; `paint` false when fanBody just drew them. */
function fanFocus(i: number, move = true, paint = true) {
  const list = document.getElementById("fan"), info = document.getElementById("finfo"), hero = document.getElementById("fhero");
  if (!list || !info || !hero) return;
  if (!fanSeq.length) { if (paint) { hero.innerHTML = ""; info.innerHTML = emptyInfo(); } return; }
  fanCur = Math.max(0, Math.min(Math.min(fanSeq.length, FAN_CAP) - 1, i)); fanCode = fanSeq[fanCur].code;
  list.querySelectorAll("li.cur").forEach((x) => x.classList.remove("cur"));
  const li = list.querySelector<HTMLElement>(`li[data-i="${fanCur}"]`)!, b = li.querySelector<HTMLElement>(".fc")!;
  li.classList.add("cur");
  list.querySelectorAll<HTMLElement>(".fc[tabindex='0']").forEach((x) => { x.tabIndex = -1; });
  if (!list.closest("[hidden]")) b.tabIndex = 0;
  if (move) b.focus({ preventScroll: true });
  // keep it in view (not scrollIntoView: it scrolls the page too); the card is 72px wide over a narrower slot
  const l = li.offsetLeft, r = l + 92;
  if (l - 28 < list.scrollLeft) list.scrollLeft = l - 28; else if (r > list.scrollLeft + list.clientWidth) list.scrollLeft = r - list.clientWidth;
  if (paint) { hero.innerHTML = fanHero(fanSeq[fanCur]); info.innerHTML = fanInfo(fanSeq[fanCur]); }
}

function fanInfo(s: FanCard): string {
  if (s.wait) return `<div class="fi-head"><p class="pos">Extra Deck</p><h3>Checking…</h3><p class="fstatus">Checking every Extra Deck monster against your field (a few seconds). The ones you can summon appear here.</p></div>`;
  const [tl, stats] = cardLines(s.code), all = fan.cards, k = all.indexOf(s), n = all.length;
  const pos = s.where ?? (fan.timeline ? `${k + 1} of ${n} · ${k === 0 ? (n > 1 ? "sent last" : "only card") : k === n - 1 ? "sent first" : `${k} sent after it`}` : fanSeq.length > 1 ? `${fanCur + 1} of ${fanSeq.length}${s.group ? ` · ${s.group}` : ""}` : "");
  const pk = fan.pick;
  const status = s.note != null ? (s.note ? `<p class="fstatus">${esc(s.note)}</p>` : "") : pk ? (s.on ? `<p class="fstatus ok">Chosen.</p>` : s.no ? `<p class="fstatus">You've chosen ${pk.max}. Unselect one to choose this.</p>` : `<p class="fstatus">Can be chosen.</p>`)
    : !fan.idle ? `<p class="fstatus">Actions open when it's your move.</p>`
    : s.acts?.length ? `<p class="fstatus ok">You can act on it now.</p>`
    : s.pull ? `<p class="fstatus ok">Summonable now with your field. It isn't in your Extra Deck yet: adding it isn't a step.</p>`
    : fan.loc === 64 ? `<p class="fstatus">Not summonable with your current field.</p>` : "";
  const btns = pk ? (s.pick ? `<button type="button" class="btn fa${s.on ? "" : " gold"}" ${s.pick}><b>${s.on ? "Unselect" : "Choose"} <kbd>Space</kbd></b></button>` : "")
    : s.pull ? `<button type="button" class="btn fa gold" data-pull="${s.code}"><b>Add and summon <kbd>Enter</kbd></b></button>`
    : (s.acts ?? []).map((o, j) => `<button type="button" class="btn fa${j || s.even ? "" : " gold"}" data-answer='${esc(JSON.stringify(o.answer))}'><b>${esc(o.label)}${j || s.even ? "" : " <kbd>Enter</kbd>"}</b>${o.detail ? `<span>${esc(o.detail)}</span>` : ""}</button>`).join("");
  const text = texts[s.code]?.[0];
  let bot = "";
  if (pk) {
    const slots = Math.max(pk.chosen.length, pk.max > 8 ? pk.chosen.length + 1 : pk.max);
    bot = `<div class="fbot tray" role="group" aria-label="Chosen">${Array.from({ length: slots }, (_, j) => pk.chosen[j]
      ? `<button type="button" ${pk.chosen[j].attr} aria-label="Unselect ${esc(nm(pk.chosen[j].code))}" title="Unselect">${img(pk.chosen[j].code, 56, 82)}<b>${j + 1}</b></button>`
      : `<span class="slot">${j + 1}</span>`).join("")}</div>`;
  } else {
    const groups = fanSeq.map((c, i) => ({ c, i })).filter(({ c, i }) => c.group && (i === 0 || fanSeq[i - 1].group !== c.group) && i < FAN_CAP);
    bot = fan.loc == null && fanSeq.length < 2 ? "" : `<div class="fbot jump">${groups.length > 1 ? groups.map(({ c, i }) => `<button type="button" data-jump="${i}" class="${c.hot || c.pull ? "hot" : ""}">${esc(c.group)}${fan.timeline || c.wait ? "" : `<span>${fanSeq.filter((x) => x.group === c.group).length}</span>`}</button>`).join("") : ""}<span class="hint"><kbd>←</kbd><kbd>→</kbd> riffle · <kbd>/</kbd> filter</span></div>`;
  }
  return `<div class="fi-head"><p class="pos">${esc(pos)}</p><h3>${esc(nm(s.code))}</h3>${tl ? `<p class="tl">${esc(tl)}</p>` : ""}${stats ? `<p class="tl stats">${esc(stats)}</p>` : ""}${s.n && s.n > 1 ? `<p class="tl">${s.n} copies</p>` : ""}${status}${btns ? `<div class="facts">${btns}</div>` : ""}</div>`
    + `<div class="ftext" tabindex="0" role="region" aria-label="Card text">${text ? esc(text) : `<span class="muted">No card text.</span>`}</div>` + bot;
}

// ---------- the piles ----------
let pileLoc: number | null = null;
const PILES: Record<number, string> = { 1: "Deck", 16: "GY", 32: "Banished", 64: "Extra Deck" };
function openPile(loc: number) { if (pileLoc !== loc) { fanQ = ""; fanCode = 0; fanCur = 0; } pileLoc = loc; closeMenu(); renderPile(); }
function closePile() { if (pileLoc == null) return; pileLoc = null; setDlg(null); }
const settled = new WeakMap<Promise<any>, any>(), watched = new WeakSet<Promise<any>>();
function renderPile() {
  if (pileLoc == null || !st) return;
  const loc = pileLoc, P = st.board.players[0], idle = st.prompt?.kind === "SELECT_IDLECMD" && !st.prompt.opponent;
  // what you can do now, per card (a GY card by its place, Deck / Extra Deck copies by code)
  const byKey = new Map<string, Offer[]>(), byCode = new Map<number, Offer[]>();
  for (const o of offersIn(loc)) byKey.set(key(o.card), [...(byKey.get(key(o.card)) ?? []), o]);
  for (const os of byKey.values()) if (!byCode.has(os[0].card.code)) byCode.set(os[0].card.code, os);
  const count = (l: number) => (l === 1 ? P.deck : l === 16 ? P.grave.length : l === 32 ? P.banished.length : P.extra);
  const f: Fan = { cards: [], loc, idle };
  if (loc === 16 || loc === 32) {
    // newest at the left: the fan reads as a timeline
    const list = [...(loc === 16 ? P.grave : P.banished)].reverse();
    f.timeline = true;
    f.cards = list.map((c: any, i: number) => ({ code: c.code, group: i === 0 ? "Newest" : i === list.length - 1 ? "Oldest" : "", acts: byKey.get(`0.${loc}.${c.sequence}`) }));
  } else if (loc === 64) {
    const n = new Map<number, number>();
    for (const c of (P.extraCodes ?? []) as number[]) n.set(c, (n.get(c) ?? 0) + 1);
    const codes = [...n.keys()].sort(byKind), now = codes.filter((c) => byCode.has(c));
    f.cards = now.map((c) => ({ code: c, n: n.get(c), group: "Summonable now", hot: true, acts: byCode.get(c) }));
    // the real-duel check of every Extra Deck monster: what else this field can summon (cached per position, async)
    if (idle && work.setup.extra.mode === "list" && !work.setup.deckOnly) {
      const pr = summonsFor(effective(work.setup), shownLog()), r = settled.get(pr);
      if (r === undefined) {
        f.cards.push({ code: 0, group: "Also summonable", wait: true });
        if (!watched.has(pr)) { watched.add(pr); pr.then(() => { if (pileLoc === 64) renderPile(); }); }
      } else if (r.error) f.empty = `Board check failed: ${r.error}`;
      else f.cards.push(...[...new Set<number>(r.summons)].filter((c) => !n.has(c)).sort(byKind).map((c) => ({ code: c, group: "Not in your Extra Deck", pull: true })));
    }
    f.cards.push(...codes.filter((c) => !byCode.has(c)).sort((a, b) => ["Fusion", "Synchro", "Xyz", "Link"].indexOf(edKind(a)) - ["Fusion", "Synchro", "Xyz", "Link"].indexOf(edKind(b)) || byKind(a, b))
      .map((c) => ({ code: c, n: n.get(c), group: edKind(c) })));
    if (!f.cards.length) f.empty = f.empty ?? (work.setup.deckOnly ? "Your deck has no Extra Deck." : "Your Extra Deck is empty. Add monsters in Deck (top bar), or from the search.");
  } else {
    // the Deck: a real list stacks its copies (×N); the every-card Deck only says what it is. Its order is never shown.
    const codes: number[] | null = P.deckCodes ?? null, n = new Map<number, number>();
    for (const c of codes ?? [...byCode.keys()]) n.set(c, (n.get(c) ?? 0) + 1);
    f.cards = [...n.keys()].sort(byKind).map((c) => ({ code: c, n: n.get(c), acts: byCode.get(c), group: ["Monsters", "Spells", "Traps", "Extra Deck"][kindRank(c)] }));
    f.empty = `${P.deck.toLocaleString()} cards: every card in the format. Searches and draws come from here; its order is hidden.`;
  }
  const tabs = `<div class="seg ftabs" role="group" aria-label="Pile">${[1, 16, 32, 64].map((l) => `<button type="button" data-tab="${l}" aria-pressed="${l === loc}">${PILES[l]}<b>${count(l).toLocaleString()}</b></button>`).join("")}</div>`;
  const fresh = dlgFor !== `pile:${loc}`;
  setDlg(`pile:${loc}`, fanBody(f, `<header class="fhead"><h2 id="dlgQ">${PILES[loc]}<small>${count(loc).toLocaleString()}</small></h2><span class="h-sp"></span>${tabs}${findBox()}<button type="button" class="iconbtn" id="pileClose" data-cancel="1" aria-label="Close" title="Close (Esc)"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13"/></svg></button></header>`,
    "", lastError ? `<p class="err">${esc(lastError)}</p>` : "", fresh));
  fanFocus(fanCur, false, false);
}
/** Summons check results by [setup, answers]: going back to a step reuses them, and a check still running is shared. */
const summonsCache = new Map<string, Promise<any>>();
function summonsFor(setup: SimSetup, log: LogEntry[]): Promise<any> {
  const key = JSON.stringify([setup, log]);
  let p = summonsCache.get(key);
  if (!p) {
    p = new Promise<any>((res) => fxPost({ op: "summons", setup, log }, res));
    const q = p;
    p.then((r) => { settled.set(q, r); if (r.error) summonsCache.delete(key); });
    summonsCache.set(key, p);
    if (summonsCache.size > 64) summonsCache.delete(summonsCache.keys().next().value!);
  }
  return p;
}
document.addEventListener("contextmenu", (e) => {
  const el = (e.target as HTMLElement).closest("[data-card],[data-pile]") as HTMLElement | null;
  if (!el || !st || show) return;
  e.preventDefault();
  cardMenu(el, e.clientX, e.clientY);
});
menu.addEventListener("keydown", (e) => {
  const items = [...menu.querySelectorAll("[role=menuitem]")] as HTMLElement[]; const i = items.indexOf(document.activeElement as HTMLElement);
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) { e.preventDefault(); items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus(); }
  if (e.key === "Escape") closeMenu();
});

// ---------- popovers ----------
const pop = $("pop");
function openPop(html: string, anchor: HTMLElement, mount?: (el: HTMLElement) => void) {
  pop.innerHTML = html; pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 416))}px`; pop.style.top = `${r.bottom + 6}px`;
  mount?.(pop);
  (pop.querySelector("input,select,button") as HTMLElement | null)?.focus();
}
function closePop() { pop.hidden = true; }
/** confirm(), as the page's own dialog: a frame inside Discord shows no browser question boxes. */
function askYes(title: string, text: string, yes: string): Promise<boolean> {
  return new Promise((done) => {
    const d = document.createElement("dialog");
    d.className = "vid"; d.setAttribute("aria-labelledby", "askT");
    d.innerHTML = `<h2 id="askT">${esc(title)}</h2><p>${esc(text)}</p><div class="row"><button type="button" class="btn" data-a="">Cancel</button><button type="button" class="btn gold" data-a="yes">${esc(yes)}</button></div>`;
    d.addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a]"); e.stopPropagation(); if (b) d.close(b.dataset.a); });
    d.addEventListener("keydown", (e) => e.stopPropagation()); // the page's own shortcuts stay out of it
    d.addEventListener("close", () => { d.remove(); done(d.returnValue === "yes"); });
    document.body.append(d); d.showModal();
  });
}

// format = which game (TCG, OCG…); banlist = the dated list applied within it. Master Duel and Genesys have no list in the data.
const NO_LIST_FORMATS = ["Master Duel", "Genesys"];
const listDate = (b: { format: string; name: string }) => b.name.replace(b.format, "").trim();
const fmtLabel = () => { const b = banlists.find((x) => x.name === banlistName); return b ? `${b.format} – banlist ${listDate(b)}` : "No banlist"; };
function fmtOptions(fmt: string, sel: string) {
  const l = banlists.filter((b) => b.format === fmt);
  return `<option value="">No banlist</option>${l.map((b, i) => `<option value="${esc(b.name)}" ${b.name === sel ? "selected" : ""}>${esc(listDate(b))}${i ? "" : " (latest)"}</option>`).join("")}`;
}
function fmtPop() {
  const cur = banlists.find((b) => b.name === banlistName)?.format ?? "";
  const fmts = [...new Set(banlists.map((b) => b.format))];
  openPop(`<h3>Format</h3><p>The format is the game; the banlist is the dated list applied within it. It caps the copies in your Deck and the cards you can add. Your steps are replayed with it.</p>
    <span class="lbl">Format</span><div class="seg" id="fmtSeg">${fmts.map((f) => `<button type="button" data-fmt="${esc(f)}" aria-pressed="${f === cur}">${esc(f)}</button>`).join("")}${NO_LIST_FORMATS.map((f) => `<button type="button" disabled title="No banlist data for ${f}: the source (Project Ignis LFLists) has none">${f}</button>`).join("")}</div>
    <label for="fmtSel">Banlist</label><select id="fmtSel">${fmtOptions(cur, banlistName)}</select>
    <div class="note">Applied now: ${esc(fmtLabel())}. Master Duel and Genesys (points-based) have no list in the card data yet.</div>
    <div class="row"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn gold" id="fmtApply">Apply</button></div>`, $("fmtBtn"));
}
function deckPop() {
  const s = work.setup, uni = s.main.mode === "universal";
  openPop(`<h3>Deck</h3><p>Where searches and draws come from. Your steps are replayed with it.</p>
    <span class="lbl">Main Deck</span><div class="seg"><button type="button" data-main="universal" aria-pressed="${uni}">Every card</button><button type="button" data-main="list" aria-pressed="${!uni}">My deck list</button></div>
    ${uni && !(s.main as any).refill ? `<div class="warn">This combo uses the older Deck (every copy in it), which makes each step about 3× slower. <button type="button" class="linkish" id="toRefill">Switch to the faster Deck</button> (keeps your steps).</div>` : ""}
    ${uni ? `<span class="lbl">Copies of each card (capped by the format)</span><div class="seg">${[1, 2, 3].map((n) => `<button type="button" data-copies="${n}" aria-pressed="${(s.main as any).copies === n}">${n}</button>`).join("")}</div>`
    : `<label for="ydk">Deck list (.ydk text, or one passcode per line). Its #extra becomes your Extra Deck.</label><textarea id="ydk">${esc((s.main as any).cards.join("\n"))}</textarea>`}
    <span class="lbl">Extra Deck</span><div class="seg"><button type="button" data-extra="list" aria-pressed="${s.extra.mode === "list"}">My list + what my board can summon</button><button type="button" data-extra="all" aria-pressed="${s.extra.mode === "all"}">Every monster (slow)</button></div>
    ${s.extra.mode === "all" ? `<div class="warn">Every Extra Deck monster (one copy each) makes each step take about 2–3 s.</div>`
    : `<div id="cbExtra" style="margin-top:8px"></div><ul class="list">${s.extra.cards.map((c, i) => `<li>${img(c, 26, 38)}<span>${esc(nm(c))}</span><button type="button" data-rmextra="${i}" aria-label="Remove ${esc(nm(c))}">✕</button></li>`).join("")}</ul>
      ${s.extra.cards.length ? "" : `<p class="small muted" style="margin-top:8px">Empty: the Extra Deck menu still offers every monster your board can summon. <button type="button" class="linkish" id="exExtra">Use the example Snake-Eye / Fiendsmith list</button></p>`}`}
    <span class="lbl">Top of your Deck (first = top card)</span><div id="cbTop"></div>
    <ul class="list">${s.top.map((c, i) => `<li>${img(c, 26, 38)}<span>${i + 1}. ${esc(nm(c))}</span><button type="button" data-rmtop="${i}" aria-label="Remove ${esc(nm(c))}">✕</button></li>`).join("")}</ul>
    ${s.top.length ? `<p class="small muted">With cards on top, the Deck is never shuffled.</p>` : ""}
    <div class="row"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn gold" id="deckApply">Apply</button></div>`, $("deckBtn"), (el) => {
    const ex = el.querySelector("#cbExtra") as HTMLElement | null;
    if (ex) combobox(ex, "Add an Extra Deck monster", (r) => (r[3] & EXTRA_T) !== 0, (c) => { (work.setup.extra as any).cards.push(c); deckPop(); });
    combobox(el.querySelector("#cbTop") as HTMLElement, "Put a card on top of your Deck", (r) => !(r[3] & EXTRA_T), (c) => { work.setup.top.push(c); deckPop(); });
  });
}
let oppMode: "field" | "activate" | "hand" = "field";
function oppPop() {
  openPop(`<h3>Opponent card</h3><p>A floodgate stays face-up on their field all turn. A pre-turn card (like Dimension Shifter) is activated before your first action. A card in their hand (like Ash Blossom) is never used: each step shows where the engine would have let them chain it.</p>
    <span class="lbl">How it applies</span><div class="seg"><button type="button" data-oppmode="field" aria-pressed="${oppMode === "field"}">Face-up on their field</button><button type="button" data-oppmode="activate" aria-pressed="${oppMode === "activate"}">Activated before your turn</button><button type="button" data-oppmode="hand" aria-pressed="${oppMode === "hand"}">In their hand</button></div>
    <span class="lbl">Card</span><div id="cbOpp"></div>
    <div class="row"><button type="button" class="btn" data-close>Cancel</button></div>`, $("addOpp"), (el) => {
    combobox(el.querySelector("#cbOpp") as HTMLElement, "Search a card name", () => true, (c) => changeSetup((s) => {
      if (oppMode === "activate") { s.opponent.activate.push(c); return; }
      if (oppMode === "hand") { (s.opponent.hand ??= []).push(c); return; }
      const t = typ(c), F = s.opponent.field;
      if (t & T.MONSTER) { const sq = [0, 1, 2, 3, 4].find((q) => !F.some((p) => p.location === "MZONE" && p.sequence === q)); if (sq != null) F.push({ code: c, location: "MZONE", sequence: sq, position: "ATK" }); }
      else { const sq = t & T.FIELD ? 5 : [0, 1, 2, 3, 4].find((q) => !F.some((p) => p.location === "SZONE" && p.sequence === q)); if (sq != null) { s.opponent.field = F.filter((p) => !(p.location === "SZONE" && p.sequence === sq)); s.opponent.field.push({ code: c, location: "SZONE", sequence: sq, position: "ATK" }); } }
    }, `Adding ${nm(c)} and replaying your steps…`));
  });
}
function savePop() {
  openPop(`<h3>Save as combo</h3><p>Saves your hand, the format, the Deck, the opponent's cards and all ${work.log.length} answers. Open it later to keep going, or go back to any step and try another line.</p>
    <label for="cname">Name</label><input id="cname" type="text" value="${esc(work.name || `Combo ${combos.length + 1}`)}">
    <div class="row"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn gold" id="saveDo">Save combo</button></div>`, $("saveBtn"));
}
function combosPop() {
  openPop(`<h3>My combos</h3><p>Saved in this browser. Opening one replaces what's on the table (save it first to keep it).</p>
    ${combos.length ? `<ul class="list combos">${[...combos].sort((a, b) => b.updated - a.updated).map((c) => `<li><div><b>${esc(c.name)}</b><span>${c.setup.hand.length} in hand · ${c.log.length} answers · ${new Date(c.updated).toLocaleString()}</span></div><button type="button" class="btn" data-open="${c.id}">Open</button><button type="button" data-delcombo="${c.id}" aria-label="Delete ${esc(c.name)}">✕</button></li>`).join("")}</ul>` : `<p class="muted">No combo yet. Play a few steps, then “Save as combo”.</p>`}
    <div class="row"><button type="button" class="btn" id="newCombo">Start from an empty hand</button><button type="button" class="btn" data-close>Close</button></div>`, $("combosBtn"));
}

// ---------- combobox (opponent card, Extra Deck, top of Deck, declare a card) ----------
function combobox(host: HTMLElement, placeholder: string, filter: (r: Row) => boolean, onPick: (c: number) => void) {
  const id = `cb${Math.random().toString(36).slice(2, 7)}`;
  host.classList.add("cb");
  host.innerHTML = `<label class="sr" for="${id}">${esc(placeholder)}</label><input id="${id}" type="text" autocomplete="off" spellcheck="false" placeholder="${esc(placeholder)}" role="combobox" aria-expanded="false" aria-controls="${id}l"><ul id="${id}l" role="listbox" hidden></ul>`;
  const input = host.querySelector("input")!, list = host.querySelector("ul")!;
  let hits: Row[] = [], active = -1;
  const draw = () => {
    const open = document.activeElement === input && input.value.trim().length >= 2;
    list.hidden = !open; input.setAttribute("aria-expanded", String(open));
    if (open) list.innerHTML = hits.length ? hits.map((r, i) => `<li role="option" aria-selected="${i === active}" class="${i === active ? "is-active" : ""}" data-id="${r[0]}">${img(r[0], 22, 32)}<span>${esc(r[9])}</span><span class="meta">${kindOf(r[0])}</span></li>`).join("") : `<li>No card matches</li>`;
  };
  const pick = (c: number) => { input.value = ""; hits = []; draw(); onPick(c); };
  input.addEventListener("input", () => {
    const s = input.value.trim().toLowerCase(), out: Row[] = [];
    if (s.length >= 2) for (const r of rows.values()) { if (!r[1] && !(r[3] & T.TOKEN) && (r[9].toLowerCase().includes(s) || String(r[0]) === s) && filter(r)) { out.push(r); if (out.length > 60) break; } }
    out.sort((a, b) => Number(!a[9].toLowerCase().startsWith(s)) - Number(!b[9].toLowerCase().startsWith(s)) || a[9].length - b[9].length);
    hits = out.slice(0, 10); active = -1; draw();
  });
  input.addEventListener("focus", draw);
  input.addEventListener("blur", () => setTimeout(() => { list.hidden = true; }, 100));
  list.addEventListener("mousedown", (e) => e.preventDefault());
  list.addEventListener("click", (e) => { const li = (e.target as HTMLElement).closest("li[data-id]") as HTMLElement | null; if (li) pick(+li.dataset.id!); });
  input.addEventListener("keydown", (e) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && hits.length) { e.preventDefault(); active = (active + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length; draw(); }
    else if (e.key === "Enter") { e.preventDefault(); const r = hits[Math.max(0, active)]; if (r) pick(r[0]); }
  });
}

// ---------- events ----------
let tt = 0;
function toast(t: string, action?: string, run?: () => void) {
  const el = $("toast");
  el.innerHTML = `<span>${esc(t)}</span>${action ? `<button type="button" id="toastAct">${esc(action)}</button>` : ""}`;
  el.classList.add("on"); el.classList.toggle("act", !!action);
  if (action) (el.querySelector("#toastAct") as HTMLElement).onclick = () => { el.classList.remove("on"); run?.(); };
  clearTimeout(tt); tt = window.setTimeout(() => el.classList.remove("on"), action ? 8000 : 1800);
}

document.addEventListener("click", async (e) => {
  const t = e.target as HTMLElement;
  const b = t.closest("button") as HTMLButtonElement | null;
  if (!t.closest(".menu") && !b?.matches("[data-card],[data-pile]")) closeMenu();
  if (pileLoc != null && !t.closest("#dlg,.menu,[data-pile]")) closePile(); // the backdrop closes the pile viewer
  if (!t.closest(".pop") && !t.closest("#fmtBtn,#deckBtn,#addOpp,#saveBtn,#combosBtn")) closePop();
  if (EMBED && embed.replay && !show) return; // read-only until Show is up
  if (!b || b.disabled) return;
  if (show) {
    if (b.id === "showPlay") showPlay(!show.playing);
    else if (b.id === "showPrev" || b.id === "showNext") await showStep(b.id === "showPrev" ? -1 : 1);
    else if (b.dataset.speed) { showSpeed = +b.dataset.speed; renderShow(); showTick(); }
    else if (b.id === "showExit") { if (embed.replay) embedClose(); else await showEnd(); }
    else if (b.id === "showVideo") showVideo();
    return;
  }
  if (b.id === "showBtn") { await showStart(); return; }
  // a fan card: it becomes the current one; in a pick it is also chosen (its data-pick / data-answer below)
  if (b.classList.contains("fc")) { fanFocus(+b.dataset.i!); if (!fan.pick) return; }
  if (b.dataset.fxtoggle) { const c = +b.dataset.fxtoggle; fxChosen = fxChosen.includes(c) ? fxChosen.filter((x) => x !== c) : [...fxChosen, c]; renderAsk(); return; }
  if (b.id === "fxBack") { fxPicking = -1; fxChosen = []; renderAsk(); return; }
  if (b.id === "fxGoFan") { const f = fx.list?.[fxPicking]; if (f) await pullAndUse(f, fxChosen); return; }
  if (b.dataset.answer) { closeMenu(); await answer(JSON.parse(b.dataset.answer)); return; }
  if (b.id === "pileClose") { closePile(); return; }
  if (b.dataset.tab) { openPile(+b.dataset.tab); return; }
  if (b.dataset.jump) { fanFocus(+b.dataset.jump); return; }
  if (b.dataset.undo) { await undo(); return; }
  if (b.dataset.auto) { await answer({ t: "auto" }); return; }
  if (b.dataset.target) { const z = targets.get(b.dataset.target); if (z) await answer({ t: "places", places: [z] }); return; }
  if (b.dataset.card || b.dataset.pile) { const r = b.getBoundingClientRect(); cardMenu(b, r.right + 6, r.top); return; }
  if (b.dataset.pick != null) { const i = +b.dataset.pick; picks = picks.includes(i) ? picks.filter((x) => x !== i) : [...picks, i]; renderAsk(); return; }
  if (b.id === "confirmPick") { await answer({ t: "indices", indices: picks }); return; }
  if (b.dataset.rmstep != null) { await removeStep(+b.dataset.rmstep); return; }
  if (b.dataset.step != null) { const i = +b.dataset.step; goingForward = i > (st?.steps.length ?? 0) - 1; viewAt = i >= fullSteps.length - 1 ? null : i; await rebuild(viewAt == null ? "Back to the latest step…" : `Going back to step ${groupOf(groups(fullSteps), i)}…`); $("steps").querySelector<HTMLElement>(".cur [data-step]")?.focus({ preventScroll: true }); return; } // focus stays in the list, for ↑ ↓
  if (b.id === "latest") { viewAt = null; goingForward = true; await rebuild("Back to the latest step…"); return; }
  if (b.dataset.add) { await addToHand(+b.dataset.add); return; }
  if (b.dataset.pull) { await pullExtra(+b.dataset.pull); return; }
  // shortcut: effects that pull from the Extra Deck (Spirit Dragon) need the target added by hand; automatic version = replay with every Extra monster on the last entry (~3-6 s) and diff the activations
  if (b.dataset.fx) { const f = fx.list?.[+b.dataset.fx]; if (f) await useFx(f, +b.dataset.fx); return; }
  if (b.dataset.addx) { await pullExtra(+b.dataset.addx, false); return; }
  if (b.dataset.unadd) { closeMenu(); await removeAdded(+b.dataset.unadd); return; }
  if (b.id === "example") { await changeSetup((s) => { s.hand = [...EXAMPLE_HAND]; if (s.extra.mode === "list" && !s.extra.cards.length) s.extra.cards = EXAMPLE_EXTRA.filter((c) => rows.has(c)); }, "Loading the example…"); return; }
  if (b.id === "fToggle") { const open = $("fpanel").hidden; $("fpanel").hidden = !open; b.setAttribute("aria-expanded", String(open)); return; }
  if (b.dataset.f) { setKind(b.dataset.f === "all" ? "" : b.dataset.f as Filter["kind"]); return; }
  if (b.dataset.tg) { const [g, v] = b.dataset.tg.split(":"); setFilter(toggle(flt, g as any, g === "attrs" ? +v : v)); return; }
  if (b.dataset.unf) { const k = b.dataset.unf; setFilter(without(flt, k)); ($("factive").querySelector("button") ?? $("fToggle") as HTMLElement).focus(); return; }
  if (b.id === "fClear") { setFilter(empty()); $("q").focus(); return; }
  if (b.id === "fScope") { scopeAll = !scopeAll; renderSide(); $("fScope").focus(); return; }
  if (b.dataset.rmopp) { const i = +b.dataset.rmopp.slice(1), k = b.dataset.rmopp[0]; await changeSetup((s) => { (k === "f" ? s.opponent.field : k === "h" ? s.opponent.hand! : s.opponent.activate).splice(i, 1); if (!s.opponent.hand?.length) delete s.opponent.hand; }); return; }
  // top bar
  if (b.id === "fmtBtn") return fmtPop();
  if (b.id === "deckBtn") return deckPop();
  if (b.id === "addOpp") return oppPop();
  if (b.id === "saveBtn") return EMBED ? embedSavePop() : savePop();
  if (b.id === "closeBtn") { embedClose(); return; }
  if (b.id === "importBtn") { embed.bridge?.post({ type: "sim:import" }); return; }
  if (b.id === "plansBtn") { embed.bridge?.post({ type: "sim:plans" }); return; }
  if (b.id === "saveEmbed") { await embedSave(); return; }
  if (b.id === "dealHand") { const d = [...embed.main].sort(() => Math.random() - 0.5).slice(0, 5); await changeSetup((s) => { s.hand = d; }, "Drawing 5…"); return; }
  if (b.id === "combosBtn") return combosPop();
  if (b.id === "seedBtn") { await changeSetup((s) => { s.seed = 1 + Math.floor(Math.random() * 99999); }, "New shuffle: replaying your steps…"); return; }
  if (b.id === "undo") { await undo(); return; }
  if (b.id === "stepPrev" || b.id === "stepNext") { await stepBy(b.id === "stepPrev" ? -1 : 1); return; }
  if (b.id === "sideClose" || b.id === "sideOpen") { setSide(b.id === "sideOpen"); return; }
  if (b.id === "autoPos") { ui.autoPos = !ui.autoPos; saveUi(); renderAutoPos(); if (!document.body.classList.contains("busy")) await autoPosition(); return; }
  if (b.id === "toRefill") { await toRefill(); return; }
  if (b.id === "restart") { if (!work.log.length || await askYes("Restart the turn?", `Your ${work.log.length} answers are dropped (cards you added stay in your hand).${EMBED && !embed.host.save ? "" : " Save the combo first to keep them."}`, "Restart")) { work.setup.hand.push(...work.log.flatMap((l) => l.adds ?? [])); if (work.setup.extra.mode === "list") work.setup.extra.cards.push(...work.log.flatMap((l) => l.extra ?? [])); work.log = []; viewAt = null; await rebuild("Restarting…"); } return; }
  // popovers
  if (b.dataset.close != null) { closePop(); return; }
  if (b.dataset.fmt) {
    document.querySelectorAll("#fmtSeg [data-fmt]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    const sel = $("fmtSel") as HTMLSelectElement; sel.innerHTML = fmtOptions(b.dataset.fmt, ""); sel.selectedIndex = 1; return;
  }
  if (b.id === "fmtApply") { banlistName = ($("fmtSel") as HTMLSelectElement).value; await changeSetup(() => {}); return; }
  if (b.dataset.main) { work.setup.main = b.dataset.main === "universal" ? { mode: "universal", copies: 3, region: "TCG", refill: true } : { mode: "list", cards: [] }; deckPop(); return; }
  if (b.dataset.copies) { work.setup.main = { mode: "universal", copies: +b.dataset.copies as 1 | 2 | 3, region: "TCG", refill: true }; deckPop(); return; }
  if (b.dataset.extra) { work.setup.extra = b.dataset.extra === "all" ? { mode: "all" } : { mode: "list", cards: [], fusions: true }; deckPop(); return; }
  if (b.dataset.rmextra) { (work.setup.extra as any).cards.splice(+b.dataset.rmextra, 1); deckPop(); return; }
  if (b.dataset.rmtop) { work.setup.top.splice(+b.dataset.rmtop, 1); deckPop(); return; }
  if (b.id === "exExtra") { work.setup.extra = { mode: "list", cards: EXAMPLE_EXTRA.filter((c) => rows.has(c)), fusions: true }; deckPop(); return; }
  if (b.id === "deckApply") {
    const ydk = document.getElementById("ydk") as HTMLTextAreaElement | null;
    if (ydk) {
      let sec = "main"; const main: number[] = [], extra: number[] = [];
      for (const raw of ydk.value.split(/\r?\n/)) {
        const l = raw.trim(); if (!l) continue;
        if (l.startsWith("#extra")) sec = "extra"; else if (l.startsWith("!side")) sec = "side"; else if (l.startsWith("#main")) sec = "main";
        else if (/^\d+$/.test(l) && rows.has(+l) && sec !== "side") (typ(+l) & EXTRA_T ? extra : main).push(+l);
      }
      work.setup.main = { mode: "list", cards: main };
      if (extra.length) work.setup.extra = { mode: "list", cards: extra };
    }
    await changeSetup(() => {}); return;
  }
  if (b.dataset.oppmode) { oppMode = b.dataset.oppmode as any; oppPop(); return; }
  if (b.id === "saveDo") {
    const name = ($("cname") as HTMLInputElement).value.trim() || `Combo ${combos.length + 1}`;
    const existing = combos.find((c) => c.name === name);
    const copy: Combo = { ...structuredClone(work), id: existing?.id ?? Math.random().toString(36).slice(2, 9), name, updated: Date.now() };
    combos = existing ? combos.map((c) => (c.id === copy.id ? copy : c)) : [...combos, copy];
    work.name = name; save(); closePop(); renderTop(); toast(existing ? "Combo updated" : "Combo saved"); return;
  }
  if (b.dataset.open) { const c = combos.find((x) => x.id === b.dataset.open); if (c) { work = { ...structuredClone(c), id: "work" }; viewAt = null; closePop(); await rebuild(`Opening ${c.name}…`); } return; }
  if (b.dataset.delcombo) { const c = combos.find((x) => x.id === b.dataset.delcombo); if (c && await askYes(`Delete “${c.name}”?`, "This can't be undone.", "Delete")) { combos = combos.filter((x) => x !== c); save(); combosPop(); renderTop(); } return; }
  if (b.id === "newCombo") { work = { id: "work", name: "", setup: { ...newSetup(), extra: work.setup.extra.mode === "list" ? { ...work.setup.extra, fusions: true } : work.setup.extra, main: work.setup.main }, log: [], updated: Date.now() }; viewAt = null; closePop(); await rebuild("Starting from an empty hand…"); return; }
});
document.addEventListener("input", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === "q") renderSide();
  if (/^f(Lv|Atk|Def)[01]$/.test(t.id)) readRanges();
  if (t.id === "fRace") setFilter({ ...flt, races: t.value ? [+t.value] : [] });
  if (t.id === "fArch") {
    const v = t.value.trim().toLowerCase(), a = [...archs.keys()].find((x) => x.toLowerCase() === v);
    if (!v || a) { flt = { ...flt, arch: a ?? "" }; renderSide(); }
  }
  if (t.id === "ff") { const pos = t.selectionStart; fanQ = t.value; fanCode = 0; fanCur = 0; if (pileLoc != null) renderPile(); else renderAsk(); const el = document.getElementById("ff") as HTMLInputElement | null; el?.focus(); el?.setSelectionRange(pos, pos); }
});
document.addEventListener("keydown", (e) => {
  if (document.querySelector("dialog.vid[open]")) return; // the video dialog: its own keys (Esc cancels)
  if (show) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") showEnd();
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") showStep(e.key === "ArrowLeft" ? -1 : 1);
    else if (e.key === " " && !(e.target as HTMLElement).closest?.("button")) showPlay(!show.playing); // on a button, Space presses it
    else return;
    e.preventDefault(); return;
  }
  if (!$("dlgwrap").hidden) { // the question dialog keeps focus: Tab cycles inside it, Esc cancels where the question can be cancelled
    const tg = e.target as HTMLElement, typing = !!tg.closest?.("input,textarea");
    if (document.getElementById("fan") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // the fan: ←/→ riffle (Home/End/PageUp/PageDown on a card), / filters, Enter on a card does its first action, Esc empties the filter first
      const onCard = !!tg.closest?.(".fc"), d = typing ? null : ({ ArrowRight: 1, ArrowLeft: -1, ...(onCard ? { Home: -1e4, End: 1e4, PageDown: 8, PageUp: -8 } : {}) } as Record<string, number>)[e.key];
      if (d != null) { e.preventDefault(); fanFocus(fanCur + d); return; }
      if (e.key === "/" && !typing) { e.preventDefault(); const f = document.getElementById("ff") as HTMLInputElement | null; f?.focus(); f?.select(); return; }
      // Enter on a card runs its first action; for equal choices (options) it only moves to them
      if (e.key === "Enter" && onCard && !fan.pick) { e.preventDefault(); const a = $("dlg").querySelector<HTMLElement>(".facts .btn"); if (fanSeq[fanCur]?.even) a?.focus(); else a?.click(); return; }
      if (e.key === "Enter" && tg.id === "ff") { e.preventDefault(); fanFocus(fanCur); return; }
      if (e.key === "Escape" && tg.id === "ff" && (tg as HTMLInputElement).value) { e.preventDefault(); fanQ = ""; fanCode = 0; if (pileLoc != null) renderPile(); else renderAsk(); return; }
    }
    const fs = dlgFocusables(), i = fs.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Tab" && fs.length) { e.preventDefault(); fs[(i + (e.shiftKey ? -1 : 1) + fs.length) % fs.length].focus(); return; }
    if (e.key === "Escape") { ($("dlg").querySelector("[data-cancel]") as HTMLButtonElement | null)?.click(); return; }
  }
  if (e.key === "Escape") { if ((e.target as HTMLElement).closest?.(".side") && menu.hidden && pop.hidden) { setSide(false); return; } if (!menu.hidden) closeMenu(); else closePile(); closePop(); }
  if ((e.ctrlKey || e.metaKey) && e.key === "z" && !(e.target as HTMLElement).closest("input,textarea") && !document.body.classList.contains("busy")) { e.preventDefault(); undo(); }

  // ← → anywhere outside the editing tools; ↑ ↓ too while focus is in the steps list, and focus stays on the current step
  const inSteps = !!(e.target as HTMLElement).closest?.(".steps"), d = ({ ArrowLeft: -1, ArrowRight: 1, ...(inSteps ? { ArrowUp: -1, ArrowDown: 1 } : {}) } as Record<string, number>)[e.key];
  if (d && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && menu.hidden && pop.hidden && pileLoc == null && !(e.target as HTMLElement).closest?.("input,textarea,select,[role=dialog],.ask,.seg,.side")) {
    e.preventDefault();
    stepBy(d).then(() => { if (inSteps) $("steps").querySelector<HTMLElement>(".cur [data-step]")?.focus({ preventScroll: true }); });
  }
});

// riffle: the pointer moving across the fan moves the big card; a mouse wheel scrolls the fan sideways
document.addEventListener("mouseover", (e) => { const b = (e.target as HTMLElement).closest?.(".fc") as HTMLElement | null; if (b && +b.dataset.i! !== fanCur) fanFocus(+b.dataset.i!, false); });
document.addEventListener("wheel", (e) => { const f = (e.target as HTMLElement).closest?.(".fan") as HTMLElement | null; if (f && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { f.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });

// ---------- preview: hover (or focus) a card to read it ----------
const peek = $("peek");
let peekT = 0;
const codeOf = (el: HTMLElement) => +(el.dataset.code ?? 0) || (el.dataset.card ? cardAt(el.dataset.card)?.code ?? 0 : 0);
function showPeek(el: HTMLElement) {
  const code = codeOf(el), r = rows.get(code);
  if (!code || !r) return hidePeek();
  const t = typ(code), lv = r[6] & 0xff;
  const stats = t & T.MONSTER ? `${t & T.LINK ? `Link-${lv}` : t & T.XYZ ? `Rank ${lv}` : `Level ${lv}`} · ATK ${r[4] < 0 ? "?" : r[4]}${t & T.LINK ? "" : ` / DEF ${r[5] < 0 ? "?" : r[5]}`}` : kindOf(code);
  const neg = el.dataset.card ? negated(cardAt(el.dataset.card)) : false, text = texts[code]?.[0] ?? "", pk = `${code}${neg ? "n" : ""}`;
  if (peek.dataset.pk !== pk) {
    peek.innerHTML = `<img src="${big(code)}" alt="" width="168" height="245"><div><b>${esc(nm(code))}</b><small>${esc(kindOf(code))} · ${esc(stats)}</small>${neg ? `<span class="negt">Effects negated</span>` : ""}<p>${esc(text)}</p></div>`;
    peek.dataset.pk = pk;
    peek.classList.toggle("long", text.length > 420); // wider, so long texts show whole instead of a tall narrow column
    (peek.querySelector("p") as HTMLElement).scrollTop = 0;
  }
  peek.hidden = false;
  // beside the card, on the side with room; never over it
  // a long text goes wide: above or below the card when no side has room; with no room there either, back to narrow
  // beside it, where the text scrolls
  const a = el.getBoundingClientRect();
  for (;;) {
    const w = peek.offsetWidth, h = peek.offsetHeight, right = a.right + 12 + w < innerWidth, left = a.left - 12 - w >= 8;
    if (right || left) { peek.style.left = `${right ? a.right + 12 : a.left - 12 - w}px`; peek.style.top = `${Math.max(8, Math.min(a.top, innerHeight - h - 8))}px`; return; }
    const y = a.top - 12 - h >= 8 ? a.top - 12 - h : a.bottom + 12 + h <= innerHeight ? a.bottom + 12 : null;
    if (y != null || !peek.classList.contains("long")) {
      peek.style.left = `${Math.max(8, Math.min(a.left + a.width / 2 - w / 2, innerWidth - w - 8))}px`; peek.style.top = `${y ?? Math.max(8, innerHeight - h - 8)}px`; return;
    }
    peek.classList.remove("long"); delete peek.dataset.pk; // narrow for this card; rebuilt (wide) next time
  }
}
function hidePeek() { clearTimeout(peekT); peek.hidden = true; }
const hoverable = matchMedia("(hover: hover)");
document.addEventListener("mouseover", (e) => {
  if (!hoverable.matches) return;
  clearTimeout(peekT);
  if (peek.contains(e.target as Node)) return; // stays open under the pointer, so a long text can be scrolled
  const el = (e.target as HTMLElement).closest("[data-code],[data-card]") as HTMLElement | null;
  if (!el) { peekT = window.setTimeout(hidePeek, 160); return; }
  peekT = window.setTimeout(() => showPeek(el), peek.hidden ? 280 : 40);
});
document.addEventListener("focusin", (e) => { const el = (e.target as HTMLElement).closest?.("[data-code],[data-card]") as HTMLElement | null; if (el && el.matches(":focus-visible")) showPeek(el); else hidePeek(); });
for (const ev of ["mousedown", "contextmenu", "scroll", "keydown"]) document.addEventListener(ev, (e) => { if (!(e.type === "keydown" && (e as KeyboardEvent).key === "Tab") && !peek.contains(e.target as Node)) hidePeek(); }, true);
// the wheel over the hovered card scrolls a long text in the preview instead of the page under it
document.addEventListener("wheel", (e) => {
  const p = peek.querySelector("p");
  if (peek.hidden || !p || p.scrollHeight <= p.clientHeight || peek.contains(e.target as Node) || !(e.target as HTMLElement).closest?.("[data-code],[data-card]")) return;
  p.scrollTop += e.deltaY; e.preventDefault();
}, { passive: false });

// tokens (and a few new cards) have no image: show their name on a plain card instead of a broken image
document.addEventListener("error", (e) => {
  const t = e.target as HTMLElement;
  if (t.tagName !== "IMG" || t.classList.contains("peek-img")) return;
  const host = t.closest("[data-code],[data-fc]") as HTMLElement | null, code = +(host?.dataset.code ?? host?.dataset.fc ?? 0);
  const ph = document.createElement("span"); ph.className = "noart"; ph.textContent = code ? nm(code) : "";
  t.replaceWith(ph);
}, true);

// ---------- embedded in NoBinder (embed.html, contract: docs/INTEGRATION.md) ----------
const embed = {
  bridge: null as Bridge | null, region: "TCG" as "TCG" | "OCG", name: "", main: [] as number[], extra: [] as number[],
  free: false, ownSetup: false, replay: false, baseline: "", dirty: false, opening: null as any, ready: false, saving: "", sent: "",
  host: hostOptions({}),
  loaded() { this.ready = true; if (this.opening) { const m = this.opening; this.opening = null; embedOpen(m); } },
};
const SIDE_FOOT = $("sideFoot").innerHTML;
const snap = () => JSON.stringify([work.setup, work.log]);
function embedDirty() {
  if (!embed.baseline) return;
  const d = snap() !== embed.baseline;
  if (d !== embed.dirty) { embed.dirty = d; embed.bridge?.post({ type: "sim:dirty", dirty: d }); }
}
function embedFail(code: string, message: string) { if (EMBED) { console.warn(`[engine] ${code}: ${message}`); embed.bridge?.post({ type: "sim:error", code, message }); lastError = message; render(); } }
function embedClose() { embed.bridge?.post({ type: "sim:close" }); }
function embedStart() {
  const allowed = parseOrigins(import.meta.env.VITE_ALLOWED_ORIGINS, "http://localhost:5173,http://localhost:5176");
  embed.bridge = connect(allowed, (m) => {
    if (m.type === "sim:open") { if (embed.ready) embedOpen(m); else embed.opening = m; }
    else if (m.type === "sim:saved" && m.requestId === embed.saving) {
      embed.saving = "";
      if (m.ok) { embed.baseline = embed.sent; embedDirty(); closePop(); toast("Combo saved"); }
      else { const e = document.getElementById("saveErr"); if (e) e.textContent = String(m.message ?? "NoBinder couldn't save the combo."); else toast(String(m.message ?? "Not saved")); const sb = document.getElementById("saveEmbed") as HTMLButtonElement | null; if (sb) sb.disabled = false; }
    }
  });
  if (!embed.bridge) { lastError = "This page runs inside NoBinder's deck builder."; return; }
  // where a new tab is not ours to open (a Discord activity), the host opens the Source link
  document.querySelector("[data-source-link]")?.addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).closest("a");
    if (a && embed.host.offers.includes("links")) { e.preventDefault(); embed.bridge?.post({ type: "sim:link", url: a.href }); }
  });
  embed.bridge.post({ type: "sim:ready" });
  embed.bridge.post({ type: "sim:loading", phase: "engine", pct: 0 });
}
const ids = (x: unknown) => (Array.isArray(x) ? x.filter((c) => Number.isInteger(c) && c > 0) : []) as number[];
async function embedOpen(m: any) {
  const only = m.cards === "deck", free = m.mode === "free" && !only;
  const deck = free ? { main: [], extra: [] } : { main: ids(m.deck?.main), extra: ids(m.deck?.extra) };
  const unknown = [...new Set([...deck.main, ...deck.extra].filter((c) => !rows.has(c)))];
  if (unknown.length) { embedFail("UNKNOWN_CARD", `The engine has no data for card(s) ${unknown.join(", ")}.`); return; }
  if (show) { show = null; document.body.classList.remove("showing"); $("showbar").hidden = true; }
  embed.region = m.format?.region === "OCG" ? "OCG" : "TCG"; embed.name = String(m.name ?? "");
  embed.ownSetup = !free && m.combo?.free === true;
  embed.main = deck.main; embed.extra = deck.extra; embed.free = free; embed.replay = m.mode === "replay";
  document.body.classList.toggle("free", free); embed.baseline = ""; embed.dirty = false;
  document.body.classList.toggle("replay", embed.replay);
  $("showExit").textContent = embed.replay ? "Close" : "Exit";
  const cards = m.format?.banlist && typeof m.format.banlist === "object" ? m.format.banlist as Record<string, number> : null;
  const c = m.combo && typeof m.combo === "object" && m.combo.setup ? m.combo : null;
  // a combo made in free mode keeps its own deck and banlist wherever it is opened: its steps were made on them
  const own = free || c?.free === true;
  if (own) { banlists = allBanlists; banlistName = c?.free && typeof c.banlist === "string" && allBanlists.some((b) => b.name === c.banlist) ? c.banlist : defaultBanlist; }
  else if (!cards && embed.region === "TCG") { banlists = allBanlists; banlistName = defaultBanlist; } // the host sent no list: the newest one here
  else { banlists = cards ? [{ format: embed.region, name: `${embed.region} (NoBinder)`, cards }] : []; banlistName = cards ? banlists[0].name : ""; }
  const setup: SimSetup = c ? structuredClone(c.setup) : { ...newSetup(), hand: [] };
  // the deck is NoBinder's: the combo replays on the deck as it is now (Extra Deck monsters the combo brought in stay)
  let pulled: number[] = [];
  if (!own) {
    setup.main = { mode: "list", cards: [...deck.main] };
    pulled = setup.extra.mode === "list" ? setup.extra.cards.filter((x) => !deck.extra.includes(x)) : [];
    setup.extra = { mode: "list", cards: [...deck.extra, ...pulled], fusions: false };
  }
  const log: LogEntry[] = c && Array.isArray(c.log) ? structuredClone(c.log) : [];
  // a combo that uses more than the deck still plays, it just can't be edited
  const beyond = only && (own || pulled.length > 0 || !!deckOnlyProblem({ ...setup, deckOnly: true }, log));
  setup.deckOnly = only && !beyond;
  if (beyond) { embed.replay = true; document.body.classList.add("replay"); $("showExit").textContent = "Close"; }
  document.body.classList.toggle("deckonly", only);
  embed.host = hostOptions(m);
  $("importBtn").hidden = !embed.host.offers.includes("import");
  $("saveBtn").hidden = !embed.host.save; $("showVideo").hidden = !embed.host.video;
  $("sideFoot").innerHTML = !only ? SIDE_FOOT : `A card you add joins your opening hand. Every card comes with the No Binder plan.${embed.host.offers.includes("plans") ? ` <button type="button" class="linkish" id="plansBtn">See plans</button>` : ""}`;
  work = { id: "work", name: c ? String(c.name ?? m.name ?? "") : "", setup, log, updated: Date.now() };
  viewAt = null; st = null; fullSteps = [];
  embed.bridge?.post({ type: "sim:loading", phase: "deck", pct: 50 });
  await rebuild(c ? `Replaying ${work.name || "the combo"}…` : "Building the duel…");
  if (!st) { embedFail("ENGINE", lastError || "The engine failed to start."); return; }
  embed.baseline = snap(); embed.bridge?.post({ type: "sim:loading", phase: "deck", pct: 100 });
  if (embed.replay) { await showStart(); showPlay(false); }
  if (beyond) toast("This combo uses cards from outside your deck, so it opens in replay.");
}
/** The Combo NoBinder stores: the engine's own setup and log (replayed on open), plus a readable summary of the end board. */
async function embedCombo(name: string) {
  if (viewAt != null) { viewAt = null; await rebuild("Going to the latest step…"); }
  const steps = fullSteps.length ? fullSteps : st.steps, gs = groups(steps), P = st.board.players[0], o = work.setup.opponent;
  const out: ComboStep[] = gs.slice(1).map((g) => { const l = answerLabel(steps[g.start]); return { card: l.card ?? null, act: actOf(steps.slice(g.start, g.end + 1)), text: l.text }; });
  return {
    ...(embed.free || embed.ownSetup ? { free: true, banlist: banlistName } : {}),
    engine: "ocgcore", name, setup: structuredClone(work.setup), log: structuredClone(work.log), hand: [...work.setup.hand], steps: out,
    board: zonesOf(P), gy: P.grave.map((c: any) => c.code), banished: P.banished.map((c: any) => c.code), versus: [...o.field.map((p) => p.code), ...o.activate],
  };
}
/** Copies the combo uses beyond the deck: [code, copies, is it an Extra Deck monster]. */
function embedOutside(): [number, number, boolean][] {
  const extraIn = [...(work.setup.extra.mode === "list" ? work.setup.extra.cards : []), ...work.log.flatMap((l) => l.extra ?? [])];
  const out = [...outsideCards(addedCodes(), embed.main), ...outsideCards(extraIn, embed.extra)], n = new Map<number, number>();
  for (const c of out) n.set(c, (n.get(c) ?? 0) + 1);
  return [...n].map(([c, k]) => [c, k, !!(typ(c) & EXTRA_T)]);
}
function embedSavePop() {
  const outside = embed.free || embed.ownSetup || !embed.host.adds ? [] : embedOutside();
  openPop(`<h3>Save combo</h3><p>Saves your hand${work.setup.deckOnly ? "" : ", the opponent's cards"} and all ${work.log.length} answers ${embed.free ? "to one of your decks in NoBinder: you pick the deck next" : "to this deck in NoBinder"}.</p>
    <label for="cname">Name</label><input id="cname" type="text" value="${esc(work.name || embed.name || "Combo")}">
    ${outside.length ? `<span class="lbl">Cards from outside your deck</span><p class="small muted">Tick the ones to add to your deck list.</p><ul class="savepick">${outside.map(([c, k, x]) => `<li><label><input type="checkbox" data-addcard="${c}" data-n="${k}">${img(c, 22, 32)}<span>${esc(nm(c))}${k > 1 ? ` ×${k}` : ""}</span></label><span class="small muted">+ ${x ? "Extra" : "Main"}</span></li>`).join("")}</ul>` : ""}
    <p class="err" id="saveErr" role="alert"></p>
    <div class="row"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn gold" id="saveEmbed">Save combo</button></div>`, $("saveBtn"));
}
async function embedSave() {
  if (!embed.bridge || embed.saving) return;
  const name = ($("cname") as HTMLInputElement).value.trim() || embed.name || "Combo";
  const adds = [...document.querySelectorAll<HTMLInputElement>("[data-addcard]:checked")].flatMap((x) => Array(+x.dataset.n!).fill(+x.dataset.addcard!));
  ($("saveEmbed") as HTMLButtonElement).disabled = true;
  work.name = name;
  const combo = await embedCombo(name);
  embed.sent = snap(); // steps made while NoBinder saves are not in it
  embed.saving = `save-${Date.now().toString(36)}`;
  embed.bridge.post({ type: "sim:save", requestId: embed.saving, combo, adds });
}

// ---------- boot ----------
(async () => {
  busy("Loading cards…");
  if (EMBED) embedStart();
  let r: unknown, t: any, bl: any;
  try {
    [r, t, bl] = await Promise.all([fetch("data/cards.json").then((x) => x.json()), fetch("data/texts.json").then((x) => x.json()), fetch("data/banlists.json").then((x) => (x.ok ? x.json() : [])).catch(() => [])]);
  } catch (e) { embedFail("DATA", `Card data failed to load: ${e}`); throw e; }
  rows = new Map((r as Row[]).map((x) => [x[0], x])); texts = t; banlists = bl; allBanlists = bl; defaultBanlist = banlistName;
  archs = archIndex(await fetch("data/setnames.json").then((x) => (x.ok ? x.json() : {})).catch(() => ({})));
  buildFilterPanel(); syncFilterPanel();
  if (EMBED) { setSide(ui.side, false); renderAutoPos(); embed.loaded(); return; }
  load();
  setSide(ui.side, false); renderAutoPos();
  if (banlistName && !banlists.some((b) => b.name === banlistName)) banlistName = banlists[0]?.name ?? "";
  // combos from before keep their Extra Deck: adding Fusion Monsters changes what cards can do (Mausoleum's GY effect) and would cut their steps
  render();
  await rebuild("Building the duel…");
})();
