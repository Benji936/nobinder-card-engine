// Combo video, the DOM side: draws Show's playback into a canvas, step by step, and records it with MediaRecorder
// (MP4 where the browser records it, else WebM). Real time: a 20-step combo takes ~40 s to record. The layout,
// timing and animation maths are in video.ts (tested).
// Card art comes from the R2 mirror with crossOrigin="anonymous": the canvas must stay clean to be recorded, so an
// image the server sends without CORS headers is drawn as a name tile instead of tainting it.
import { cardImage, cardThumb } from "../images.ts";
import { FPS, SHOW_MS, END_MS, faceDown, fileName, fit, flyEase, keyBox, layout, lerp, pickType, placeKey, progress, script, segments, sideways, stepAt, wrap, type Aspect, type Box, type Layout } from "./video.ts";

/** One step as recorded: the board after it, the events that led there, its caption. */
export interface Shot { board: any; events: any[]; card: number | null; label: string; text: string }

const C = { bg: "#111214", panel: "#191B1E", well: "#0E0F11", line: "#3A3E45", ink: "#ECEDEF", muted: "#9A9EA6", primary: "#FF6A3D", opp: "#FB7185" };
const FONT = "Barlow, system-ui, sans-serif", HEAD = `"Barlow Semi Condensed", ${FONT}`;

type Img = HTMLImageElement | null;
function loadImg(url: string): Promise<Img> {
  return new Promise((res) => {
    const i = new Image();
    i.crossOrigin = "anonymous"; // no CORS header → onerror → a name tile (never a tainted canvas)
    i.onload = () => res(i); i.onerror = () => res(null);
    i.src = url;
  });
}

function rr(g: CanvasRenderingContext2D, b: Box, r = 4) { g.beginPath(); g.roundRect(b.x, b.y, b.w, b.h, r); }

export async function recordVideo(o: { name: string; shots: Shot[]; opp: number[]; nameOf: (c: number) => string; aspect: Aspect; signal: AbortSignal; onProgress: (f: number) => void }): Promise<{ blob: Blob; file: string }> {
  const kind = pickType((t) => MediaRecorder.isTypeSupported(t));
  if (!kind) throw new Error("This browser can't record video.");
  const L: Layout = layout(o.aspect), shots = o.shots, N = shots.length;
  const cues = shots.map((s, i) => (i ? script(s.events) : []));

  // card art: thumbnails on the table, the full card for the big one
  const thumbs = new Map<number, Img>(), fulls = new Map<number, Img>();
  const codes = new Set<number>(o.opp);
  for (const s of shots) {
    const P = s.board.players[0];
    for (const c of [...P.monsters, ...P.spells, ...P.hand, P.grave.at(-1), P.banished.at(-1)]) if (c?.code) codes.add(c.code);
    for (const e of s.events) for (const c of [e.card, e.code, ...(e.drawn ?? []).map((d: any) => d.code)]) if (c) codes.add(c);
  }
  await Promise.all([
    ...[...codes].map(async (c) => thumbs.set(c, await loadImg(cardThumb(c)))),
    ...[...new Set(shots.map((s) => s.card).filter((c): c is number => !!c))].map(async (c) => fulls.set(c, await loadImg(cardImage(c)))),
  ]);
  if (o.signal.aborted) throw new DOMException("Cancelled", "AbortError");
  await document.fonts?.ready;

  const cv = document.createElement("canvas");
  cv.width = L.W; cv.height = L.H;
  const g = cv.getContext("2d")!;

  const back = (b: Box) => {
    rr(g, b, 4); g.fillStyle = "#3b2414"; g.fill();
    g.lineWidth = 2; g.strokeStyle = "#6b4426"; g.stroke();
    const p = Math.min(b.w, b.h) * 0.14; rr(g, { x: b.x + p, y: b.y + p, w: b.w - 2 * p, h: b.h - 2 * p }, 3); g.strokeStyle = "#8a5a32"; g.stroke();
  };
  const tile = (code: number, b: Box) => {
    rr(g, b, 4); g.fillStyle = "#26292F"; g.fill(); g.lineWidth = 1; g.strokeStyle = C.line; g.stroke();
    const fs = Math.max(9, Math.round(b.w / 7));
    g.font = `600 ${fs}px ${FONT}`; g.fillStyle = C.ink; g.textAlign = "center"; g.textBaseline = "middle";
    const lines = wrap(o.nameOf(code), b.w - 8, (s) => g.measureText(s).width, Math.max(1, Math.floor((b.h - 8) / (fs * 1.2))));
    lines.forEach((l, i) => g.fillText(l, b.x + b.w / 2, b.y + b.h / 2 + (i - (lines.length - 1) / 2) * fs * 1.2));
    g.textAlign = "left"; g.textBaseline = "alphabetic";
  };
  /** A card centred at (x, y), w × h upright, turned `rot` degrees. */
  const card = (code: number | null, x: number, y: number, w: number, h: number, rot = 0, down = false, big = false) => {
    g.save(); g.translate(x, y); g.rotate((rot * Math.PI) / 180);
    const b = { x: -w / 2, y: -h / 2, w, h }, im = code && !down ? (big ? fulls.get(code) ?? thumbs.get(code) : thumbs.get(code)) : null;
    if (!code || down) back(b);
    else if (im) { g.save(); rr(g, b, Math.max(2, w * 0.03)); g.clip(); g.drawImage(im, b.x, b.y, w, h); g.restore(); }
    else tile(code, b);
    g.restore();
  };
  const well = (b: Box, label = "") => {
    rr(g, b, 4); g.fillStyle = C.well; g.fill(); g.lineWidth = 1; g.strokeStyle = C.line; g.stroke();
    if (label) { g.font = `600 ${Math.round(b.w / 6.5)}px ${FONT}`; g.fillStyle = "#5c6068"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(label, b.x + b.w / 2, b.y + b.h / 2); g.textAlign = "left"; g.textBaseline = "alphabetic"; }
  };
  const text = (s: string, x: number, y: number, font: string, color: string, maxW?: number) => { g.font = font; g.fillStyle = color; g.fillText(s, x, y, maxW); };

  const LABEL: Record<string, string> = { "4.5": "EMZ", "4.6": "EMZ", "8.5": "Field", p1: "Deck", p16: "GY", p32: "Banished", p64: "Extra" };
  for (let i = 0; i < 5; i++) { LABEL[`4.${i}`] = `M${i + 1}`; LABEL[`8.${i}`] = `S${i + 1}`; }

  function frame(t: number) {
    const { i, t: lt } = stepAt(t, N), s = shots[i], P = s.board.players[0], prevHand = i ? shots[i - 1].board.players[0].hand : P.hand;
    const cs = cues[i];
    g.fillStyle = C.bg; g.fillRect(0, 0, L.W, L.H);

    // progress, title
    g.fillStyle = C.line; g.fillRect(L.prog.x, L.prog.y, L.prog.w, L.prog.h);
    g.fillStyle = C.primary; g.fillRect(L.prog.x, L.prog.y, L.prog.w * Math.min(1, t / segments(N).total), L.prog.h);
    text(o.name, L.title.x, L.title.y + 28, `600 30px ${HEAD}`, C.ink, L.title.w);

    // the step's card, big, and its caption (Show's caption: "Step 3 of 12" and what was done)
    const fade = Math.min(1, lt / 200);
    well(L.hero);
    if (s.card) { g.globalAlpha = fade; card(s.card, L.hero.x + L.hero.w / 2, L.hero.y + L.hero.h / 2, L.hero.w, L.hero.h, 0, false, true); g.globalAlpha = 1; }
    else { g.font = `600 22px ${HEAD}`; g.fillStyle = C.muted; g.textAlign = "center"; g.fillText(i ? "" : "Start", L.hero.x + L.hero.w / 2, L.hero.y + L.hero.h / 2); g.textAlign = "left"; }
    text(s.label, L.cap.x, L.cap.y + 22, `500 18px ${FONT}`, C.muted, L.cap.w);
    g.font = `600 ${o.aspect === "16:9" ? 24 : 28}px ${HEAD}`;
    const lh = o.aspect === "16:9" ? 29 : 34, lines = wrap(s.text, L.cap.w, (x) => g.measureText(x).width, Math.floor((L.cap.h - 36) / lh));
    g.fillStyle = C.ink; lines.forEach((l, k) => g.fillText(l, L.cap.x, L.cap.y + 56 + k * lh));

    // opponent strip (they never act during your turn: their floodgates and pre-turn cards)
    if (o.opp.length) {
      text("Opponent", L.opp.x, L.opp.y + 26, `600 16px ${FONT}`, C.opp);
      o.opp.forEach((c, k) => card(c, L.opp.x + 100 + k * 34, L.opp.y + L.opp.h / 2, 27, 39));
    }

    // cards still in flight hide the card already drawn where they land (anim.ts fly)
    const hidden = new Set<string>();
    for (const c of cs) if (c.fx === "fly" && progress(c, lt) < 1 && ![16, 32, 1, 64].includes(c.toLoc)) { const k = placeKey(c.to, P.hand); if (k) hidden.add(k); }
    const pulseAt = (k: string) => cs.find((c) => c.fx !== "fly" && placeKey(c.where, P.hand) === k && lt >= c.at && lt < c.at + c.ms);

    const put = (k: string, b: Box, code: number | null, position = 1) => {
      if (hidden.has(k)) return;
      const side = k[0] === "4" && sideways(position), f = fit(side ? { x: b.x, y: b.y + (b.h - b.w) / 2, w: b.w, h: b.w * 0.72 } : b);
      let w = f.w, h = f.h, glow = 0;
      const p = pulseAt(k);
      if (p) {
        const q = (lt - p.at) / p.ms;
        if (p.fx === "activate") { const a = q < 0.35 ? q / 0.35 : (1 - q) / 0.65; w *= 1 + 0.07 * a; h *= 1 + 0.07 * a; glow = a; }
        if (p.fx === "flip") w *= 1 - 0.85 * (q < 0.5 ? q / 0.5 : (1 - q) / 0.5);
      }
      if (glow) { g.save(); g.shadowColor = C.primary; g.shadowBlur = 24 * glow; }
      card(code, f.x, f.y, w, h, side ? 90 : 0, faceDown(position));
      if (glow) g.restore();
    };

    // the mat: zones, piles (top card, count)
    for (const [k, b] of Object.entries(L.zones)) {
      well(b, LABEL[k]);
      const [loc, sq] = k.split(".").map(Number);
      if (k[0] === "p") {
        const n = { p1: P.deck, p64: P.extra, p16: P.grave.length, p32: P.banished.length }[k] ?? 0, top = k === "p16" ? P.grave.at(-1) : k === "p32" ? P.banished.at(-1) : null;
        if (n) put(k, b, top?.code ?? null);
        if (n) { const f = `600 15px ${FONT}`; g.font = f; const s2 = n.toLocaleString(), w = g.measureText(s2).width + 12; rr(g, { x: b.x + b.w - w - 4, y: b.y + b.h - 24, w, h: 20 }, 10); g.fillStyle = "rgba(0,0,0,.75)"; g.fill(); text(s2, b.x + b.w - w + 2, b.y + b.h - 9, f, C.ink); }
      } else {
        const c = (loc === 4 ? P.monsters : P.spells)[sq];
        if (c) put(k, b, c.code, c.position);
      }
    }
    for (const c of cs) if (c.fx === "summon" && lt >= c.at && lt < c.at + c.ms) {
      const b = keyBox(L, placeKey(c.where, P.hand), P.hand.length); if (!b) continue;
      const q = 1 - (1 - (lt - c.at) / c.ms) ** 2, d = 22 * q; // ease-out
      g.lineWidth = 3; g.strokeStyle = `rgba(255,106,61,${0.95 * (1 - q)})`; rr(g, { x: b.x - d, y: b.y - d, w: b.w + 2 * d, h: b.h + 2 * d }, 6 + d); g.stroke();
    }
    // the hand
    text(`Hand ${P.hand.length}`, L.handRow.x, L.handRow.y - 8, `600 15px ${FONT}`, C.muted);
    P.hand.forEach((c: any, k: number) => put(`h${k}`, keyBox(L, `h${k}`, P.hand.length)!, c.code));

    // flying cards, last: from where they were (previous board) to where they went (this one)
    for (const c of cs) {
      if (c.fx !== "fly") continue;
      const p = progress(c, lt);
      if (p >= 1) continue;
      const a = keyBox(L, placeKey(c.from, prevHand), prevHand.length), b = keyBox(L, placeKey(c.to, P.hand), P.hand.length);
      if (!a || !b) continue;
      const A = fit(a), B = fit(b), e = flyEase(p);
      const end = c.toLoc === 16 ? { gray: 0.7 } : c.toLoc === 32 ? { alpha: 0 } : c.toLoc === 1 || c.toLoc === 64 ? { alpha: 0.3 } : {};
      g.save();
      g.globalAlpha = lerp(1, (end as any).alpha ?? 1, e);
      if ((end as any).gray) g.filter = `grayscale(${0.7 * e}) brightness(${1 - 0.2 * e})`;
      card(c.card, lerp(A.x, B.x, e), lerp(A.y, B.y, e), lerp(A.w, B.w, e), lerp(A.h, B.h, e), lerp(A.rot, B.rot, e));
      g.restore();
    }
  }

  const total = segments(N, SHOW_MS, END_MS).total;
  frame(0);
  const rec = new MediaRecorder(cv.captureStream(FPS), { mimeType: kind.type, videoBitsPerSecond: 5_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<void>((res) => { rec.onstop = () => res(); });
  rec.start(1000);
  const t0 = performance.now();
  // setTimeout, not requestAnimationFrame: rAF stops in a hidden iframe. Shortcut: a hidden tab still slows timers
  // down (frames drop, the video keeps its length); recording off-screen faster than real time needs WebCodecs + a muxer.
  await new Promise<void>((res) => {
    const tick = () => {
      if (o.signal.aborted) return res();
      const t = performance.now() - t0;
      frame(Math.min(t, total)); o.onProgress(Math.min(1, t / total));
      if (t >= total) res(); else setTimeout(tick, 1000 / FPS);
    };
    tick();
  });
  rec.stop(); await done;
  if (o.signal.aborted) throw new DOMException("Cancelled", "AbortError");
  return { blob: new Blob(chunks, { type: kind.type.split(";")[0] }), file: fileName(o.name, kind.ext) };
}

// ---------- the dialog: format, record (progress + cancel), download ----------
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Opens the "Download video" dialog. `collect` gets every step's board (it replays the combo in the engine); `after`
 * runs once the dialog closes when `collect` ran (main.ts puts the engine back on the step being shown).
 */
export function openVideoDialog(o: { name: string; steps: number; opp: number[]; nameOf: (c: number) => string; collect: (onStep: (n: number) => void) => Promise<Shot[]>; after: () => Promise<void> }) {
  const can = typeof MediaRecorder !== "undefined" && !!HTMLCanvasElement.prototype.captureStream && pickType((t) => MediaRecorder.isTypeSupported(t));
  const secs = Math.round(segments(o.steps).total / 1000);
  const d = document.createElement("dialog");
  d.className = "vid"; d.setAttribute("aria-labelledby", "vidT");
  d.innerHTML = `<h2 id="vidT">Download a video</h2>
    <p class="muted">Show's playback of “${esc(o.name)}”, ${o.steps - 1} step(s), about ${secs} s. It records in real time: keep this tab open and visible.</p>
    ${can ? `<fieldset class="vidfmt"><legend>Format</legend>
      <label><input type="radio" name="vidA" value="16:9" checked><span>Landscape <small>16:9 · 1280×720</small></span></label>
      <label><input type="radio" name="vidA" value="9:16"><span>Phone <small>9:16 · 720×1280</small></span></label></fieldset>` : `<p class="err">This browser can't record video. Try a recent Chrome, Edge, Firefox or Safari.</p>`}
    <div class="vidrun" hidden><progress max="1" value="0"></progress><p class="vidst" role="status"></p></div>
    <div class="viddone" hidden><video controls playsinline></video><p class="muted small">If the download didn't start, use the button, or right-click the video to save it.</p></div>
    <div class="row"><button type="button" class="btn" data-v="close">Close</button>${can ? `<button type="button" class="btn gold" data-v="go">Record</button>` : ""}</div>`;
  document.body.append(d);
  let ac: AbortController | null = null, collected = false, url = "";
  const $ = <T extends HTMLElement>(s: string) => d.querySelector(s) as T;
  const st = (s: string) => { $<HTMLElement>(".vidst").textContent = s; };
  const close = async () => {
    ac?.abort(); d.close(); d.remove();
    if (url) setTimeout(() => URL.revokeObjectURL(url), 60_000);
    if (collected) await o.after();
  };
  const download = (file: string) => { const a = document.createElement("a"); a.href = url; a.download = file; a.click(); };
  d.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  d.addEventListener("click", async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-v]");
    if (!b) return;
    e.stopPropagation();
    if (b.dataset.v === "close") return close();
    if (b.dataset.v === "save") { download(b.dataset.file!); return; }
    if (b.dataset.v !== "go") return;
    const aspect = ($<HTMLInputElement>("input[name=vidA]:checked")?.value ?? "16:9") as Aspect;
    ac = new AbortController();
    const go = $<HTMLButtonElement>("[data-v=go]"), cl = $<HTMLButtonElement>("[data-v=close]");
    go.hidden = true; cl.textContent = "Cancel"; $<HTMLElement>(".vidfmt").hidden = true; $<HTMLElement>(".vidrun").hidden = false;
    const bar = $<HTMLProgressElement>("progress");
    try {
      collected = true;
      const shots = await o.collect((n) => { st(`Preparing step ${n} of ${o.steps - 1}…`); bar.value = (n / o.steps) * 0.1; });
      if (ac.signal.aborted) return;
      st("Loading the card images…");
      const r = await recordVideo({ name: o.name, shots, opp: o.opp, nameOf: o.nameOf, aspect, signal: ac.signal,
        onProgress: (f) => { bar.value = 0.1 + f * 0.9; st(`Recording… ${Math.round(f * secs)} s of ${secs} s`); } });
      url = URL.createObjectURL(r.blob);
      $<HTMLElement>(".vidrun").hidden = true; $<HTMLElement>(".viddone").hidden = false;
      $<HTMLVideoElement>("video").src = url;
      cl.textContent = "Close";
      cl.insertAdjacentHTML("afterend", `<button type="button" class="btn gold" data-v="save" data-file="${esc(r.file)}">Download ${esc(r.file.split(".").pop()!.toUpperCase())}</button>`);
      download(r.file);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      st(`Recording failed: ${(err as Error).message}`); cl.textContent = "Close";
    }
  });
  d.showModal();
}
