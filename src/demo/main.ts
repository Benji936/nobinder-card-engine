// Technical demo UI. Talks to the engine only through EngineHost (Worker + JSON protocol).
import { EngineHost } from "../host.ts";
import { startBridge } from "../bridge.ts";
import type { Action, Response } from "../protocol.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const host = new EngineHost();
const logEl = $("log");
const log = (l: string) => { logEl.textContent = `${new Date().toISOString().slice(11, 23)} ${l}\n${logEl.textContent}`.slice(0, 20000); };
host.onLog = log;
startBridge(host, log);

type Row = [number, number, number[], number, number, number, number, number, number, string, number];
let rows: Row[] = [];
const names = new Map<number, string>();
fetch("data/cards.json").then((r) => r.json()).then((r: Row[]) => { rows = r; r.forEach((x) => names.set(x[0], x[9])); });
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const nm = (id: number) => esc(names.get(id) ?? "#" + id);

const TABS: { id: string; label: string; action: Action; multi?: boolean; source?: boolean; act?: boolean; hint: string }[] = [
  { id: "effects", label: "1. Effect Explorer", action: "GET_CARD_EFFECTS", source: true, hint: "Runs the card's script, takes every action the engine offers, and lists each selection prompt and move. Source ALL tries every zone (slow)." },
  { id: "search", label: "2. Search Finder", action: "GET_SEARCHABLE_CARDS", source: true, hint: "Cards the effect adds to the hand (HINTMSG_ATOHAND / CATEGORY_TOHAND), from the chosen zone." },
  { id: "spsummon", label: "3. Special Summon Finder", action: "GET_SUMMONABLE_CARDS", source: true, hint: "Monsters the effect can Special Summon from the chosen zone." },
  { id: "move", label: "4. Card Movement Finder", action: "GET_MOVABLE_CARDS", source: true, act: true, hint: "Every card the effect can move, labelled COST / TARGET / EFFECT from the engine's own reasons." },
  { id: "materials", label: "5. Material & Summon Finder", action: "GET_POSSIBLE_SUMMONS", multi: true, hint: "Pick up to 5 monsters. They are placed face-up on the field; every Extra Deck monster is placed in the Extra Deck; the engine lists what its procedures allow." },
  { id: "reverse", label: "6. Reverse Relations", action: "GET_REVERSE_RELATIONS", hint: "Looks up the relation index built offline (npm run index). Only cards in the index are covered." },
  { id: "perf", label: "7. Performance & Debug", action: "HANDSHAKE", hint: "Engine load timings, versions, worker restarts. 'Run' also times the selected card against pools of 100 / 1000 / 5000 cards." },
];
let tab = TABS[0];
let selected: number[] = [];
let running: string | null = null;

const tabsEl = $("tabs");
for (const t of TABS) {
  const b = document.createElement("button");
  b.textContent = t.label; b.setAttribute("role", "tab"); b.dataset.id = t.id;
  b.onclick = () => { tab = t; render(); };
  tabsEl.append(b);
}
function render() {
  for (const b of tabsEl.querySelectorAll("button")) b.setAttribute("aria-selected", String(b.dataset.id === tab.id));
  $("srcLabel").hidden = !tab.source; $("actLabel").hidden = !tab.act;
  $("hint").textContent = tab.hint;
  if (!tab.multi && selected.length > 1) selected = selected.slice(-1);
  $("selected").innerHTML = selected.map((id) => `<span>${nm(id)} <small>${id}</small> <button data-id="${id}" aria-label="remove">×</button></span>`).join("");
  for (const b of $("selected").querySelectorAll("button")) (b as HTMLButtonElement).onclick = () => { selected = selected.filter((x) => x !== +b.dataset.id!); render(); };
}
render();

$<HTMLInputElement>("search").oninput = (e) => {
  const q = (e.target as HTMLInputElement).value.trim().toLowerCase();
  const hits = q.length < 2 ? [] : rows.filter((r) => !r[1] && (String(r[0]) === q || r[9].toLowerCase().includes(q))).slice(0, 12);
  $("suggest").innerHTML = hits.map((r) => `<div data-id="${r[0]}">${esc(r[9])} <small class="muted">${r[0]}</small></div>`).join("");
  for (const d of $("suggest").querySelectorAll("div")) (d as HTMLElement).onclick = () => {
    const id = +(d as HTMLElement).dataset.id!;
    selected = tab.multi ? [...new Set([...selected, id])].slice(0, 5) : [id];
    $("suggest").innerHTML = ""; $<HTMLInputElement>("search").value = ""; render();
  };
};

function pool(): number[] | undefined {
  const n = +$<HTMLInputElement>("poolSize").value;
  if (!n) return undefined;
  const all = rows.filter((r) => !(r[3] & 0x4000) && !r[1]).map((r) => r[0]);
  const step = Math.max(1, Math.floor(all.length / n));
  return all.filter((_, i) => i % step === 0).slice(0, n);
}

async function call(action: Action, payload: any): Promise<Response> {
  const timeoutMs = +$<HTMLInputElement>("timeout").value || 120_000;
  const requestId = `ui-${Date.now()}`;
  running = requestId; ($("cancel") as HTMLButtonElement).disabled = false;
  log(`→ ${action} ${JSON.stringify(payload).slice(0, 120)}`);
  const res = await host.request(action, { ...payload, timeoutMs: timeoutMs - 2000 }, { requestId, timeoutMs, onProgress: (p) => { $("meta").textContent = `running… ${p.stage} ${p.done}/${p.total}`; } });
  running = null; ($("cancel") as HTMLButtonElement).disabled = true;
  log(`← ${res.status} ${res.metadata.executionTimeMs} ms complete=${res.metadata.complete}${res.error ? " " + res.error.message : ""}`);
  return res;
}

$("cancel").onclick = () => running && host.cancel(running);
$("run").onclick = async () => {
  if (tab.id === "perf") return perf();
  if (!selected.length) { $("meta").textContent = "Select a card first."; return; }
  const payload = tab.multi ? { materials: selected } : { cardId: selected[0], source: tab.source ? $<HTMLSelectElement>("source").value : undefined, pool: pool() };
  const res = await call(tab.action, payload);
  show(res);
};

function show(res: Response) {
  $("json").textContent = JSON.stringify(res, null, 2).slice(0, 400_000);
  const m = res.metadata;
  $("meta").innerHTML = `status <b>${res.status}</b> · ${m.executionTimeMs} ms · complete <span class="tag ${m.complete ? "SCENARIO_VALIDATED" : "INCOMPLETE"}">${m.complete}</span> · ${m.engineVersion} · ${m.scriptsVersion}${(m as any).cached ? " · from cache" : ""}`;
  if (res.status !== "success") { $("results").innerHTML = `<p>${esc(res.error?.code)}: ${esc(res.error?.message)}</p>`; return; }
  const d: any = res.data;
  const list = (ids: number[]) => ids.length > 60 ? `${ids.slice(0, 60).map(nm).join(", ")} … <b>+${ids.length - 60}</b>` : ids.map(nm).join(", ") || "<i>none</i>";
  if (tab.id === "materials") {
    $("results").innerHTML = `<p>${d.results.length} summonable from a pool of ${d.poolSize} Extra Deck monsters${d.incompleteReasons.length ? " — " + esc(d.incompleteReasons.join("; ")) : ""}</p><table><tr><th>Monster</th><th>Method</th><th>Materials used (replay)</th></tr>${d.results.map((r: any) => `<tr><td>${nm(r.code)}</td><td><span class="tag MATERIAL">${r.method}</span></td><td>${r.materialsUsed ? r.materialsUsed.map(nm).join(" + ") + (r.summoned ? " ✓" : " (not summoned)") : "<i>not replayed</i>"}</td></tr>`).join("")}</table>`;
    return;
  }
  if (tab.id === "reverse") {
    $("results").innerHTML = `<p>${esc(d.note ?? "")} (${d.coverage?.analysedCards ?? 0} cards indexed)</p><table><tr><th>From</th><th>Action</th><th>Role</th><th>Zone</th></tr>${(d.relations ?? []).map((r: any) => `<tr><td>${nm(r.from)}</td><td>${r.action}</td><td>${r.role}</td><td>${r.zone}</td></tr>`).join("")}</table>`;
    return;
  }
  let effects = d.effects as any[];
  if (tab.act && $<HTMLSelectElement>("action").value) effects = effects.filter((e) => e.action === $<HTMLSelectElement>("action").value);
  $("results").innerHTML = `
    <h3>${nm(d.cardId)}</h3>
    ${d.incompleteReasons.length ? `<p class="tag INCOMPLETE">incomplete: ${esc(d.incompleteReasons.join(" · "))}</p>` : ""}
    <details ${tab.id === "effects" ? "open" : ""}><summary>${d.registeredEffects.length} effects registered by initial_effect (Lua probe)</summary>
    <table><tr><th>#</th><th>Type</th><th>Category</th><th>Range</th><th>cond/cost/target/op</th><th>Count limit</th></tr>
    ${d.registeredEffects.map((e: any, i: number) => `<tr><td>${i}</td><td>${e.typeNames.join(" ")}</td><td>${e.categoryNames.join(" ")}</td><td>${e.rangeNames.join(" ")}</td><td>${[e.hasCondition, e.hasCost, e.hasTarget, e.hasOperation].map((x) => (x ? "✓" : "·")).join(" ")}</td><td>${e.countLimit ?? ""}</td></tr>`).join("")}</table></details>
    <table><tr><th>Branch</th><th>Trigger</th><th>Role</th><th>Action</th><th>From → To</th><th>Qty</th><th>Status</th><th>Matching cards</th></tr>
    ${effects.map((e) => `<tr><td>${e.branch}${e.options.length ? ` opt ${e.options}` : ""}${e.effectIndex != null ? ` · eff ${e.effectIndex}` : ""}</td><td>${e.trigger}</td><td><span class="tag ${e.role}">${e.role}</span></td><td>${e.action}</td><td>${e.source.join("|") || "—"} → ${e.destination ?? "—"}</td><td>${e.quantity.min}-${e.quantity.max}</td><td><span class="tag ${e.validation}">${e.validation}</span></td><td>${e.matchingCardIds.length} — ${list(e.matchingCardIds)}${e.limitations.length ? `<br><small class="muted">${esc(e.limitations.join(" · "))}</small>` : ""}</td></tr>`).join("")}
    </table>
    ${d.unexploredEffects.length ? `<p>Not explored: ${d.unexploredEffects.map((u: any) => `eff ${u.effectIndex} <span class="tag ${u.validation}">${u.validation}</span> ${esc(u.reason)}`).join("<br>")}</p>` : ""}`;
}

async function perf() {
  const hs = await call("HANDSHAKE", {});
  const d: any = hs.data;
  let html = `<h3>Engine</h3><pre>${esc(JSON.stringify({ ...d, restarts: host.restarts }, null, 2))}</pre>`;
  if (selected[0]) {
    html += `<h3>${nm(selected[0])} vs pool size (source ${$<HTMLSelectElement>("source").value}, cache bypassed)</h3><table><tr><th>pool</th><th>ms</th><th>matches</th></tr>`;
    for (const n of [100, 1000, 5000]) {
      $<HTMLInputElement>("poolSize").value = String(n);
      const r = await call("GET_CARD_EFFECTS", { cardId: selected[0], source: $<HTMLSelectElement>("source").value, pool: pool(), noCache: true });
      html += `<tr><td>${n}</td><td>${r.metadata.executionTimeMs}</td><td>${(r.data as any)?.effects?.map((e: any) => e.matchingCardIds.length).join("/") ?? r.status}</td></tr>`;
      $("results").innerHTML = html + "</table>";
    }
    $<HTMLInputElement>("poolSize").value = "";
    html += "</table>";
  }
  $("results").innerHTML = html;
  $("json").textContent = JSON.stringify(hs, null, 2);
}

host.request("HANDSHAKE", {}).then((r) => {
  const d: any = r.data;
  $("status").textContent = r.status === "success" ? `ready · ${d.cards} cards · download ${Math.round(d.timing.downloadMs)} ms · wasm init ${Math.round(d.timing.wasmInitMs)} ms` : `engine failed: ${r.error?.message}`;
  log(`handshake ${r.status}`);
});
