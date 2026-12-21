// Animations for what an answer did, read from the engine's events: a card flies from where it was to where it went
// (tinted by the destination), summons flash their zone, activations pulse the card. Going back (undo, an earlier step)
// flies the same cards back where they came from (`rewind`). Off with prefers-reduced-motion.
type Where = { controller: number; location: number; sequence: number };

const q = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The element that stands for a place on the table (zone, pile, hand card); the opponent strip for their side. */
export function placeEl(w: Where): HTMLElement | null {
  if (w.controller === 1) return q("#opp");
  const loc = w.location;
  if (loc & 0x80) return q(`[data-z="0.4.${w.sequence}"]`); // Xyz material: under its monster
  if (loc === 2) return q(`#hand [data-card="0.2.${w.sequence}"]`) ?? q("#hand li:last-child") ?? q("#hand");
  if (loc === 4 || loc === 8) return q(`[data-z="0.${loc}.${w.sequence}"]`);
  if (loc === 0x100) return q(`[data-z="0.8.5"]`);
  if (loc === 1 || loc === 16 || loc === 32 || loc === 64) return q(`[data-pile="${loc}"]`);
  return null;
}

/** Before the new board is drawn: where each moving card starts. */
export function capture(events: any[]): (DOMRect | null)[] {
  if (reduced()) return [];
  return events.map((e) => {
    if (e.name === "MOVE") return placeEl(e.from)?.getBoundingClientRect() ?? null;
    if (e.name === "DRAW") return placeEl({ controller: e.player, location: 1, sequence: 0 })?.getBoundingClientRect() ?? null;
    return null;
  });
}

const END: Record<number, Keyframe> = {
  16: { filter: "grayscale(.7) brightness(.8)" }, // GY
  32: { filter: "blur(2px) brightness(1.6)", opacity: 0 }, // banished
  1: { opacity: 0.3 }, 64: { opacity: 0.3 }, // back into the Deck / Extra Deck
};

/** The card that fits a place, centred; a landscape place (Defense monster) holds it turned 90°. */
function fit(r: DOMRect) {
  const rot = r.width > r.height ? 90 : 0, [W, H] = rot ? [r.height, r.width] : [r.width, r.height];
  const w = Math.min(W, H * 0.69) || 60;
  return { w, h: w / 0.69, x: r.left + r.width / 2, y: r.top + r.height / 2, rot };
}

function fly(from: DOMRect, toEl: HTMLElement, html: string, delay: number, toLoc: number, ms: number) {
  const to = toEl.getBoundingClientRect();
  if (!from.width || !to.width) return;
  const a = fit(from), b = fit(to);
  const g = document.createElement("div");
  g.className = "fly";
  g.innerHTML = html;
  Object.assign(g.style, { left: `${a.x - a.w / 2}px`, top: `${a.y - a.h / 2}px`, width: `${a.w}px`, height: `${a.h}px` });
  document.body.append(g);
  const dx = b.x - a.x, dy = b.y - a.y;
  // the card already drawn at the destination stays hidden until the flying one lands
  const landed = toEl.matches(".cardbtn") ? toEl : toEl.querySelector<HTMLElement>(".cardbtn");
  if (landed && toLoc !== 16 && toLoc !== 32 && toLoc !== 1 && toLoc !== 64) landed.style.visibility = "hidden";
  g.animate([{ transform: `translate(0,0) rotate(${a.rot}deg) scale(1)`, opacity: 1 }, { transform: `translate(${dx}px,${dy}px) rotate(${b.rot}deg) scale(${b.w / a.w})`, ...(END[toLoc] ?? {}) }],
    { duration: ms, delay, easing: "cubic-bezier(.2,.7,.2,1)", fill: "both" }).finished
    .finally(() => { g.remove(); if (landed) landed.style.visibility = ""; });
}

function pulse(el: HTMLElement | null, cls: string, delay: number) {
  if (!el) return;
  setTimeout(() => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); el.addEventListener("animationend", () => el.classList.remove(cls), { once: true }); }, delay);
}

/** Many moves: quicker, so a big combo step stays under ~1 s. */
export function pace(events: any[]) {
  const n = events.filter((e) => e.name === "MOVE" || e.name === "DRAW").length;
  return n > 8 ? { gap: 45, ms: 240 } : { gap: 110, ms: 340 };
}

export type Cue =
  | { fx: "fly"; card: number | null; from: Where; to: Where; toLoc: number; at: number; ms: number; i: number }
  | { fx: "summon" | "activate" | "flip"; where: Where; at: number; ms: number };

/** When each animation of an answer starts (ms), shared by `play` and the combo video (video.ts). `i`: index of the event. */
export function script(events: any[]): Cue[] {
  const { gap, ms } = pace(events);
  const out: Cue[] = [];
  let t = 0;
  events.forEach((e, i) => {
    switch (e.name) {
      case "MOVE":
        if (!(e.from.location === e.to.location && e.from.sequence === e.to.sequence && e.from.controller === e.to.controller)) {
          out.push({ fx: "fly", card: e.card || null, from: e.from, to: e.to, toLoc: e.to.location, at: t, ms, i }); t += gap;
        }
        break;
      case "DRAW":
        for (const c of e.drawn ?? []) { out.push({ fx: "fly", card: c.code || null, from: { controller: e.player, location: 1, sequence: 0 }, to: { controller: 0, location: 2, sequence: -1 }, toLoc: 2, at: t, ms, i }); t += gap; }
        break;
      case "SUMMONING": case "SPSUMMONING": case "FLIPSUMMONING":
        out.push({ fx: "summon", where: e, at: t + ms * 0.6, ms: 700 });
        break;
      case "CHAINING":
        out.push({ fx: "activate", where: e, at: t, ms: 600 }); t += gap;
        break;
      case "POS_CHANGE": case "SET":
        out.push({ fx: "flip", where: e, at: t, ms: 350 });
        break;
    }
  });
  return out;
}

const FX_CLASS = { summon: "fx-summon", activate: "fx-activate", flip: "fx-flip" };

/** After the new board is drawn. `img(code)` draws a card face. */
export function play(events: any[], from: (DOMRect | null)[], img: (code: number) => string) {
  if (reduced() || !events.length) return;
  const { gap } = pace(events);
  let shift = 0; // a fly whose start or end is not on screen is skipped, and the ones after it move up
  for (const c of script(events)) {
    if (c.fx !== "fly") { pulse(placeEl(c.where), FX_CLASS[c.fx], c.at - shift); continue; }
    const to = c.toLoc === 2 && c.to.sequence === -1 ? q("#hand li:last-child") : placeEl(c.to);
    if (from[c.i] && to) fly(from[c.i]!, to, c.card ? img(c.card) : `<span class="back"></span>`, c.at - shift, c.toLoc, c.ms); else shift += gap;
  }
}

/** Going back: the moves (and draws) of the steps being dropped, last first, each from where it went to where it came from. */
export function rewind(events: any[]): any[] {
  const out: any[] = [];
  for (const e of [...events].reverse()) {
    if (e.name === "MOVE") out.push({ ...e, from: e.to, to: e.from });
    if (e.name === "DRAW") for (const c of [...(e.drawn ?? [])].reverse()) out.push({ name: "MOVE", card: c.code, from: { controller: e.player, location: 2, sequence: -1 }, to: { controller: e.player, location: 1, sequence: 0 } });
  }
  return out;
}

const sameAnswers = (a: any[], b: any[]) => a.every((x, i) => JSON.stringify(x.answer) === JSON.stringify(b[i]?.answer));

/**
 * Going forward along the same line (`prev` is a prefix of `next`): the moves of the steps in between, in the order they
 * happened, for `play`. Only the last `max` moves, so jumping many steps stays quick. Rects for `play` must be captured
 * before the new board is drawn. Also the entry point for playback ("Show").
 */
export function forward(prev: any[], next: any[], max = 16): any[] {
  if (next.length <= prev.length || !sameAnswers(prev, next)) return [];
  const evs = next.slice(prev.length).flatMap((x) => x.events), out: any[] = [];
  let n = 0;
  for (let i = evs.length - 1; i >= 0 && n < max; i--) { out.unshift(evs[i]); if (evs[i].name === "MOVE" || evs[i].name === "DRAW") n++; }
  return out;
}
