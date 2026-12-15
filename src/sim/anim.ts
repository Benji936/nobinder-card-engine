// Animations for what an answer did, read from the engine's events: a card flies from where it was to where it went
// (tinted by the destination), summons flash their zone, activations pulse the card. Only after answers, never after
// undo / rebuild (those jump). Off with prefers-reduced-motion.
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

function fly(from: DOMRect, toEl: HTMLElement, html: string, delay: number, toLoc: number, ms: number) {
  const to = toEl.getBoundingClientRect();
  if (!from.width || !to.width) return;
  const g = document.createElement("div");
  g.className = "fly";
  g.innerHTML = html;
  const w = Math.min(from.width, from.height * 0.69) || 60, h = w / 0.69;
  Object.assign(g.style, { left: `${from.left + (from.width - w) / 2}px`, top: `${from.top + (from.height - h) / 2}px`, width: `${w}px`, height: `${h}px` });
  document.body.append(g);
  const tw = Math.min(to.width, to.height * 0.69), th = tw / 0.69;
  const dx = to.left + (to.width - tw) / 2 - (from.left + (from.width - w) / 2), dy = to.top + (to.height - th) / 2 - (from.top + (from.height - h) / 2);
  // the card already drawn at the destination stays hidden until the flying one lands
  const landed = toEl.matches(".cardbtn") ? toEl : toEl.querySelector<HTMLElement>(".cardbtn");
  if (landed && toLoc !== 16 && toLoc !== 32 && toLoc !== 1 && toLoc !== 64) landed.style.visibility = "hidden";
  g.animate([{ transform: "translate(0,0) scale(1)", opacity: 1 }, { transform: `translate(${dx}px,${dy}px) scale(${tw / w})`, ...(END[toLoc] ?? {}) }],
    { duration: ms, delay, easing: "cubic-bezier(.2,.7,.2,1)", fill: "both" }).finished
    .finally(() => { g.remove(); if (landed) landed.style.visibility = ""; });
}

function pulse(el: HTMLElement | null, cls: string, delay: number) {
  if (!el) return;
  setTimeout(() => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); el.addEventListener("animationend", () => el.classList.remove(cls), { once: true }); }, delay);
}

/** After the new board is drawn. `img(code)` draws a card face. */
export function play(events: any[], from: (DOMRect | null)[], img: (code: number) => string) {
  if (reduced() || !events.length) return;
  const n = events.filter((e) => e.name === "MOVE" || e.name === "DRAW").length;
  const gap = n > 8 ? 45 : 110, ms = n > 8 ? 240 : 340; // many moves: quicker, so a big combo step stays under ~1 s
  let t = 0;
  events.forEach((e, i) => {
    switch (e.name) {
      case "MOVE": {
        const to = placeEl(e.to);
        if (from[i] && to && !(e.from.location === e.to.location && e.from.sequence === e.to.sequence && e.from.controller === e.to.controller)) {
          fly(from[i]!, to, e.card ? img(e.card) : `<span class="back"></span>`, t, e.to.location, ms); t += gap;
        }
        break;
      }
      case "DRAW":
        for (const c of e.drawn ?? []) { const to = q("#hand li:last-child"); if (from[i] && to) { fly(from[i]!, to, c.code ? img(c.code) : `<span class="back"></span>`, t, 2, ms); t += gap; } }
        break;
      case "SUMMONING": case "SPSUMMONING": case "FLIPSUMMONING":
        pulse(placeEl(e), "fx-summon", t + ms * 0.6);
        break;
      case "CHAINING":
        pulse(placeEl(e), "fx-activate", t); t += gap;
        break;
      case "POS_CHANGE": case "SET":
        pulse(placeEl(e), "fx-flip", t);
        break;
    }
  });
}
