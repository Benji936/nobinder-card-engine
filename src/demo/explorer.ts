// Card explorer: NoBinder-style search, one panel per effect, and the cards each effect step can reach.
// Talks to the engine only through EngineHost (Worker + JSON protocol), like any integrating page would.
import { EngineHost } from "../host.ts";
import { startBridge } from "../bridge.ts";
import type { QueryResult, EffectResult } from "../api.ts";

type Row = [number, number, number[], number, number, number, number, number, number, string, number];
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// Same sources as NoBinder's dev fallback (frontend/src/lib/cards/cardImage.js); production NoBinder serves its own R2 copies.
const thumb = (id: number) => `https://images.ygoprodeck.com/images/cards_small/${id}.jpg`;
const art = (id: number) => `https://images.ygoprodeck.com/images/cards/${id}.jpg`;

const host = new EngineHost();
startBridge(host, (l) => console.debug(l)); // keeps the cross-origin iframe demo working against this page

let rows: Row[] = [];
const byId = new Map<number, Row>();
let lower: string[] = [];
let texts: Record<string, string[]> = {};
const ready = fetch("data/cards.json").then((r) => r.json()).then((r: Row[]) => {
  rows = r.filter((x) => !x[1] && !(x[3] & 0x4000)); // no alternate artworks, no tokens
  r.forEach((x) => byId.set(x[0], x));
  lower = rows.map((x) => x[9].toLowerCase());
});
const textsReady = fetch("data/texts.json").then((r) => r.json()).then((t) => { texts = t; });
const name = (id: number) => byId.get(id)?.[9] ?? `#${id}`;

// ---------- card facts for display ----------
const RACES = ["Warrior", "Spellcaster", "Fairy", "Fiend", "Zombie", "Machine", "Aqua", "Pyro", "Rock", "Winged Beast", "Plant", "Insect", "Thunder", "Dragon", "Beast", "Beast-Warrior", "Dinosaur", "Fish", "Sea Serpent", "Reptile", "Psychic", "Divine-Beast", "Creator God", "Wyrm", "Cyberse", "Illusion"];
const ATTRS = ["EARTH", "WATER", "FIRE", "WIND", "LIGHT", "DARK", "DIVINE"];
const bit = (list: string[], v: number) => list.filter((_, i) => v & (1 << i)).join("/");
function typeLine(r: Row): string {
  const t = r[3];
  if (t & 2) return `${t & 0x10000 ? "Quick-Play " : t & 0x20000 ? "Continuous " : t & 0x40000 ? "Equip " : t & 0x80000 ? "Field " : t & 0x80 ? "Ritual " : ""}Spell`;
  if (t & 4) return `${t & 0x20000 ? "Continuous " : t & 0x100000 ? "Counter " : "Normal "}Trap`;
  const kind = [[0x40, "Fusion"], [0x80, "Ritual"], [0x2000, "Synchro"], [0x800000, "Xyz"], [0x4000000, "Link"], [0x1000000, "Pendulum"], [0x1000, "Tuner"], [0x200000, "Flip"]]
    .filter(([b]) => t & (b as number)).map(([, n]) => n);
  const lv = r[6] & 0xff;
  const stars = t & 0x4000000 ? `Link-${lv}` : t & 0x800000 ? `Rank ${lv}` : `Level ${lv}`;
  const stats = t & 0x4000000 ? `ATK ${r[4]}` : `ATK ${r[4]} / DEF ${r[5]}`;
  return `${bit(ATTRS, r[8])} ${bit(RACES, r[7])}${kind.length ? " " + kind.join(" ") : ""}${t & 0x20 ? " Effect" : " Normal"} Monster, ${stars}, ${stats}`;
}
/** Effect label from the card DB strings: description = code * 16 + n labels str(n + 1). */
function effectLabel(desc: number): string | null {
  if (!desc) return null;
  return texts[Math.floor(desc / 16)]?.[(desc % 16) + 1] || null;
}

// ---------- search combobox (behaviour copied from NoBinder DeckExplore.vue) ----------
function search(text: string): Row[] {
  const s = text.trim().toLowerCase();
  if (s.length < 2) return [];
  if (/^\d+$/.test(s)) { const r = byId.get(+s); if (r) return [r]; }
  const ranked: [number, number][] = [];
  for (let i = 0; i < rows.length; i++) {
    const n = lower[i];
    const at = n.indexOf(s);
    if (at < 0) continue;
    ranked.push([n === s ? 0 : at === 0 ? 1 : n[at - 1] === " " ? 2 : 3, i]);
  }
  ranked.sort((a, b) => a[0] - b[0] || lower[a[1]].localeCompare(lower[b[1]]));
  return ranked.slice(0, 8).map(([, i]) => rows[i]);
}
/** Wires an input + listbox as a card combobox; used by the header search and the per-step choice. */
function combobox(input: HTMLInputElement, list: HTMLElement, status: HTMLElement | null, onPick: (id: number) => void) {
  let hits: Row[] = [], active = -1;
  const optId = (i: number) => `${list.id}-opt-${i}`;
  const draw = () => {
    const open = document.activeElement === input && input.value.trim().length >= 2;
    list.hidden = !open;
    input.setAttribute("aria-expanded", String(open));
    if (!open) { input.removeAttribute("aria-activedescendant"); return; }
    list.innerHTML = hits.length
      ? hits.map((r, i) => `<li id="${optId(i)}" role="option" aria-selected="${i === active}" class="${i === active ? "is-active" : ""}" data-id="${r[0]}">
          <img src="${thumb(r[0])}" alt="" width="29" height="42" loading="lazy"><span>${esc(r[9])}</span><span class="meta">${r[3] & 1 ? "Monster" : r[3] & 2 ? "Spell" : "Trap"}</span></li>`).join("")
      : `<li class="none" role="presentation">No card matches "${esc(input.value.trim())}"</li>`;
    if (active >= 0) input.setAttribute("aria-activedescendant", optId(active)); else input.removeAttribute("aria-activedescendant");
    if (status) status.textContent = hits.length ? `${hits.length} found` : "No card found";
  };
  const pick = (id: number) => { input.value = ""; hits = []; input.blur(); onPick(id); };
  input.addEventListener("input", async () => { await ready; hits = search(input.value); active = -1; draw(); });
  input.addEventListener("focus", draw);
  input.addEventListener("blur", () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); });
  list.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus so the click lands before blur closes the list
  list.addEventListener("click", (e) => { const li = (e.target as HTMLElement).closest("li[data-id]") as HTMLElement | null; if (li) pick(+li.dataset.id!); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!hits.length) return;
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
      draw();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const r = hits[active >= 0 ? active : 0];
      if (r) pick(r[0]);
    } else if (e.key === "Escape") { input.value = ""; hits = []; draw(); }
  });
}
combobox($<HTMLInputElement>("q"), $("qList"), $("qStatus"), (id) => open(id));

// ---------- analysis ----------
const ZONES = [["DECK", "Deck"], ["HAND", "Hand"], ["GRAVE", "GY"], ["REMOVED", "Banished"], ["EXTRA", "Extra Deck"], ["ALL", "Everywhere"]] as const;
const ZONE_WORD: Record<string, string> = { DECK: "Deck", HAND: "hand", GRAVE: "GY", REMOVED: "banishment", EXTRA: "Extra Deck", MZONE: "your field", SZONE: "your Spell & Trap Zone", OPP_MZONE: "the opponent's field", OPP_SZONE: "the opponent's Spell & Trap Zone", OPP_GRAVE: "the opponent's GY", OPP_HAND: "the opponent's hand", OPP_REMOVED: "the opponent's banishment", OVERLAY: "Xyz material", FZONE: "Field Zone" };
// moves carry no controller, so no "your"/"the opponent's" here
const moveWord = (z: string) => (ZONE_WORD[z] ?? z).replace(/^your /, "the ");
const ACTION_WORD: Record<string, string> = {
  ADD_TO_HAND: "Add to hand", SPECIAL_SUMMON: "Special Summon", NORMAL_SUMMON: "Normal Summon", SEND_TO_GRAVE: "Send to the GY", BANISH: "Banish",
  RETURN_TO_DECK: "Shuffle into the Deck", RETURN_TO_HAND: "Return to hand", DISCARD: "Discard", DESTROY: "Destroy", TRIBUTE: "Tribute", EQUIP: "Equip",
  PLACE_ON_FIELD: "Place on the field", XYZ_MATERIAL: "Use as Xyz material", ATTACH_AS_MATERIAL: "Attach as material", DETACH_MATERIAL: "Detach material",
  RETURN_TO_GRAVE: "Return to the GY", TARGET: "Target", SELECT: "Choose", SYNCHRO_MATERIAL: "Use as Synchro material", FUSION_MATERIAL: "Use as Fusion material",
  LINK_MATERIAL: "Use as Link material", SET: "Set",
};
const ROLE_WORD: Record<string, string> = { COST: "Cost", TARGET: "Target", EFFECT: "Effect", PROCEDURE: "Summon", SELECTION: "Choice" };
const actionWord = (a: string) => ACTION_WORD[a] ?? a.toLowerCase().replace(/_/g, " ").replace(/\|/g, ", ").replace(/^./, (c) => c.toUpperCase());

let cardId = 0, zone = "DECK", running: string | null = null, result: QueryResult | null = null;
let openEffect = -2, openStep = -1; // effect group key and row index of the selected step
type Pick = { action: string; step: number; code: number; zone: string };
const picks = new Map<string, Pick>(); // `${actionKey}#${step}` -> the user's choice at that step
const stepKey = (e: EffectResult) => `${e.actionKey}#${e.step}`;

const zonesEl = $("zones");
zonesEl.innerHTML = ZONES.map(([z, l]) => `<button type="button" role="radio" data-z="${z}" aria-checked="${z === zone}">${l}</button>`).join("");
zonesEl.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest("button"); if (!b || b.dataset.z === zone) return;
  zone = b.dataset.z!; zonesEl.querySelectorAll("button").forEach((x) => x.setAttribute("aria-checked", String(x.dataset.z === zone)));
  analyse();
});
$("cancel").addEventListener("click", () => running && host.cancel(running));

async function open(id: number, push = true) {
  await ready;
  const r = byId.get(id); if (!r) return;
  if (id !== cardId) picks.clear();
  cardId = id;
  if (push) history.pushState(null, "", `?card=${id}&zone=${zone}`);
  $("empty").hidden = true; $("card").hidden = false; $("effects").hidden = false; $("reach").hidden = true;
  $<HTMLImageElement>("cardArt").src = art(id);
  $<HTMLImageElement>("cardArt").alt = r[9];
  $("cardName").textContent = r[9];
  $("cardType").textContent = typeLine(r);
  textsReady.then(() => { if (cardId === id) $("cardText").textContent = texts[id]?.[0] ?? ""; });
  document.title = `${r[9]} · NoBinder Card Engine`;
  analyse();
}

/** `keep`: re-run after a choice changed, and reopen the same step afterwards. */
async function analyse(keep = false) {
  if (!cardId) return;
  if (running) host.cancel(running);
  const requestId = `x-${Date.now()}`;
  const reopen = keep && result?.effects[openStep] ? stepKey(result.effects[openStep]) : null;
  running = requestId; result = null; openEffect = -2; openStep = -1;
  history.replaceState(null, "", `?card=${cardId}&zone=${zone}`);
  $("effectList").innerHTML = ""; $("notice").hidden = true; $("reach").hidden = true;
  $("run").hidden = false; $("runBar").style.width = "0"; $("runText").textContent = "Starting the engine…";
  const total = (z: string) => z === "ALL" ? "every zone" : ZONE_WORD[z];
  const res = await host.request("GET_CARD_EFFECTS", { cardId, source: zone, timeoutMs: 170_000, ...(picks.size ? { picks: [...picks.values()] } : {}) }, {
    requestId, timeoutMs: 180_000,
    onProgress: (p) => {
      if (running !== requestId) return;
      $("runBar").style.width = `${Math.round((p.done / Math.max(1, p.total)) * 100)}%`;
      $("runText").textContent = `Testing ${p.done.toLocaleString()} of ${p.total.toLocaleString()} cards in the ${ZONE_WORD[p.stage] ?? p.stage}`;
    },
  });
  if (running !== requestId) return; // superseded by a newer request
  running = null; $("run").hidden = true;
  if (res.status !== "success") {
    $("notice").hidden = false;
    $("notice").textContent = res.status === "cancelled" ? "Stopped. Pick a zone to run again." : res.status === "timeout" ? `The engine ran out of time on ${total(zone)}. Try a single zone.` : `The engine could not finish: ${res.error?.message ?? res.status}.`;
    return;
  }
  result = res.data as QueryResult;
  await textsReady;
  const again = reopen ? result.effects.find((e) => stepKey(e) === reopen) : undefined;
  if (again) { openEffect = again.effectIndex ?? -1; selectStep(result.effects.indexOf(again)); }
  drawEffects((res.metadata as any).cached);
}

type Group = { key: number; title: string; kind: string; rows: EffectResult[]; status: [string, string]; why: string[]; passive: boolean };

function groups(d: QueryResult): Group[] {
  const out: Group[] = d.registeredEffects.map((e, i) => {
    const rowsOf = d.effects.filter((x) => x.effectIndex === i);
    const un = d.unexploredEffects.find((u) => u.effectIndex === i);
    const t = e.typeNames;
    const kind = t.includes("ACTIVATE") ? "Card activation" : t.includes("IGNITION") ? "Ignition effect" : t.includes("TRIGGER_F") ? "Mandatory trigger"
      : t.includes("TRIGGER_O") ? "Trigger effect" : t.some((x) => x.startsWith("QUICK")) ? "Quick effect" : "Continuous effect";
    const where = e.rangeNames.map((z) => ZONE_WORD[z] ?? z).join(" or ");
    const opt = e.countLimit ? (e.countLimitCode ? `, once per turn (hard)` : `, once per turn`) : "";
    const passive = un?.validation === "UNSUPPORTED";
    const forced = rowsOf.some((x) => x.forced);
    const status: [string, string] = !rowsOf.length ? (passive ? ["none", "Not an action"] : ["partial", "Not reached"])
      : rowsOf.some((x) => x.validation === "INCOMPLETE") ? ["partial", "Partial"] : forced ? ["forced", "Condition forced"] : ["ok", "Validated"];
    const why = [...new Set([...(un ? [un.reason] : []), ...rowsOf.flatMap((x) => [...x.conditions, ...x.limitations])])];
    return { key: i, title: effectLabel(e.description) ?? `Effect ${i + 1}`, kind: `${kind}${where ? ` from ${where}` : ""}${opt}`, rows: rowsOf, status, why, passive };
  });
  const summon = d.effects.filter((x) => x.effectIndex == null && (x.matchingCardIds.length || x.action !== "NO_SELECTION"));
  if (summon.length) out.push({ key: -1, title: "Summon procedure", kind: "How this card itself is summoned", rows: summon, status: ["ok", "Validated"], why: [...new Set(summon.flatMap((x) => x.limitations))], passive: false });
  // actions first, passive effects last
  return out.sort((a, b) => Number(a.passive) - Number(b.passive));
}

function stepText(e: EffectResult) {
  const from = e.source.length ? e.source.map((z) => ZONE_WORD[z] ?? z).join(" or ") : "";
  const qty = e.quantity.max ? (e.quantity.min === e.quantity.max ? `${e.quantity.min} card${e.quantity.min > 1 ? "s" : ""}` : `${e.quantity.min}–${e.quantity.max} cards`) : "";
  const choice = e.options.length ? `, choice ${e.options.map((o) => o + 1).join(" then ")}` : "";
  return { what: actionWord(e.action), sub: [qty, from && `from ${from}`].filter(Boolean).join(" ") + choice };
}

function drawEffects(cached: boolean) {
  const d = result!;
  const gs = groups(d);
  const forced = gs.some((g) => g.status[0] === "forced");
  const notes: string[] = [];
  if (forced) notes.push("Condition forced: the effect never came up naturally, so the board was filled on both sides and its activation condition forced true. Its costs, targets and resolution are still the real script.");
  if (!d.complete) notes.push(`Not exhaustive: ${d.incompleteReasons.join("; ")}.`);
  if (d.errors.length) notes.push(`Script messages: ${d.errors.slice(0, 2).join("; ")}`);
  if (cached) notes.push("Loaded from this browser's cache.");
  $("notice").hidden = !notes.length;
  $("notice").innerHTML = notes.map(esc).join("<br>");
  if (!gs.length) { $("effectList").innerHTML = `<li class="notice">This card registers no effect.</li>`; return; }

  $("effectList").innerHTML = gs.map((g) => {
    const isOpen = g.key === openEffect;
    const steps = isOpen ? `<ul class="steps">${g.rows.map((e) => {
      const i = d.effects.indexOf(e), t = stepText(e), n = e.matchingCardIds.length;
      return `<li><button type="button" class="step" data-step="${i}" aria-pressed="${i === openStep}">
        <span class="role ${esc(e.role)}">${esc(ROLE_WORD[e.role] ?? e.role)}</span>
        <span class="step-what">${esc(t.what)}<small>${esc(t.sub || "No card is chosen")}</small>${picks.has(stepKey(e)) ? `<small class="chosen">You chose ${esc(name(picks.get(stepKey(e))!.code))}</small>` : ""}</span>
        <span class="count${n ? "" : " zero"}">${n ? n.toLocaleString() : e.source.length ? "board" : "—"}</span></button></li>`;
    }).join("")}</ul>${g.why.length ? `<details class="why"><summary>How this was tested</summary><ul>${g.why.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></details>` : ""}` : "";
    return `<li class="effect${isOpen ? " is-open" : ""}${g.passive ? " is-passive" : ""}">
      <button type="button" class="effect-top" data-g="${g.key}" aria-expanded="${isOpen}" ${g.rows.length || g.why.length ? "" : "disabled"}>
        <span class="effect-name">${esc(g.title)}</span><span class="status ${g.status[0]}">${g.status[1]}</span>
        <span class="effect-kind">${esc(g.kind)}</span></button>${isOpen && !g.rows.length ? `<p class="why">${esc(g.why.join(" "))}</p>` : steps}</li>`;
  }).join("");

  // open the first effect that reaches cards, so the page is never blank after a run
  if (openEffect === -2) {
    const first = gs.find((g) => g.rows.some((r) => r.matchingCardIds.length)) ?? gs.find((g) => g.rows.length);
    if (first) { openEffect = first.key; selectStep(bestStep(first)); return drawEffects(cached); }
  }
}
const bestStep = (g: Group) => {
  const best = [...g.rows].sort((a, b) => b.matchingCardIds.length - a.matchingCardIds.length)[0];
  return best ? result!.effects.indexOf(best) : -1;
};

$("effectList").addEventListener("click", (e) => {
  const top = (e.target as HTMLElement).closest(".effect-top") as HTMLElement | null;
  const step = (e.target as HTMLElement).closest(".step") as HTMLElement | null;
  if (top) {
    const k = +top.dataset.g!;
    openEffect = openEffect === k ? -3 : k;
    const g = groups(result!).find((x) => x.key === k);
    if (openEffect === k && g) selectStep(bestStep(g));
  } else if (step) selectStep(+step.dataset.step!);
  drawEffects(false);
});

// ---------- reached cards ----------
let shown = 0, reachIds: number[] = [];
function selectStep(i: number) {
  openStep = i;
  const e = result?.effects[i];
  if (!e) { $("reach").hidden = true; return; }
  reachIds = [...e.matchingCardIds].sort((a, b) => name(a).localeCompare(name(b)));
  $<HTMLInputElement>("reachFilter").value = "";
  shown = 0;
  const t = stepText(e);
  $("reach").hidden = false;
  $("reachTitle").textContent = reachIds.length ? `${reachIds.length.toLocaleString()} card${reachIds.length > 1 ? "s" : ""}` : "No catalogue card";
  $("reachSub").textContent = `${ROLE_WORD[e.role] ?? e.role}: ${t.what}${t.sub ? `, ${t.sub}` : ""}.`;
  drawChoice(e);
  drawGrid();
}
function filtered() {
  const f = $<HTMLInputElement>("reachFilter").value.trim().toLowerCase();
  return f ? reachIds.filter((id) => name(id).toLowerCase().includes(f)) : reachIds;
}
function drawGrid(more = false) {
  const ids = filtered();
  const e = result!.effects[openStep];
  if (!ids.length) {
    const board = e.source.filter((z) => z !== zone && zone !== "ALL");
    const ran = e.resolved.length ? ` In the test run it moved ${e.resolved.map((m) => `${name(m.code)} (${moveWord(m.from)} to ${moveWord(m.to)})`).join(", ")}.` : "";
    $("grid").innerHTML = `<li class="reach-empty">${esc(reachIds.length ? "No card matches this filter."
      : board.length ? `This step picks from ${board.map((z) => ZONE_WORD[z] ?? z).join(" or ")}, which holds the test board's cards, not the catalogue.${ran}`
      : !e.source.length ? `This step does not let the player choose a card.${ran}`
      : `This step does not choose a card from the ${ZONE_WORD[zone] ?? zone}. Try another zone above.`)}</li>`;
    $("more").hidden = true;
    return;
  }
  const from = more ? shown : 0;
  shown = Math.min(ids.length, (more ? shown : 0) + 120);
  const html = ids.slice(from, shown).map((id) => `<li><button type="button" data-id="${id}" title="Explore ${esc(name(id))}">
    <img src="${thumb(id)}" alt="" loading="lazy" width="96" height="140"><span>${esc(name(id))}</span></button></li>`).join("");
  if (more) $("grid").insertAdjacentHTML("beforeend", html); else { $("grid").innerHTML = html; $("grid").scrollTop = 0; }
  $("more").hidden = shown >= ids.length;
  $("more").textContent = `Show ${Math.min(120, ids.length - shown)} more of ${(ids.length - shown).toLocaleString()}`;
}
$("more").addEventListener("click", () => drawGrid(true));
$("reachFilter").addEventListener("input", () => drawGrid());
$("grid").addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest("button[data-id]") as HTMLElement | null; if (b) { open(+b.dataset.id!); scrollTo({ top: 0 }); } });

// ---------- the user's choice for the selected step ----------
function drawChoice(e: EffectResult) {
  const zoneOf = e.source[0];
  $("choice").hidden = !zoneOf;
  if (!zoneOf) return;
  const where = ZONE_WORD[zoneOf] ?? zoneOf;
  $("pickHelp").textContent = `Without a choice, the test player takes the first card offered. A card you choose is put in ${where} and picked here when the rules allow it.`;
  const p = picks.get(stepKey(e));
  $("pickNow").hidden = !p;
  if (!p) return;
  const honoured = e.chosen.includes(p.code);
  $("pickNow").innerHTML = `<img src="${thumb(p.code)}" alt=""><span>${esc(name(p.code))}</span>
    <button type="button" class="ghost" id="pickClear">Remove choice</button>
    ${honoured ? "" : `<span class="warn">${esc(`${name(p.code)} is not a legal choice here, so the test player took ${e.chosen.map(name).join(", ") || "the first card"} instead.`)}</span>`}`;
  $("pickClear").onclick = () => { picks.delete(stepKey(e)); analyse(true); };
}
combobox($<HTMLInputElement>("pickIn"), $("pickList"), null, (code) => {
  const e = result?.effects[openStep];
  if (!e || !e.source[0]) return;
  picks.set(stepKey(e), { action: e.actionKey, step: e.step, code, zone: e.source[0] });
  analyse(true);
});

// ---------- boot ----------
const EXAMPLES = ["Reinforcement of the Army", "One for One", "Monster Reborn", "Sangan", "Lonefire Blossom", "Sage with Eyes of Blue", "Mirror Force", "Pot of Avarice"];
ready.then(() => {
  $("examples").innerHTML = EXAMPLES.map((n) => rows.find((r) => r[9] === n)).filter(Boolean)
    .map((r) => `<button type="button" data-id="${r![0]}"><img src="${thumb(r![0])}" alt="" width="24" height="35">${esc(r![9])}</button>`).join("");
});
$("examples").addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest("button") as HTMLElement | null; if (b) open(+b.dataset.id!); });

function fromUrl() {
  const p = new URLSearchParams(location.search);
  const z = p.get("zone");
  if (z && ZONES.some(([k]) => k === z)) { zone = z; zonesEl.querySelectorAll("button").forEach((x) => x.setAttribute("aria-checked", String(x.dataset.z === zone))); }
  const id = Number(p.get("card"));
  if (id) open(id, false);
  else { cardId = 0; $("empty").hidden = false; $("card").hidden = $("effects").hidden = $("reach").hidden = true; }
}
addEventListener("popstate", fromUrl);
fromUrl();

host.request("HANDSHAKE", {}).then((r) => {
  const d: any = r.data;
  $("engine").classList.add(r.status === "success" ? "ready" : "failed");
  $("engineText").textContent = r.status === "success" ? `Engine ready, ${d.cards.toLocaleString()} cards` : `Engine failed: ${r.error?.message}`;
});
