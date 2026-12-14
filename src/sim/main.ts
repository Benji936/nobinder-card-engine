// Combo simulator POC: setup → play (every prompt answered by the user) → lines. The engine runs in sim.worker.ts.
// The response log is the source of truth (localStorage); the worker's duel is a cache rebuilt by replay.
import type { Answer, Prompt, SimSetup, Placed } from "../engine/session.ts";

type Row = [number, number, number[], number, number, number, number, number, number, string, number];
type LogEntry = { answer: Answer; sig: string };
interface Line { id: string; name: string; parent: string | null; forkAt: number | null; setup: SimSetup; log: LogEntry[]; summary?: Summary; updated: number }
interface Summary { steps: number; ended: boolean; monsters: number[]; spells: number[]; hand: number[]; grave: number[]; banished: number[] }

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const thumb = (id: number) => `https://images.ygoprodeck.com/images/cards_small/${id}.jpg`;

// ---------- data ----------
let rows = new Map<number, Row>();
let texts: Record<string, string[]> = {};
let banlists: { name: string; cards: Record<string, number> }[] = [];
const TYPE = { MONSTER: 0x1, SPELL: 0x2, TRAP: 0x4, FUSION: 0x40, SYNCHRO: 0x2000, TOKEN: 0x4000, XYZ: 0x800000, LINK: 0x4000000, FIELD: 0x80000 };
const EXTRA_T = TYPE.FUSION | TYPE.SYNCHRO | TYPE.XYZ | TYPE.LINK;
const nm = (c: number) => rows.get(c)?.[9] ?? `#${c}`;
const typ = (c: number) => rows.get(c)?.[3] ?? 0;
const isExtra = (c: number) => (typ(c) & EXTRA_T) !== 0;
const img = (c: number | null, cls = "cardimg") => c ? `<img class="${cls}" src="${thumb(c)}" alt="${esc(nm(c))}" loading="lazy" width="59" height="86">` : `<span class="${cls} facedown" role="img" aria-label="Face-down card"></span>`;
/** Effect description id (EDOPro: code << 20 | n) → the card's own string, from texts.json. Small ids are system strings. */
function desc(d: number | null | undefined): string {
  if (!d) return "";
  if (d < 2 ** 20) return SYS[d] ?? "";
  const code = Math.floor(d / 2 ** 20), n = d % 2 ** 20;
  const t = texts[code];
  if (t?.[n + 1]) return t[n + 1];
  if (rows.has(code)) return `${nm(code)}: effect ${n + 1}`;
  return SYS[d] ?? `Option ${d}`;
}
// A few system strings (strings.conf) the engine uses as descriptions or select hints.
const SYS: Record<number, string> = {
  500: "Choose the monster(s) to Tribute", 501: "Choose the card(s) to discard", 502: "Choose the card(s) to destroy", 503: "Choose the card(s) to banish",
  504: "Choose the card(s) to send to the GY", 505: "Choose the card(s) to return to the hand", 506: "Choose the card(s) to add to your hand", 507: "Choose the card(s) to return to the Deck",
  508: "Choose the monster to Normal Summon", 509: "Choose the monster(s) to Special Summon", 510: "Choose the card(s) to Set", 511: "Choose the Fusion Material(s)",
  512: "Choose the Synchro Material(s)", 513: "Choose the Xyz Material(s)", 515: "Choose a face-up card", 516: "Choose a face-down card", 518: "Choose the card to equip",
  519: "Choose the material(s) to detach", 520: "Choose the card(s) to change position", 521: "Choose the card(s) to change to face-up", 522: "Choose the card(s) to change to face-down",
  526: "Choose the card(s) to confirm", 527: "Choose the card(s) to place on the field", 528: "Choose a zone", 529: "Choose your card(s)", 530: "Choose your opponent's card(s)",
  531: "Choose the monster(s) to Tribute", 533: "Choose the Link Material(s)", 549: "Choose the target", 550: "Choose the effect to activate", 551: "Choose the target(s)",
  553: "Choose the card(s) for the cost", 555: "Choose the effect", 560: "Choose a card", 569: "Choose the location", 570: "Choose the card(s) to negate", 571: "Choose a monster",
  574: "Choose the monster(s) to destroy", 575: "Choose the card(s) to return to the Extra Deck", 578: "Choose the card(s) to attach as material", 579: "Choose the card(s) to return to the GY",
  200: "Activate its effect here?", 203: "Start a chain?", 210: "Keep choosing?", 218: "Pay LP instead?", 221: "Activate its trigger effect?", 222: "Activate its effect?",
  30: "Do you want to use this effect?", 31: "Do you want to activate it?", 93: "Do you want to continue?", 94: "Activate it now?", 1150: "Activate", 1151: "Normal Summon",
  1152: "Special Summon", 1153: "Set", 1154: "Change position", 1160: "Activate as Pendulum Scale",
};
const hintTitle = (h: number | null) => (h == null ? "" : h >= 2 ** 20 ? desc(h) : SYS[h] ?? (rows.has(h) ? `Choose for ${nm(h)}` : ""));
const LOC: Record<number, string> = { 1: "Deck", 2: "hand", 4: "Monster Zone", 8: "Spell & Trap Zone", 16: "GY", 32: "banished", 64: "Extra Deck", 128: "material", 256: "Field Zone", 512: "Pendulum Zone" };
const zoneName = (c: { controller: number; location: number; sequence: number }) => {
  const own = c.controller === 1 ? "their " : "";
  if (c.location === 4) return own + (c.sequence >= 5 ? "Extra Monster Zone" : `Monster Zone ${c.sequence + 1}`);
  if (c.location === 8) return own + (c.sequence === 5 ? "Field Zone" : `Spell & Trap Zone ${c.sequence + 1}`);
  return own + (LOC[c.location] ?? `zone ${c.location}`);
};
const PHASE: Record<number, string> = { 1: "Draw Phase", 2: "Standby Phase", 4: "Main Phase 1", 8: "Battle Phase", 0x100: "Main Phase 2", 0x200: "End Phase" };

// ---------- state ----------
const STORE = "nbsim.v1";
const EXAMPLE: SimSetup = {
  seed: 1, hand: [9674034, 80845034, 60764609, 24224830, 89023486], field: [], grave: [], banished: [],
  opponent: { field: [], activate: [] }, main: { mode: "universal", copies: 3 },
  extra: { mode: "list", cards: [58071334, 2463794, 49867899, 46640168, 82135803, 2772337, 65741786, 29301450, 86066372] },
  banlist: null, top: [],
};
let banlistName = "2026.10 TCG";
let setup: SimSetup = structuredClone(EXAMPLE);
let lines: Line[] = [];
let cur: Line | null = null;
let st: any = null; // last worker state
let selected: string | null = null; // selected card key on the mat (idle prompt)
let picks: number[] = []; // SELECT_CARD/SUM/TRIBUTE choices
let placeSel: any[] = [];
let lastError = "";
let curTargets = new Map<string, any>();
let pendingNote = "";

function save() { localStorage.setItem(STORE, JSON.stringify({ setup, banlistName, lines, cur: cur?.id ?? null })); }
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? "null");
    if (s) { setup = s.setup ?? setup; banlistName = s.banlistName ?? banlistName; lines = s.lines ?? []; cur = lines.find((l) => l.id === s.cur) ?? null; }
  } catch { /* fresh start */ }
}

// ---------- worker ----------
let worker: Worker;
let seq = 0;
const waiting = new Map<number, (m: any) => void>();
function spawn() {
  worker = new Worker(new URL("./sim.worker.ts", import.meta.url), { type: "module" });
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
function busy(text: string | null) { const b = $("busy"); b.hidden = !text; b.textContent = text ?? ""; }

function effectiveSetup(s: SimSetup): SimSetup {
  const bl = banlists.find((b) => b.name === banlistName);
  return { ...s, banlist: bl ? bl.cards : null };
}

/** Rebuild the line's duel from its log. */
async function replayLine(line: Line) {
  busy(`Rebuilding the duel (${line.log.length} steps)…`);
  const r = await call({ op: "replay", setup: effectiveSetup(line.setup), log: line.log });
  busy(null);
  if (r.error) { lastError = r.error === "TIMEOUT" ? "The engine did not answer in time and was restarted." : r.error; st = null; render(); return; }
  st = r.state; lastError = "";
  if (st.diverged) pendingNote = `This line diverged at step ${st.diverged.at + 1}: the engine now asks something else there. Play continues from that point.`;
  line.log = st.log; summarize(line); save(); render();
}

async function answer(a: Answer) {
  if (!cur) return;
  busy("The engine is working…");
  const r = await call({ op: "answer", answer: a });
  busy(null);
  selected = null; picks = []; placeSel = [];
  if (r.error) {
    lastError = r.error === "TIMEOUT" ? "That step did not finish in time (the engine may loop on this card). It was rolled back." : `Engine error: ${r.error}`;
    await replayLine(cur); lastError ||= ""; return;
  }
  st = r.state;
  lastError = r.ok ? "" : "The engine refused that answer. Choose again.";
  cur.log = st.log; cur.updated = Date.now(); summarize(cur); save(); render();
}

function summarize(line: Line) {
  if (!st) return;
  const p0 = st.board.players[0];
  line.summary = {
    steps: st.log.length, ended: st.ended,
    monsters: p0.monsters.filter(Boolean).map((c: any) => c.code), spells: p0.spells.filter(Boolean).map((c: any) => c.code),
    hand: p0.hand.map((c: any) => c.code), grave: p0.grave.map((c: any) => c.code), banished: p0.banished.map((c: any) => c.code),
  };
}

async function startLine(from: Line | null, forkAt: number | null) {
  const id = Math.random().toString(36).slice(2, 9);
  const line: Line = from
    ? { id, name: `Line ${lines.length + 1}`, parent: from.id, forkAt, setup: from.setup, log: from.log.slice(0, forkAt ?? from.log.length), updated: Date.now() }
    : { id, name: "Main line", parent: null, forkAt: null, setup: structuredClone(setup), log: [], updated: Date.now() };
  lines.push(line); cur = line; save();
  go("play");
  await replayLine(line);
}

// ---------- combobox ----------
type Filter = (r: Row) => boolean;
const notToken: Filter = (r) => !(r[3] & TYPE.TOKEN) && !r[1];
function combobox(host: HTMLElement, placeholder: string, filter: Filter, onPick: (c: number) => void) {
  const id = `cb${Math.random().toString(36).slice(2, 7)}`;
  host.innerHTML = `<div class="search"><label class="sr-only" for="${id}">${esc(placeholder)}</label>
    <input id="${id}" type="text" autocomplete="off" spellcheck="false" placeholder="${esc(placeholder)}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}l">
    <ul id="${id}l" class="pick" role="listbox" hidden></ul></div>`;
  const input = host.querySelector("input")!, list = host.querySelector("ul")!;
  let hits: Row[] = [], active = -1;
  const draw = () => {
    const open = document.activeElement === input && input.value.trim().length >= 2;
    list.hidden = !open; input.setAttribute("aria-expanded", String(open));
    if (!open) return;
    list.innerHTML = hits.length ? hits.map((r, i) => `<li id="${id}-${i}" role="option" aria-selected="${i === active}" class="${i === active ? "is-active" : ""}" data-id="${r[0]}">
      <img src="${thumb(r[0])}" alt="" loading="lazy" width="29" height="42"><span>${esc(r[9])}</span><span class="meta">${r[3] & TYPE.MONSTER ? (r[3] & EXTRA_T ? "Extra" : "Monster") : r[3] & TYPE.SPELL ? "Spell" : "Trap"}</span></li>`).join("")
      : `<li class="none" role="presentation">No card matches</li>`;
  };
  const pick = (c: number) => { input.value = ""; hits = []; draw(); onPick(c); };
  input.addEventListener("input", () => {
    const s = input.value.trim().toLowerCase();
    const out: Row[] = [];
    if (s.length >= 2) for (const r of rows.values()) { if ((r[9].toLowerCase().includes(s) || String(r[0]) === s) && filter(r)) { out.push(r); if (out.length > 40) break; } }
    out.sort((a, b) => Number(!a[9].toLowerCase().startsWith(s)) - Number(!b[9].toLowerCase().startsWith(s)) || a[9].length - b[9].length);
    hits = out.slice(0, 10); active = -1; draw();
  });
  input.addEventListener("focus", draw);
  input.addEventListener("blur", () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); });
  list.addEventListener("mousedown", (e) => e.preventDefault());
  list.addEventListener("click", (e) => { const li = (e.target as HTMLElement).closest("li[data-id]") as HTMLElement | null; if (li) pick(+li.dataset.id!); });
  input.addEventListener("keydown", (e) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && hits.length) { e.preventDefault(); active = (active + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length; draw(); }
    else if (e.key === "Enter") { e.preventDefault(); const r = hits[active >= 0 ? active : 0]; if (r) pick(r[0]); }
    else if (e.key === "Escape") { input.value = ""; hits = []; draw(); }
  });
}

// ---------- views ----------
let view: "setup" | "play" | "lines" = "setup";
function go(v: typeof view) { view = v; location.hash = v; render(); }
window.addEventListener("hashchange", () => { const v = location.hash.slice(1) as typeof view; if (v !== view && ["setup", "play", "lines"].includes(v)) { view = v; render(); } });

function render() {
  for (const v of ["setup", "play", "lines"]) $(`v-${v}`).classList.toggle("on", v === view);
  document.querySelectorAll("#nav a").forEach((a) => (a as HTMLElement).dataset.view === view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  $("undo").hidden = !(view === "play" && cur && cur.log.length);
  $("lineName").innerHTML = cur && view !== "setup" ? `<b>${esc(cur.name)}</b> <span class="muted">step ${cur.log.length}${st?.timing ? ` · last step ${(st.timing.lastStepMs / 1000).toFixed(1)} s` : ""}</span>` : "";
  if (view === "setup") renderSetup();
  else if (view === "play") renderPlay();
  else renderLines();
}

// ---------- setup ----------
const MAT: ([string, "MZONE" | "SZONE", number] | null | string)[][] = [
  [null, null, ["EMZ L", "MZONE", 5], null, ["EMZ R", "MZONE", 6], null, null],
  [["Field", "SZONE", 5], ["M1", "MZONE", 0], ["M2", "MZONE", 1], ["M3", "MZONE", 2], ["M4", "MZONE", 3], ["M5", "MZONE", 4], "GY"],
  ["Extra", ["S1", "SZONE", 0], ["S2", "SZONE", 1], ["S3", "SZONE", 2], ["S4", "SZONE", 3], ["S5", "SZONE", 4], "Deck"],
];
let placing: { location: "MZONE" | "SZONE"; sequence: number } | null = null;
let placePos: Placed["position"] = "ATK";
const limitOf = (c: number) => { const bl = banlists.find((b) => b.name === banlistName); if (!bl) return 3; const a = rows.get(c)?.[1] || c; return bl.cards[String(c)] ?? bl.cards[String(a)] ?? 3; };

function renderSetup() {
  const s = setup;
  const used = new Map<number, number>();
  for (const c of [...s.hand, ...s.field.map((p) => p.code), ...s.grave, ...s.banished]) used.set(c, (used.get(c) ?? 0) + 1);
  const over = (c: number) => (used.get(c) ?? 0) > limitOf(c);
  const listCards = (arr: number[], kind: string) => arr.map((c, i) => `<li>${img(c)}<span class="cap">${esc(nm(c))}</span>${over(c) ? `<span class="pill warn warn-b" title="More copies than ${esc(banlistName)} allows">Over the limit</span>` : ""}<button type="button" class="rm" data-rm="${kind}" data-i="${i}" aria-label="Remove ${esc(nm(c))}">✕</button></li>`).join("");
  const occupied = (loc: string, sq: number) => s.field.find((p) => p.location === loc && p.sequence === sq);
  const mainList = s.main.mode === "list";
  $("v-setup").innerHTML = `<div class="setup">
  <div class="side">
    <h2>Your turn <span class="who2">You go first · Master Rule 5</span></h2>
    <section class="block"><div class="block-head"><h3>Hand</h3><p>${s.hand.length} of 10</p></div>
      <div id="cbHand"></div>
      <ul class="cards-list">${listCards(s.hand, "hand")}</ul>
      ${mainList ? `<div class="line"><span class="small muted">Starting from your deck list:</span><button type="button" class="btn" id="draw5">Draw 5 from the deck (seed ${s.seed})</button></div>` : ""}
    </section>
    <section class="block"><div class="block-head"><h3>Starting board</h3><p>Optional. Click a zone to place a card.</p></div>
      <div class="smat">${MAT.flat().map((z) => {
        if (!z) return `<span class="slot gap" aria-hidden="true"></span>`;
        if (typeof z === "string") return `<span class="slot static">${z}</span>`;
        const [label, loc, sq] = z; const p = occupied(loc, sq);
        return `<button type="button" class="slot ${p ? "filled" : ""}" data-place="${loc}.${sq}" aria-pressed="${placing?.location === loc && placing.sequence === sq}" aria-label="${label}${p ? ": " + esc(nm(p.code)) : ", empty"}">${p ? img(p.code) + `<span class="tag">${label} ${p.position === "SET" ? "Set" : p.position}</span>` : label}</button>`;
      }).join("")}</div>
      <div class="placer" ${placing ? "" : "hidden"}><b>Place a card in ${placing ? (placing.location === "MZONE" ? (placing.sequence >= 5 ? "the Extra Monster Zone" : `Monster Zone ${placing.sequence + 1}`) : placing.sequence === 5 ? "the Field Zone" : `Spell & Trap Zone ${placing.sequence + 1}`) : ""}</b>
        <div id="cbPlace"></div>
        <div class="line"><div class="seg" role="radiogroup" aria-label="Position" id="posSeg">${(["ATK", "DEF", "SET"] as const).map((p) => `<button type="button" role="radio" aria-checked="${placePos === p}" data-pos="${p}">${p === "ATK" ? "Face-up ATK" : p === "DEF" ? "Face-up DEF" : "Set"}</button>`).join("")}</div>
        <span>${placing && occupied(placing.location, placing.sequence) ? `<button type="button" class="btn" id="clearSlot">Empty this zone</button>` : ""} <button type="button" class="btn" id="placeDone">Done</button></span></div>
      </div>
      <div class="line"><b>GY</b></div><div id="cbGy"></div><ul class="cards-list">${listCards(s.grave, "grave")}</ul>
      <div class="line"><b>Banished</b></div><div id="cbBan"></div><ul class="cards-list">${listCards(s.banished, "banished")}</ul>
    </section>
    <section class="block"><div class="block-head"><h3>Deck</h3><p>Built once, before the turn starts</p></div>
      <div class="line"><span>Banlist</span><select id="banSel"><option value="">No banlist</option>${banlists.map((b) => `<option ${b.name === banlistName ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select></div>
      <div class="line"><span>Main Deck</span><div class="seg" role="radiogroup" aria-label="Main Deck">
        <button type="button" role="radio" data-main="universal" aria-checked="${!mainList}">Every Main Deck card</button><button type="button" role="radio" data-main="list" aria-checked="${mainList}">My deck list</button></div></div>
      ${!mainList ? `<div class="line"><span class="small muted">Copies of each card (capped by the banlist)</span><div class="seg" role="radiogroup" aria-label="Copies">${[1, 2, 3].map((n) => `<button type="button" role="radio" data-copies="${n}" aria-checked="${(s.main as any).copies === n}">${n}</button>`).join("")}</div></div>
        <p class="small muted">Searches can find anything. Draws and excavations take the top of a seeded shuffle of ~36,000 cards.</p>`
      : `<p class="small muted">Paste a deck (.ydk text: #main / #extra / !side, or one passcode per line). Its #extra replaces the Extra Deck list below.</p>
        <textarea id="ydk" placeholder="#main&#10;14558127&#10;…&#10;#extra&#10;…">${esc(((s.main as any).cards ?? []).join("\n"))}</textarea>
        <div class="line"><span class="small muted">${(s.main as any).cards.length} Main Deck cards</span><button type="button" class="btn" id="ydkApply">Use this list</button></div>`}
      <div class="line"><span>Extra Deck</span><div class="seg" role="radiogroup" aria-label="Extra Deck">
        <button type="button" role="radio" data-extra="list" aria-checked="${s.extra.mode === "list"}">My Extra Deck</button><button type="button" role="radio" data-extra="all" aria-checked="${s.extra.mode === "all"}">Every Extra Deck monster</button></div></div>
      ${s.extra.mode === "all" ? `<p class="notice warn">Every Extra Deck monster (one copy each, ~2,200 cards) makes each step take about 2 seconds or more: the engine checks every summon on every step. Three copies each took minutes per step in the test, so it is not offered.</p>`
      : `<div id="cbExtra"></div><ul class="cards-list">${listCards((s.extra as any).cards, "extra")}</ul><p class="small muted">${(s.extra as any).cards.length} cards. Only these can be summoned from the Extra Deck.</p>`}
    </section>
  </div>
  <div class="side oppside">
    <h2>Opponent <span class="who2">Never acts during your turn</span></h2>
    <section class="block"><div class="block-head"><h3>Floodgates on their field</h3><p>Face-up when your turn starts</p></div>
      <div id="cbFlood"></div>
      <ul class="rows">${s.opponent.field.map((p, i) => `<li>${img(p.code)}<span>${esc(nm(p.code))}<span class="sub">${p.location === "MZONE" ? `Monster Zone ${p.sequence + 1}` : p.sequence === 5 ? "Field Zone" : `Spell & Trap Zone ${p.sequence + 1}`}, face-up</span></span><button type="button" class="icon-btn" data-rm="flood" data-i="${i}" aria-label="Remove">✕</button></li>`).join("") || `<li style="grid-template-columns:1fr" class="muted small">None. Your turn runs against an empty field.</li>`}</ul>
      <p class="small muted">Cards are placed face-up, not activated. Some Traps only apply when activated: put those in the list below instead.</p>
    </section>
    <section class="block"><div class="block-head"><h3>Activated before your first action</h3><p>${s.opponent.activate.length} card(s)</p></div>
      <div id="cbPre"></div>
      <ul class="rows">${s.opponent.activate.map((c, i) => `<li>${img(c)}<span>${esc(nm(c))}<span class="sub">${typ(c) & TYPE.TRAP ? "Set on their field, activated at their first chance" : "In their hand, activated at their first chance"}</span></span><button type="button" class="icon-btn" data-rm="pre" data-i="${i}" aria-label="Remove">✕</button></li>`).join("") || `<li style="grid-template-columns:1fr" class="muted small">Nothing. Your turn starts clean.</li>`}</ul>
      <p class="small muted">They resolve before you act (you can still respond to them). If one asks a question, you answer it for them.</p>
    </section>
    <section class="block"><div class="block-head"><h3>Luck</h3></div>
      <div class="line"><label for="seed">Seed</label><span style="display:flex;gap:8px"><input id="seed" type="number" min="1" value="${s.seed}"><button type="button" class="btn" id="reroll">Reroll</button></span></div>
      <p class="small muted">The seed decides the shuffle, draws, excavations and coin flips.</p>
      <div class="line"><span>Top of your Deck <span class="small muted">(first = top card)</span></span></div>
      <div id="cbTop"></div>
      <ul class="rows">${s.top.map((c, i) => `<li>${img(c)}<span>${i === 0 ? "Top card" : `Card ${i + 1}`}: ${esc(nm(c))}</span><button type="button" class="icon-btn" data-rm="top" data-i="${i}" aria-label="Remove">✕</button></li>`).join("")}</ul>
      ${s.top.length ? `<p class="small muted">With cards on top, the Deck is never shuffled (not even by effects that shuffle).</p>` : ""}
    </section>
  </div></div>
  <div class="startbar"><p>${s.hand.length} in hand, ${s.field.length} on your board, ${s.opponent.field.length} floodgate(s), ${s.opponent.activate.length} activated before your turn.${lines.length ? ` ${lines.length} saved line(s).` : ""}</p>
    <button type="button" class="btn" id="example">Load the example</button>
    <button type="button" class="btn primary" id="start" ${s.hand.length || s.field.length ? "" : "disabled"}>Start the turn</button></div>`;

  const notExtra: Filter = (r) => notToken(r) && !(r[3] & EXTRA_T);
  combobox($("cbHand"), "Add a card to your hand", notExtra, (c) => { if (s.hand.length < 10) s.hand.push(c); renderSetup(); save(); });
  combobox($("cbGy"), "Add a card to your GY", notToken, (c) => { s.grave.push(c); renderSetup(); save(); });
  combobox($("cbBan"), "Add a banished card", notToken, (c) => { s.banished.push(c); renderSetup(); save(); });
  if (placing) combobox($("cbPlace"), "Search the card to place", (r) => notToken(r) && (placing!.location === "MZONE" ? (r[3] & TYPE.MONSTER) !== 0 : placing!.sequence === 5 ? (r[3] & TYPE.FIELD) !== 0 : !(r[3] & EXTRA_T) && ((r[3] & (TYPE.SPELL | TYPE.TRAP)) !== 0 || (r[3] & 0x1000000) !== 0)), (c) => {
    s.field = s.field.filter((p) => !(p.location === placing!.location && p.sequence === placing!.sequence));
    s.field.push({ code: c, location: placing!.location, sequence: placing!.sequence, position: placing!.location === "SZONE" && placePos === "DEF" ? "ATK" : placePos });
    renderSetup(); save();
  });
  if (s.extra.mode === "list") combobox($("cbExtra"), "Add a card to your Extra Deck", (r) => notToken(r) && (r[3] & EXTRA_T) !== 0, (c) => { (s.extra as any).cards.push(c); renderSetup(); save(); });
  combobox($("cbFlood"), "Add a face-up card to their field", notToken, (c) => {
    const t = typ(c);
    if (t & TYPE.MONSTER) { const sq = [0, 1, 2, 3, 4].find((q) => !s.opponent.field.some((p) => p.location === "MZONE" && p.sequence === q)); if (sq != null) s.opponent.field.push({ code: c, location: "MZONE", sequence: sq, position: "ATK" }); }
    else { const sq = t & TYPE.FIELD ? 5 : [0, 1, 2, 3, 4].find((q) => !s.opponent.field.some((p) => p.location === "SZONE" && p.sequence === q)); if (sq != null) { s.opponent.field = s.opponent.field.filter((p) => !(p.location === "SZONE" && p.sequence === sq)); s.opponent.field.push({ code: c, location: "SZONE", sequence: sq, position: "ATK" }); } }
    renderSetup(); save();
  });
  combobox($("cbPre"), "Add a card they activate first", notToken, (c) => { s.opponent.activate.push(c); renderSetup(); save(); });
  combobox($("cbTop"), "Put a card on top of your Deck", notExtra, (c) => { s.top.push(c); renderSetup(); save(); });
}

$("v-setup").addEventListener("click", (e) => {
  const t = (e.target as HTMLElement).closest("button") as HTMLButtonElement | null; if (!t) return;
  const s = setup;
  if (t.dataset.rm) {
    const i = +t.dataset.i!;
    const arr = { hand: s.hand, grave: s.grave, banished: s.banished, extra: (s.extra as any).cards, flood: s.opponent.field, pre: s.opponent.activate, top: s.top }[t.dataset.rm] as any[];
    arr.splice(i, 1);
  } else if (t.dataset.place) { const [l, q] = t.dataset.place.split("."); placing = { location: l as any, sequence: +q }; }
  else if (t.id === "placeDone") placing = null;
  else if (t.id === "clearSlot") s.field = s.field.filter((p) => !(p.location === placing!.location && p.sequence === placing!.sequence));
  else if (t.dataset.pos) placePos = t.dataset.pos as any;
  else if (t.dataset.main) s.main = t.dataset.main === "universal" ? { mode: "universal", copies: 3 } : { mode: "list", cards: [] };
  else if (t.dataset.copies) s.main = { mode: "universal", copies: +t.dataset.copies as 1 | 2 | 3 };
  else if (t.dataset.extra) s.extra = t.dataset.extra === "all" ? { mode: "all" } : { mode: "list", cards: [] };
  else if (t.id === "reroll") s.seed = 1 + Math.floor(Math.random() * 999_999);
  else if (t.id === "ydkApply") {
    const txt = ($("ydk") as HTMLTextAreaElement).value;
    let sec = "main"; const main: number[] = [], extra: number[] = [];
    for (const raw of txt.split(/\r?\n/)) {
      const l = raw.trim(); if (!l) continue;
      if (l.startsWith("#extra")) sec = "extra"; else if (l.startsWith("!side")) sec = "side"; else if (l.startsWith("#")) sec = l.startsWith("#main") ? "main" : sec;
      else if (/^\d+$/.test(l) && rows.has(+l)) (sec === "main" ? (isExtra(+l) ? extra : main) : sec === "extra" ? extra : []).push(+l);
    }
    s.main = { mode: "list", cards: main };
    if (extra.length) s.extra = { mode: "list", cards: extra };
  } else if (t.id === "draw5" && s.main.mode === "list") {
    // seeded draw, same seed → same hand
    let x = s.seed >>> 0 || 1; const rnd = () => ((x = (x * 1103515245 + 12345) >>> 0) / 2 ** 32);
    const pool = [...s.main.cards]; s.hand = [];
    for (let i = 0; i < 5 && pool.length; i++) s.hand.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
  } else if (t.id === "example") { setup = structuredClone(EXAMPLE); placing = null; }
  else if (t.id === "start") { save(); startLine(null, null); return; }
  else return;
  save(); renderSetup();
});
$("v-setup").addEventListener("change", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === "banSel") banlistName = t.value;
  else if (t.id === "seed") setup.seed = Math.max(1, +t.value || 1);
  else return;
  save(); renderSetup();
});

// ---------- play ----------
const key = (c: { controller: number; location: number; sequence: number }) => `${c.controller}.${c.location}.${c.sequence}`;
interface Offer { list: string; label: string; detail: string; answer: Answer; card: any }
function offersOf(p: Prompt): Offer[] {
  const m = p.msg; const out: Offer[] = [];
  const add = (list: string, cards: any[], action: any, label: (c: any) => string, detail: (c: any) => string = () => "") =>
    cards.forEach((c: any, index: number) => out.push({ list, label: label(c), detail: detail(c), answer: { t: "idle", action, index }, card: c }));
  add("activates", m.activates, "activate", () => "Activate", (c) => desc(c.description));
  add("summons", m.summons, "summon", () => "Normal Summon");
  add("special_summons", m.special_summons, "spsummon", (c) => c.location === 64 ? "Summon from the Extra Deck" : "Special Summon");
  add("monster_sets", m.monster_sets, "mset", () => "Set");
  add("spell_sets", m.spell_sets, "sset", () => "Set");
  add("pos_changes", m.pos_changes, "repos", () => "Change position");
  return out;
}

function renderPlay() {
  const host = $("v-play");
  if (!cur) { host.innerHTML = `<div class="setup"><p class="notice">No line yet. <a href="#setup">Set up a turn</a> and start it.</p></div>`; return; }
  if (!st) { host.innerHTML = `<div class="setup">${lastError ? `<p class="notice warn">${esc(lastError)}</p>` : ""}<p class="notice">Loading the duel…</p></div>`; return; }
  const b = st.board, p: Prompt | null = st.prompt;
  const idle = p?.kind === "SELECT_IDLECMD" && !p.opponent;
  const offers = idle ? offersOf(p!) : [];
  const offeredKeys = new Set(offers.map((o) => key(o.card)));
  // zones the current SELECT_PLACE / DISFIELD allows → response place
  const targets = new Map<string, any>();
  if (p && (p.kind === "SELECT_PLACE" || p.kind === "SELECT_DISFIELD")) {
    const mask = p.msg.field_mask;
    for (let bit = 0; bit < 32; bit++) {
      if (mask & (1 << bit)) continue;
      const pl = bit < 16 ? p.player : 1 - p.player, bb = bit % 16;
      if (bb < 7) targets.set(`${pl}.4.${bb}`, { player: pl, location: 4, sequence: bb });
      else if (bb >= 8 && bb < 13) targets.set(`${pl}.8.${bb - 8}`, { player: pl, location: 8, sequence: bb - 8 });
      else if (bb === 13) targets.set(`${pl}.8.5`, { player: pl, location: 0x100, sequence: 0 });
      else if (bb >= 14) targets.set(`${pl}.8.${bb === 14 ? 0 : 4}`, { player: pl, location: 0x200, sequence: bb - 14 });
    }
  }
  curTargets = targets;
  const zone = (pl: number, loc: number, sq: number, label: string) => {
    const c = (loc === 4 ? b.players[pl].monsters : b.players[pl].spells)[sq];
    const k = `${pl}.${loc}.${sq}`;
    if (targets.has(k) && !c) return `<button type="button" class="z target" data-target="${k}" aria-label="Choose ${label}">${label}</button>`;
    if (c) {
      const off = offeredKeys.has(k), faceDown = c.position & 0xA;
      const code = faceDown && pl === 1 ? null : c.code;
      return `<button type="button" class="z card ${pl ? "opp" : ""} ${off ? "offered" : ""} ${selected === k ? "sel" : ""} ${targets.has(k) ? "target" : ""}" data-card="${k}" ${targets.has(k) ? `data-target="${k}"` : ""} title="${esc(code ? nm(code) : "Face-down")}${c.attack != null && c.position & 0x5 && loc === 4 ? ` · ${c.attack}/${c.defense ?? "-"}` : ""}${c.overlayCards?.length ? ` · ${c.overlayCards.length} material(s)` : ""}" style="${c.position & 0xC && loc === 4 ? "transform:rotate(90deg) scale(.86)" : ""}">${faceDown && pl === 0 ? `<span style="opacity:.55">${img(c.code)}</span>` : img(code)}${c.overlayCards?.length ? `<b class="ov">${c.overlayCards.length}</b>` : ""}</button>`;
    }
    return `<span class="z ${pl ? "opp" : ""} ${loc === 4 && sq >= 5 ? "emz" : ""}"><span class="zl">${label}</span></span>`;
  };
  const pile = (pl: number, what: string, n: number, label: string, faceDown: boolean, top?: number) => `<button type="button" class="z pile ${pl ? "opp" : ""} pilebtn" data-pile="${pl}.${what}" aria-label="${label}, ${n}">${n ? (faceDown ? `<span class="facedown cardimg"></span>` : img(top ?? null)) : `<span class="zl">${label}</span>`}<b>${n}</b></button>`;
  const P0 = b.players[0], P1 = b.players[1];
  const emz = (sq: number) => { // shared EMZ: column 2 = your 5 / their 6, column 4 = your 6 / their 5
    const mine = P0.monsters[sq], theirs = P1.monsters[sq === 5 ? 6 : 5];
    return mine || !theirs ? zone(0, 4, sq, "EMZ") : zone(1, 4, sq === 5 ? 6 : 5, "EMZ");
  };
  const mat = `<div class="mat">
    <div class="mrow opp">${pile(1, "deck", P1.deck, "Deck", true)}${[4, 3, 2, 1, 0].map((q) => zone(1, 8, q, `S${q + 1}`)).join("")}${pile(1, "extra", P1.extra, "Extra", true)}</div>
    <div class="mrow opp">${pile(1, "grave", P1.grave.length, "GY", false, P1.grave.at(-1)?.code)}${[4, 3, 2, 1, 0].map((q) => zone(1, 4, q, `M${q + 1}`)).join("")}${zone(1, 8, 5, "Field")}</div>
    <div class="mrow mid"><span class="z gap"></span><span class="z gap"></span>${emz(5)}<span class="z gap"></span>${emz(6)}<span class="z gap"></span>${pile(1, "banished", P1.banished.length, "Ban.", false, P1.banished.at(-1)?.code)}</div>
    <div class="mrow">${zone(0, 8, 5, "Field")}${[0, 1, 2, 3, 4].map((q) => zone(0, 4, q, `M${q + 1}`)).join("")}${pile(0, "grave", P0.grave.length, "GY", false, P0.grave.at(-1)?.code)}</div>
    <div class="mrow">${pile(0, "extra", P0.extra, "Extra", true)}${[0, 1, 2, 3, 4].map((q) => zone(0, 8, q, `S${q + 1}${q === 0 || q === 4 ? " P" : ""}`)).join("")}${pile(0, "deck", P0.deck, "Deck", true)}</div>
  </div>`;
  const hand = P0.hand.map((c: any) => {
    const k = `0.2.${c.sequence}`, off = offeredKeys.has(k);
    return `<li><button type="button" class="hc ${off ? "offered" : ""} ${selected === k ? "sel" : ""}" data-card="${k}" ${off ? "" : 'aria-disabled="true"'} aria-label="${esc(nm(c.code))}${off ? ", actions available" : ""}" title="${esc(nm(c.code))}">${img(c.code)}</button></li>`;
  }).join("");
  const lingering = (cur.setup.opponent.activate ?? []).map((c) => `<b>${esc(nm(c))}</b>`).join(", ");
  const chain = (b.chain ?? []).map((c: any, i: number) => `<li class="${c.controller ? "opp" : ""}"><span class="cl">${i + 1}</span>${img(c.code)}<div><b>${esc(nm(c.code))}</b><span>${esc(desc(c.description))}</span></div></li>`).join("");

  host.innerHTML = `<main class="play">
    <section class="table" aria-label="Field">
      <div class="opp-hand"><span class="who">Opponent</span><span class="muted small">Never acts this turn${P1.hand.length ? ` · ${P1.hand.length} card(s) in hand` : ""}</span>
        ${lingering ? `<p class="lingering small"><span class="dot"></span>Set up to act before your first action: ${lingering}</p>` : ""}</div>
      ${mat}
      <div class="you-bar"><span class="who">You</span><span class="muted small">Turn 1 · going first · Deck ${P0.deck.toLocaleString()} · Extra ${P0.extra.toLocaleString()}</span></div>
      <ul class="handrow" aria-label="Your hand">${hand}</ul>
      <div id="drawer"></div>
    </section>
    <aside class="rail">
      <section class="panel prompt" aria-live="polite">${renderPrompt(p, offers, targets)}</section>
      ${chain ? `<section class="panel"><div class="panel-head"><h2>Chain</h2></div><ol class="chain">${chain}</ol></section>` : ""}
      <section class="panel"><div class="panel-head"><h2>Log</h2><a class="small" href="#lines">Lines (${lines.length})</a></div>
        ${pendingNote ? `<p class="notice" style="margin:10px 14px 0">${esc(pendingNote)}</p>` : ""}
        ${st.errors?.length ? `<p class="notice warn" style="margin:10px 14px 0">Script messages: ${esc(st.errors.join(" | ").slice(0, 300))}</p>` : ""}
        <ol class="log" id="log">${renderLog()}</ol>
        <p class="engine-ver">seed ${cur.setup.seed} · ${esc(banlistName || "no banlist")} · Deck ${st.deckSize.main.toLocaleString()} / Extra ${st.deckSize.extra.toLocaleString()} · build ${(st.timing.createMs / 1000).toFixed(1)} s</p>
      </section>
    </aside></main>`;
  const log = document.getElementById("log"); if (log) log.scrollTop = 1e6;
  pendingNote = "";
}

function renderPrompt(p: Prompt | null, offers: Offer[], targets: Map<string, any>): string {
  const err = lastError ? `<p class="err">${esc(lastError)}</p>` : "";
  if (!p) return `<div class="panel-head"><h2>${st.ended ? "Turn over" : "No prompt"}</h2>${st.ended ? '<span class="pill ok">End board</span>' : ""}</div><div class="panel-body">${err}<p class="small muted">${st.ended ? "Your turn ended. Compare this board with other lines, or use “Try something else here” in the log." : ""}</p><div class="pfoot"><a class="btn" href="#lines">Compare lines</a></div></div>`;
  const m = p.msg;
  const who = p.opponent ? `<span class="pill opp">Their choice (you answer)</span>` : `<span class="pill now">Your choice</span>`;
  const src = p.source ? `<p class="small muted">${esc(nm(p.source))}</p>` : "";
  const auto = `<button type="button" class="linkish" data-auto="1">Let the engine choose</button>`;
  const head = (t: string) => `<div class="panel-head"><h2>${esc(t)}</h2>${who}</div>`;
  switch (p.kind) {
    case "SELECT_IDLECMD": {
      const groups = new Map<string, Offer[]>();
      for (const o of offers) { const k = key(o.card); groups.set(k, [...(groups.get(k) ?? []), o]); }
      const order = [...groups.entries()].sort(([a], [b]) => (a === selected ? -1 : b === selected ? 1 : 0));
      const extraN = [...groups.values()].filter((g) => g[0].card.location === 64).length;
      const item = ([k, g]: [string, Offer[]]) => `<li class="${k === selected ? "hl" : ""}">${img(g[0].card.code)}<div><div class="nm">${esc(nm(g[0].card.code))}</div><div class="zn">${esc(zoneName(g[0].card))}</div>
        <ul class="acts">${g.map((o) => `<li><button type="button" class="act" data-answer='${esc(JSON.stringify(o.answer))}'><b>${esc(o.label)}</b>${o.detail ? `<span>${esc(o.detail)}</span>` : ""}</button></li>`).join("")}</ul></div></li>`;
      const inExtra = order.filter(([, g]) => g[0].card.location === 64), rest = order.filter(([, g]) => g[0].card.location !== 64);
      return `${head("Your move")}<div class="panel-body">${err}
        <p class="small muted">${groups.size} card(s) can act. Click a gold-edged card to bring its actions to the top.</p>
        <ul class="offers">${rest.map(item).join("")}
        ${inExtra.length ? `<li style="display:block;background:none;padding:0"><p class="group-t">Extra Deck summons (${extraN})</p></li>${inExtra.map(item).join("")}` : ""}</ul>
        <div class="pfoot">${m.to_bp ? `<button type="button" class="btn" data-answer='{"t":"idle","action":"bp"}'>Battle Phase</button>` : ""}${m.to_ep ? `<button type="button" class="btn" data-answer='{"t":"idle","action":"ep"}'>End the turn</button>` : ""}</div></div>`;
    }
    case "SELECT_CHAIN":
      return `${head(m.forced ? "Activate a mandatory effect" : "Respond?")}<div class="panel-body">${err}<p class="small muted">${m.forced ? "One of these must be activated." : "You can chain one of these, or not."}</p>
        <ul class="offers">${m.selects.map((c: any, i: number) => `<li>${img(c.code)}<div><div class="nm">${esc(nm(c.code))}</div><div class="zn">${esc(zoneName(c))}</div><ul class="acts"><li><button type="button" class="act" data-answer='{"t":"index","index":${i}}'><b>Activate</b><span>${esc(desc(c.description))}</span></button></li></ul></div></li>`).join("")}</ul>
        <div class="pfoot">${m.forced ? "" : `<button type="button" class="btn" data-answer='{"t":"index","index":null}'>Don't respond</button>`}</div></div>`;
    case "SELECT_EFFECTYN": case "SELECT_YESNO": {
      const t = p.kind === "SELECT_EFFECTYN" ? `Use the effect of ${nm(m.code)}?` : desc(m.description) || "Yes or no?";
      return `${head(t)}<div class="panel-body">${err}${p.kind === "SELECT_EFFECTYN" ? `<div class="sel-card"><div>${img(m.code)}</div><p class="small">${esc(desc(m.description))}</p></div>` : src}
        <div class="pfoot"><button type="button" class="btn primary" data-answer='{"t":"yesno","yes":true}'>Yes</button><button type="button" class="btn" data-answer='{"t":"yesno","yes":false}'>No</button></div></div>`;
    }
    case "SELECT_OPTION":
      return `${head("Choose an option")}<div class="panel-body">${err}${src}<ul class="acts">${m.options.map((o: number, i: number) => `<li><button type="button" class="act" data-answer='{"t":"index","index":${i}}'><b>${esc(desc(o))}</b></button></li>`).join("")}</ul></div>`;
    case "SELECT_CARD": case "SELECT_TRIBUTE": case "SELECT_SUM": {
      const cands = m.selects;
      const must = p.kind === "SELECT_SUM" ? m.selects_must : [];
      const filt = (document.getElementById("cf") as HTMLInputElement | null)?.value ?? "";
      // copies of one card in the Deck are interchangeable: show each Deck card once
      const seenDeck = new Set<number>();
      const shown = cands.map((c: any, i: number) => ({ c, i })).filter(({ c, i }: any) => {
        if (filt && !nm(c.code).toLowerCase().includes(filt.toLowerCase())) return false;
        if (c.location !== 1) return true;
        if (seenDeck.has(c.code)) return picks.includes(i);
        seenDeck.add(c.code); return true;
      });
      const sum = p.kind === "SELECT_SUM" ? [...must, ...picks.map((i) => cands[i])].reduce((a: number, c: any) => a + (c.amount & 0xffff), 0) : 0;
      const min = p.kind === "SELECT_SUM" ? 1 : m.min, max = p.kind === "SELECT_SUM" ? cands.length : m.max;
      const ready = p.kind === "SELECT_SUM" ? picks.length > 0 : picks.length >= min && picks.length <= max;
      return `${head(hintTitle(p.hint) || "Choose card(s)")}<div class="panel-body">${err}${src}
        <p class="small muted">${p.kind === "SELECT_SUM" ? `Reach ${m.amount}${m.select_max ? " or more" : ""}: now ${sum}.` : `Choose ${min === max ? min : `${min} to ${max}`} of ${cands.length}.`}${must.length ? ` Already counted: ${must.map((c: any) => esc(nm(c.code))).join(", ")}.` : ""}</p>
        ${cands.length > 12 ? `<div class="search" style="margin-top:8px"><label class="sr-only" for="cf">Filter</label><input id="cf" type="search" placeholder="Filter the ${cands.length} offered cards" value="${esc(filt)}"></div>` : ""}
        <ul class="cgrid">${shown.slice(0, 120).map(({ c, i }: any) => `<li><button type="button" class="cand" data-pick="${i}" aria-pressed="${picks.includes(i)}">${img(c.code)}<span>${esc(nm(c.code))}</span><span class="zn">${esc(zoneName(c))}</span>${p.kind === "SELECT_SUM" ? `<span class="amt">${c.amount & 0xffff}${c.amount >> 16 ? ` or ${c.amount >> 16}` : ""}</span>` : ""}</button></li>`).join("")}</ul>
        ${shown.length > 120 ? `<p class="small muted">${shown.length - 120} more: type in the filter.</p>` : ""}
        <div class="pfoot"><span class="small">${picks.length} chosen</span><span><button type="button" class="btn primary" id="confirmPick" ${ready ? "" : "disabled"}>Confirm</button></span></div><p style="margin-top:8px">${auto}</p></div>`;
    }
    case "SELECT_UNSELECT_CARD": {
      const all = [...m.select_cards.map((c: any) => ({ c, on: false })), ...m.unselect_cards.map((c: any) => ({ c, on: true }))];
      return `${head(hintTitle(p.hint) || "Choose card(s)")}<div class="panel-body">${err}${src}<p class="small muted">Choose one at a time (${m.min}–${m.max}). Gold = already chosen; click it to take it back.</p>
        <ul class="cgrid">${all.map(({ c, on }, i) => `<li><button type="button" class="cand" data-answer='{"t":"index","index":${i}}' aria-pressed="${on}">${img(c.code)}<span>${esc(nm(c.code))}</span><span class="zn">${esc(zoneName(c))}</span></button></li>`).join("")}</ul>
        <div class="pfoot">${m.can_finish || m.can_cancel ? `<button type="button" class="btn primary" data-answer='{"t":"index","index":null}'>${m.can_finish ? "Done" : "Cancel"}</button>` : ""}</div></div>`;
    }
    case "SELECT_PLACE": case "SELECT_DISFIELD":
      return `${head(p.kind === "SELECT_PLACE" ? "Choose a zone" : "Choose a zone to disable")}<div class="panel-body">${err}${src}<p class="small muted">The zones the engine allows glow on the field${m.count > 1 ? ` (choose ${m.count})` : ""}.${placeSel.length ? ` Chosen: ${placeSel.length}.` : ""}</p>
        <div class="pfoot"><button type="button" class="btn" data-auto="1">Any free zone</button></div></div>`;
    case "SELECT_POSITION": {
      const P: [number, string][] = [[1, "Face-up Attack"], [4, "Face-up Defense"], [2, "Face-down Attack"], [8, "Face-down Defense"]];
      return `${head(`Position for ${nm(m.code)}`)}<div class="panel-body">${err}<div class="choicebtns">${P.filter(([v]) => m.positions & v).map(([v, t]) => `<button type="button" class="btn" data-answer='{"t":"position","position":${v}}'>${t}</button>`).join("")}</div></div>`;
    }
    case "ANNOUNCE_CARD":
      return `${head("Declare a card name")}<div class="panel-body">${err}${src}<p class="small muted">Type any card. If the effect doesn't allow it, the engine refuses and you choose again.</p><div id="cbAnnounce" style="margin-top:8px"></div></div>`;
    case "ANNOUNCE_NUMBER":
      return `${head("Declare a number")}<div class="panel-body">${err}${src}<div class="choicebtns">${m.options.map((v: number, i: number) => `<button type="button" class="btn" data-answer='{"t":"number","index":${i}}'>${v}</button>`).join("")}</div></div>`;
    case "ANNOUNCE_RACE": case "ANNOUNCE_ATTRIB": {
      const RACES = ["Warrior", "Spellcaster", "Fairy", "Fiend", "Zombie", "Machine", "Aqua", "Pyro", "Rock", "Winged Beast", "Plant", "Insect", "Thunder", "Dragon", "Beast", "Beast-Warrior", "Dinosaur", "Fish", "Sea Serpent", "Reptile", "Psychic", "Divine-Beast", "Creator God", "Wyrm", "Cyberse", "Illusion"];
      const ATTR = ["EARTH", "WATER", "FIRE", "WIND", "LIGHT", "DARK", "DIVINE"];
      const names = p.kind === "ANNOUNCE_RACE" ? RACES : ATTR;
      const t = p.kind === "ANNOUNCE_RACE" ? "races" : "attributes";
      return `${head(p.kind === "ANNOUNCE_RACE" ? "Declare a Type" : "Declare an Attribute")}<div class="panel-body">${err}${src}<div class="choicebtns">${names.map((n, i) => (m.available & 2 ** i) ? `<button type="button" class="btn" data-answer='{"t":"${t}","${t}":[${2 ** i}]}'>${n}</button>` : "").join("")}</div></div>`;
    }
    case "SELECT_COUNTER":
      return `${head("Remove counters")}<div class="panel-body">${err}${src}<p class="small muted">Remove ${m.count} counter(s).</p><p>${auto}</p></div>`;
    case "SORT_CARD": case "SORT_CHAIN":
      return `${head(p.kind === "SORT_CHAIN" ? "Order the triggers" : "Order the cards")}<div class="panel-body">${err}<ol class="small">${m.cards.map((c: any) => `<li>${esc(nm(c.code))}</li>`).join("")}</ol>
        <div class="pfoot"><button type="button" class="btn primary" data-answer='{"t":"order","order":null}'>Keep this order</button></div><p class="small muted">Reordering is not in this POC yet.</p></div>`;
    default:
      return `${head(p.kind)}<div class="panel-body">${err}<p class="small muted">No panel for this prompt yet.</p><p>${auto}</p></div>`;
  }
}

function answerLabel(s: any): string {
  const p: Prompt = s.prompt, a: Answer = s.answer, m = p.msg;
  const card = (c: any) => (c ? nm(c.code) : "?");
  switch (a.t) {
    case "idle": {
      const list = { activate: m.activates, summon: m.summons, spsummon: m.special_summons, mset: m.monster_sets, sset: m.spell_sets, repos: m.pos_changes } as any;
      const c = list[a.action]?.[a.index ?? 0];
      return a.action === "ep" ? "End the turn" : a.action === "bp" ? "Battle Phase" : `${{ activate: "Activate", summon: "Normal Summon", spsummon: "Special Summon", mset: "Set", sset: "Set", repos: "Change position of" }[a.action]} ${card(c)}${a.action === "activate" && c ? ` (${desc(c.description)})` : ""}`;
    }
    case "index":
      if (p.kind === "SELECT_CHAIN") return a.index == null ? "Don't respond" : `Respond with ${card(m.selects[a.index])}`;
      if (p.kind === "SELECT_OPTION") return `Option: ${desc(m.options[a.index ?? 0])}`;
      if (p.kind === "SELECT_UNSELECT_CARD") return a.index == null ? "Done choosing" : `Choose ${card([...m.select_cards, ...m.unselect_cards][a.index])}`;
      return `Choice ${a.index}`;
    case "indices": return `${hintTitle(p.hint) || "Choose"}: ${a.indices.map((i) => card(m.selects[i])).join(", ")}`;
    case "yesno": return `${p.kind === "SELECT_EFFECTYN" ? `Use ${nm(m.code)}` : desc(m.description) || "Yes/No"}: ${a.yes ? "yes" : "no"}`;
    case "places": return `Zone: ${a.places.map((z) => zoneName({ controller: z.player, location: z.location === 0x100 ? 8 : z.location === 0x200 ? 8 : z.location, sequence: z.location === 0x100 ? 5 : z.location === 0x200 ? z.sequence * 4 : z.sequence })).join(", ")}`;
    case "position": return `Position: ${{ 1: "face-up Attack", 2: "face-down Attack", 4: "face-up Defense", 8: "face-down Defense" }[a.position] ?? a.position}`;
    case "card": return `Declare ${nm(a.code)}`;
    case "auto": return `${p.kind.replace("SELECT_", "").toLowerCase()}: the engine chose`;
    default: return a.t;
  }
}

function eventLine(e: any): string | null {
  const who = (c: number) => (c === 1 ? "Opponent's " : "");
  switch (e.name) {
    case "MOVE": {
      const f = e.from, t = e.to; if (!e.card) return null;
      if (t.location === 0) return null;
      if (f.location === 1 && t.location === 2) return `${nm(e.card)} is added to ${t.controller ? "their" : "your"} hand from the Deck`;
      if (t.location === 16) return `${who(t.controller)}${nm(e.card)} goes to the GY (from ${LOC[f.location] ?? "?"})`;
      if (t.location === 32) return `${who(t.controller)}${nm(e.card)} is banished (from ${LOC[f.location] ?? "?"})`;
      if (t.location === 4 || t.location === 8) return f.location === t.location ? null : `${who(t.controller)}${nm(e.card)} → ${zoneName(t)}`;
      if (t.location === 128) return `${nm(e.card)} becomes material`;
      return `${who(t.controller)}${nm(e.card)}: ${LOC[f.location] ?? f.location} → ${LOC[t.location] ?? t.location}`;
    }
    case "SUMMONING": return `${who(e.controller)}${nm(e.code)} is Normal Summoned`;
    case "SPSUMMONING": return `${who(e.controller)}${nm(e.code)} is Special Summoned`;
    case "FLIPSUMMONING": return `${nm(e.code)} is Flip Summoned`;
    case "SET": return null;
    case "CHAINING": { const d = desc(e.description); return `${who(e.controller)}${nm(e.code)} activates (Chain Link ${e.chain_size})${d ? `: ${d}` : ""}`; }
    case "CHAIN_SOLVED": return `Chain Link ${e.chain_size} resolves`;
    case "CHAIN_NEGATED": return `Chain Link ${e.chain_size} is negated`;
    case "CHAIN_DISABLED": return `Chain Link ${e.chain_size}: effect negated`;
    case "NEW_PHASE": return PHASE[e.phase] ?? null;
    case "DRAW": return `${e.player ? "They draw" : "You draw"} ${e.drawn.map((d: any) => (d.code ? nm(d.code) : "a card")).join(", ")}`;
    case "DAMAGE": return `${e.player ? "They take" : "You take"} ${e.amount} damage`;
    case "RECOVER": return `${e.player ? "They gain" : "You gain"} ${e.amount} LP`;
    case "PAY_LPCOST": return `${e.player ? "They pay" : "You pay"} ${e.amount} LP`;
    case "TOSS_COIN": return `Coin: ${e.results?.map((r: number) => (r ? "heads" : "tails")).join(", ")}`;
    case "TOSS_DICE": return `Die: ${e.results?.join(", ")}`;
    case "SHUFFLE_DECK": return null;
    case "CONFIRM_CARDS": return null;
    case "WIN": return "The duel ended";
    default: return null;
  }
}

function renderLog(): string {
  return st.steps.map((s: any, i: number) => {
    const evs = s.events.map(eventLine).filter(Boolean) as string[];
    const head = i === 0 ? `<p class="ans muted">Turn start${cur!.setup.opponent.activate.length ? " (opponent's pre-turn cards)" : ""}</p>` : `<p class="ans ${s.prompt?.opponent ? "opp-t" : ""}">${esc(answerLabel(s))}</p>`;
    return `<li class="${i === st.steps.length - 1 ? "cur" : ""}"><span class="n">${i}</span><div>${head}${evs.map((t) => `<p class="ev">${esc(t)}</p>`).join("")}
      ${i > 0 ? `<button type="button" class="linkish" data-fork="${i - 1}">Try something else here</button>` : ""}</div></li>`;
  }).join("") + (st.prompt ? `<li class="now"><span class="n">${st.steps.length}</span><p>Waiting for your choice…</p></li>` : st.ended ? `<li class="now"><span class="n">·</span><p>Turn over.</p></li>` : "");
}

$("v-play").addEventListener("click", async (e) => {
  const t = (e.target as HTMLElement).closest("button") as HTMLButtonElement | null; if (!t || !st) return;
  const p: Prompt | null = st.prompt;
  if (t.dataset.answer) { await answer(JSON.parse(t.dataset.answer)); return; }
  if (t.dataset.auto) { await answer({ t: "auto" }); return; }
  if (t.dataset.fork != null) { await startLine(cur, +t.dataset.fork); return; }
  if (t.dataset.target && p && (p.kind === "SELECT_PLACE" || p.kind === "SELECT_DISFIELD")) {
    const z = curTargets.get(t.dataset.target); if (!z) return;
    placeSel.push(z);
    if (placeSel.length >= (p.msg.count ?? 1)) await answer({ t: "places", places: placeSel });
    else renderPlay();
    return;
  }
  if (t.dataset.pick != null) { const i = +t.dataset.pick; picks = picks.includes(i) ? picks.filter((x) => x !== i) : [...picks, i]; const f = (document.getElementById("cf") as HTMLInputElement | null)?.value; renderPlay(); if (f != null) { const el = document.getElementById("cf") as HTMLInputElement | null; if (el) el.value = f; } return; }
  if (t.id === "confirmPick") { await answer({ t: "indices", indices: picks }); return; }
  if (t.dataset.card && p?.kind === "SELECT_IDLECMD") { selected = selected === t.dataset.card ? null : t.dataset.card; renderPlay(); return; }
  if (t.dataset.pile) {
    const [pl, what] = t.dataset.pile.split(".");
    const list: any[] = what === "grave" || what === "banished" ? st.board.players[+pl][what] : [];
    const d = $("drawer");
    d.innerHTML = list.length ? `<div class="drawer"><div class="line"><b>${+pl ? "Their" : "Your"} ${what === "grave" ? "GY" : "banished cards"} (${list.length})</b><button type="button" class="icon-btn" data-close="1" aria-label="Close">✕</button></div><ul class="cards-list">${list.map((c) => `<li title="${esc(nm(c.code))}">${img(c.code)}<span class="cap">${esc(nm(c.code))}</span></li>`).join("")}</ul></div>`
      : `<div class="drawer small muted">${what === "deck" ? `${+pl ? "Their" : "Your"} Deck: ${st.board.players[+pl].deck.toLocaleString()} cards, face-down.` : what === "extra" ? `Extra Deck: ${st.board.players[+pl].extra.toLocaleString()} cards. Summons the engine offers now are listed under “Extra Deck summons”.` : "Empty."}</div>`;
    return;
  }
  if (t.dataset.close) { $("drawer").innerHTML = ""; return; }
});
$("v-play").addEventListener("input", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === "cf") { const v = t.value, pos = t.selectionStart; renderPlay(); const el = document.getElementById("cf") as HTMLInputElement; el.value = v; el.focus(); el.setSelectionRange(pos, pos); }
});
// ANNOUNCE_CARD combobox is mounted after render
new MutationObserver(() => { const h = document.getElementById("cbAnnounce"); if (h && !h.childElementCount) combobox(h, "Search a card name", notToken, (c) => answer({ t: "card", code: c })); }).observe($("v-play"), { childList: true, subtree: true });

$("undo").addEventListener("click", async () => {
  if (!cur || !cur.log.length) return;
  cur.log = cur.log.slice(0, -1); save(); await replayLine(cur);
});

// ---------- lines ----------
let cmpA: string | null = null, cmpB: string | null = null;
function renderLines() {
  const host = $("v-lines");
  if (!lines.length) { host.innerHTML = `<div class="setup"><p class="notice">No lines yet. <a href="#setup">Set up a turn</a> and start it.</p></div>`; return; }
  const kids = (id: string | null): Line[] => lines.filter((l) => l.parent === id);
  const node = (l: Line): string => `<li><div class="node ${cur?.id === l.id ? "cur" : ""}" data-open="${l.id}" role="button" tabindex="0">
      <span class="t">${esc(l.name)}${l.forkAt != null ? ` <span class="muted small">· from step ${l.forkAt + 1}</span>` : ""}</span>
      <span class="s">${l.summary ? `${l.summary.steps} steps${l.summary.ended ? ", turn ended" : ", in progress"} · ${l.summary.monsters.length} monster(s), ${l.summary.spells.length} S/T, ${l.summary.hand.length} in hand` : "Not played yet"}</span>
      <span class="cmp"><label><input type="radio" name="ca" data-ca="${l.id}" ${cmpA === l.id ? "checked" : ""}>A</label><label><input type="radio" name="cb" data-cb="${l.id}" ${cmpB === l.id ? "checked" : ""}>B</label><button type="button" class="icon-btn" data-del="${l.id}" aria-label="Delete ${esc(l.name)}">✕</button></span></div>
      ${kids(l.id).length ? `<ul>${kids(l.id).map(node).join("")}</ul>` : ""}</li>`;
  const roots = lines.filter((l) => !l.parent || !lines.some((x) => x.id === l.parent));
  const A = lines.find((l) => l.id === cmpA)?.summary, B = lines.find((l) => l.id === cmpB)?.summary;
  const figs = (ids: number[], other: number[]) => ids.length ? `<div class="figs">${ids.map((c) => `<figure class="${other.includes(c) ? "" : "only"}">${img(c)}<figcaption>${esc(nm(c))}</figcaption></figure>`).join("")}</div>` : `<span class="muted small">None</span>`;
  const row = (t: string, k: keyof Summary) => `<div class="crow"><b>${t}</b><div>${figs((A as any)[k], (B as any)[k])}</div><div>${figs((B as any)[k], (A as any)[k])}</div></div>`;
  host.innerHTML = `<div class="linesv"><section><div class="block-head"><h2>Lines</h2><span class="small muted">Saved in this browser</span></div>
    <ul class="tree">${roots.map(node).join("")}</ul>
    <p class="small muted" style="margin-top:10px">Click a line to open it. Pick A and B to compare their boards. New lines come from “Try something else here” in the Play log.</p></section>
    <section><div class="block-head"><h2>Compare</h2></div>
    ${A && B ? `<div class="panel"><div class="panel-body"><div class="crow"><span></span><b>A: ${esc(lines.find((l) => l.id === cmpA)!.name)}</b><b>B: ${esc(lines.find((l) => l.id === cmpB)!.name)}</b></div>
      ${row("Monsters", "monsters")}${row("Spells & Traps", "spells")}${row("Hand", "hand")}${row("GY", "grave")}${row("Banished", "banished")}
      <p class="small muted" style="margin-top:8px">Blue outline: only on that line. Boards are the latest state of each line${A.ended && B.ended ? "" : " (a line still in progress is not an end board)"}.</p></div></div>`
    : `<p class="notice">Pick a line as A and another as B.</p>`}</section></div>`;
}
$("v-lines").addEventListener("click", async (e) => {
  const el = e.target as HTMLElement;
  const del = el.closest("[data-del]") as HTMLElement | null;
  if (del) { const id = del.dataset.del!; if (confirm("Delete this line? Lines that branch from it stay.")) { lines = lines.filter((l) => l.id !== id); if (cur?.id === id) { cur = null; st = null; } save(); renderLines(); } return; }
  if (el.closest("input, label")) return;
  const open = el.closest("[data-open]") as HTMLElement | null;
  if (open) { const l = lines.find((x) => x.id === open.dataset.open); if (l) { cur = l; st = null; save(); go("play"); await replayLine(l); } }
});
$("v-lines").addEventListener("change", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.dataset.ca) cmpA = t.dataset.ca; if (t.dataset.cb) cmpB = t.dataset.cb; renderLines();
});

// ---------- boot ----------
(async () => {
  busy("Loading cards…");
  const [r, t, bl] = await Promise.all([fetch("data/cards.json").then((x) => x.json()), fetch("data/texts.json").then((x) => x.json()), fetch("data/banlists.json").then((x) => (x.ok ? x.json() : [])).catch(() => [])]);
  rows = new Map((r as Row[]).map((x) => [x[0], x])); texts = t; banlists = bl;
  load();
  EXAMPLE.extra = { mode: "list", cards: (EXAMPLE.extra as any).cards.filter((c: number) => rows.has(c)) };
  if (!banlists.some((b) => b.name === banlistName)) banlistName = banlists[0]?.name ?? "";
  busy(null);
  const v = location.hash.slice(1);
  view = v === "play" || v === "lines" ? v : "setup";
  render();
  if (cur && view === "play") await replayLine(cur);
})();
