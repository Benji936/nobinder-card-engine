import { DiscordSDK } from "@discord/embedded-app-sdk";

const { VITE_DISCORD_CLIENT_ID: ID, VITE_ENGINE: ENGINE, VITE_IMG: IMG } = import.meta.env;
const SOURCE = "https://github.com/Benji936/nobinder-card-engine/tree/spike/discord-test";
const out = document.getElementById("out"), rows = new Map(), t0 = performance.now();
const secs = () => `${((performance.now() - t0) / 1000).toFixed(1)} s`;

/** ok: true, false, or null for "no verdict". */
function put(name, value, ok = null) {
  if (!rows.has(name)) {
    const tr = out.insertRow();
    tr.insertCell().textContent = name;
    rows.set(name, tr.insertCell());
  }
  const cell = rows.get(name);
  cell.textContent = value;
  cell.className = ok == null ? "" : ok ? "ok" : "bad";
}
const attempt = async (name, fn) => { try { put(name, (await fn()) ?? "works", true); } catch (e) { put(name, String(e?.message ?? e), false); } };

let blocked = 0;
const watch = (doc, where) => doc.addEventListener("securitypolicyviolation", (e) => put(`Blocked ${++blocked}`, `${where}: ${e.effectiveDirective} ${e.blockedURI}`, false));
watch(document, "page");

// 40 cards with an easy first move
const DECK = [9674034, 48452496, 14558127, 97268402, 59438930, 10045474, 85106525, 73628505, 24224830, 27204311, 94145021, 46986414, 89631139].flatMap((id) => [id, id, id]).concat(24224830).slice(0, 40);

put("Device", `${innerWidth}×${innerHeight}, ${/Mobi|Android|iPhone/.test(navigator.userAgent) ? "phone" : "computer"}`);
put("Engine ready", "waiting…");
const earlier = await globalThis.caches?.keys().catch(() => []) ?? [];
put("Opened before here", earlier.length ? "yes: times below are warm" : "no: times below are cold");

const frame = document.createElement("iframe");
frame.title = "Combo simulator";
frame.allow = "clipboard-write";
frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups allow-modals allow-downloads");
frame.src = `${ENGINE}?parentOrigin=${encodeURIComponent(location.origin)}`;
frame.onload = () => { try { watch(frame.contentDocument, "engine"); } catch (e) { put("Engine frame", String(e), false); } };
document.getElementById("sim").append(frame);
const late = setTimeout(() => put("Engine ready", "no answer after 20 s", false), 20000);

addEventListener("message", (e) => {
  if (e.origin !== location.origin) return;
  const m = e.data;
  if (m?.probe) return put(m.probe, m.value, m.ok);
  if (e.source !== frame.contentWindow) return;
  if (m?.type === "sim:ready") {
    clearTimeout(late);
    put("Engine ready", secs(), true);
    frame.contentWindow.postMessage({ type: "sim:open", v: 1, deck: { main: DECK, extra: [] }, format: { region: "TCG", banlist: null }, combo: null, mode: "edit", cards: "deck", offers: [], locale: "en", name: "Discord test" }, location.origin);
  }
  if (m?.type === "sim:loading" && m.phase === "deck" && m.pct === 100) put("Field on screen", secs(), true);
  if (m?.type === "sim:dirty" && m.dirty && !rows.has("First change")) put("First change", secs(), true);
  if (m?.type === "sim:error") put("Engine error", `${m.code}: ${m.message}`, false);
});

document.getElementById("link").onclick = () => attempt("Link through Discord", async () => {
  if (!sdk) throw new Error("not inside Discord");
  const r = await sdk.commands.openExternalLink({ url: SOURCE });
  return r?.opened === false ? "refused by you" : "opened";
});

attempt("WebAssembly", async () => { await WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); });
attempt("Card image", () => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(`${i.naturalWidth}×${i.naturalHeight}`); i.onerror = () => no(new Error("did not load")); i.src = `${IMG}/cards_thumb/46986414.webp`; }));
attempt("Saved files", async () => { const c = await caches.open("nobinder-test"); await c.put("/x", new Response("1")); await caches.delete("nobinder-test"); });

let sdk = null;
if (!new URLSearchParams(location.search).has("frame_id")) put("Discord", "not inside Discord");
else put("Discord", "waiting…"), attempt("Discord", async () => { const s = new DiscordSDK(ID); await s.ready(); sdk = s; return `connected, ${s.platform}`; });
