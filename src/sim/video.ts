// Combo video: the pure parts (no DOM) of what record.ts draws into a canvas and records. Each step of the combo
// gets the same time as Show at 1× (SHOW_MS) and the same animations (anim.ts `script`): its cards fly from where they
// were (on the previous step's board) to where they went (on this step's), summons flash, activations pulse.
import { script, type Cue } from "./anim.ts";

export type Aspect = "16:9" | "9:16";
export interface Box { x: number; y: number; w: number; h: number }
type Where = { controller: number; location: number; sequence: number };

export const SHOW_MS = 1800; // Show's time per step at 1× (main.ts)
export const END_MS = 2200; // the end board stays a little longer
export const FPS = 30;
export const SIZE: Record<Aspect, [number, number]> = { "16:9": [1280, 720], "9:16": [720, 1280] };
const RATIO = 0.69; // card width / height

/** Where each step starts in the video (ms) and the total length. */
export function segments(steps: number, perStep = SHOW_MS, end = END_MS) {
  const starts = Array.from({ length: steps }, (_, i) => i * perStep);
  return { starts, total: steps ? steps * perStep + end : 0 };
}
/** The step on screen at `t` ms, and how long it has been on screen. */
export function stepAt(t: number, steps: number, perStep = SHOW_MS) {
  const i = Math.max(0, Math.min(steps - 1, Math.floor(t / perStep)));
  return { i, t: t - i * perStep };
}

/** CSS cubic-bezier(x1,y1,x2,y2) at progress x (0..1), as the Web Animations API eases. */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
  const f = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0, hi = 1, t = x;
    for (let k = 0; k < 30; k++) { t = (lo + hi) / 2; if (f(x1, x2, t) < x) lo = t; else hi = t; }
    return f(y1, y2, t);
  };
}
export const flyEase = bezier(0.2, 0.7, 0.2, 1); // anim.ts fly()

/** A cue's progress at `t` ms into its step: 0 before it starts (fill: both), 1 once done. */
export const progress = (c: Cue, t: number) => Math.max(0, Math.min(1, (t - c.at) / c.ms));
export { script };

/** A card fitted into a box, centred; a landscape box (Defense monster) holds it turned 90° (anim.ts fit). */
export function fit(b: Box) {
  const rot = b.w > b.h ? 90 : 0, [W, H] = rot ? [b.h, b.w] : [b.w, b.h];
  const w = Math.min(W, H * RATIO);
  return { w, h: w / RATIO, x: b.x + b.w / 2, y: b.y + b.h / 2, rot };
}
export const lerp = (a: number, b: number, p: number) => a + (b - a) * p;

export interface Layout {
  W: number; H: number;
  prog: Box; title: Box; hero: Box; cap: Box; opp: Box; field: Box; handRow: Box;
  /** zone key → box: "4.0".."4.6" monsters (5, 6 = Extra Monster Zones), "8.0".."8.5" Spell/Trap (5 = Field), "p1" Deck, "p16" GY, "p32" banished, "p64" Extra Deck */
  zones: Record<string, Box>;
}

/** The 7×3 mat of the simulator (renderMat), fitted into `r`. */
function mat(r: Box, gap = 8): Record<string, Box> {
  const cw = Math.min((r.w - 6 * gap) / 7, ((r.h - 2 * gap) / 3) * RATIO), ch = cw / RATIO;
  const x0 = r.x + (r.w - (7 * cw + 6 * gap)) / 2, y0 = r.y + (r.h - (3 * ch + 2 * gap)) / 2;
  const at = (col: number, row: number): Box => ({ x: x0 + col * (cw + gap), y: y0 + row * (ch + gap), w: cw, h: ch });
  const z: Record<string, Box> = { "4.5": at(2, 0), "4.6": at(4, 0), p32: at(6, 0), "8.5": at(0, 1), p16: at(6, 1), p64: at(0, 2), p1: at(6, 2) };
  for (let i = 0; i < 5; i++) { z[`4.${i}`] = at(i + 1, 1); z[`8.${i}`] = at(i + 1, 2); }
  return z;
}

export function layout(a: Aspect): Layout {
  const [W, H] = SIZE[a], P = 24;
  const prog = { x: 0, y: 0, w: W, h: 6 };
  if (a === "16:9") {
    const L = 360, R = { x: P + L + 32, w: W - (P + L + 32) - P };
    const field = { x: R.x, y: 80, w: R.w, h: 450 };
    return {
      W, H, prog, title: { x: P, y: 26, w: L, h: 36 }, hero: { x: P + (L - 276) / 2, y: 78, w: 276, h: 400 }, cap: { x: P, y: 498, w: L, h: H - 498 - P },
      opp: { x: R.x, y: 26, w: R.w, h: 40 }, field, handRow: { x: R.x, y: 572, w: R.w, h: H - 572 - P }, zones: mat(field),
    };
  }
  const field = { x: P, y: 540, w: W - 2 * P, h: 430 };
  return {
    W, H, prog, title: { x: P, y: 28, w: W - 2 * P, h: 40 }, hero: { x: P, y: 88, w: 262, h: 380 }, cap: { x: P + 262 + 24, y: 88, w: W - 2 * P - 262 - 24, h: 380 },
    opp: { x: P, y: 484, w: W - 2 * P, h: 40 }, field, handRow: { x: P, y: 990, w: W - 2 * P, h: H - 990 - 40 }, zones: mat(field),
  };
}

/** n hand cards in a row, centred; they overlap when there are many (like the simulator's hand). */
export function handBoxes(row: Box, n: number): Box[] {
  const h = row.h, w = h * RATIO, step = n > 1 ? Math.min(w + 10, (row.w - w) / (n - 1)) : 0;
  const x0 = row.x + (row.w - (w + step * Math.max(0, n - 1))) / 2;
  return Array.from({ length: n }, (_, i) => ({ x: x0 + i * step, y: row.y, w, h }));
}

/**
 * The key of the place that stands for `w` on a board (anim.ts placeEl): a zone key, "h<i>" for the i-th hand card, "opp".
 * `hand` is that board's hand in order; sequence -1 (a draw) is its last card.
 */
export function placeKey(w: Where, hand: { sequence: number }[]): string | null {
  if (w.controller === 1) return "opp";
  const loc = w.location;
  if (loc & 0x80) return `4.${w.sequence}`; // Xyz material: under its monster
  if (loc === 2) { const i = hand.findIndex((c) => c.sequence === w.sequence); return `h${i >= 0 ? i : Math.max(0, hand.length - 1)}`; }
  if (loc === 4 || loc === 8) return `${loc}.${w.sequence}`;
  if (loc === 0x100) return "8.5";
  if (loc === 1 || loc === 16 || loc === 32 || loc === 64) return `p${loc}`;
  return null;
}
export function keyBox(L: Layout, key: string | null, handN: number): Box | null {
  if (!key) return null;
  if (key === "opp") return L.opp;
  if (key[0] === "h") return handBoxes(L.handRow, Math.max(handN, 1))[Math.min(+key.slice(1), Math.max(handN, 1) - 1)];
  return L.zones[key] ?? null;
}

/** A face-down or Defense card lies sideways; face-down shows its back (position bits: 1 ATK, 2 face-down ATK, 4 DEF, 8 Set). */
export const sideways = (position: number) => (position & 0xc) !== 0;
export const faceDown = (position: number) => (position & 0xa) !== 0;

/** Lines of `text` that fit `width` (measured by `measure`), at most `max` lines, the last one cut with "…". */
export function wrap(text: string, width: number, measure: (s: string) => number, max = 4): string[] {
  const words = text.split(/\s+/).filter(Boolean), out: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (measure(next) <= width || !cur) cur = next; else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  if (out.length <= max) return out;
  const keep = out.slice(0, max);
  let last = keep[max - 1];
  while (last && measure(`${last}…`) > width) last = last.slice(0, -1);
  keep[max - 1] = `${last.trimEnd()}…`;
  return keep;
}

/** The file name: the combo's name made safe for every OS, then the extension. */
export function fileName(name: string, ext: string) {
  const base = name.normalize("NFKC").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "").slice(0, 80).trim();
  return `${base || "combo"}.${ext}`;
}

/** The first type the browser can record: MP4 (Safari, newer Chrome) for sharing, else WebM. */
export function pickType(supported: (t: string) => boolean): { type: string; ext: "mp4" | "webm" } | null {
  for (const type of ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"])
    if (supported(type)) return { type, ext: type.startsWith("video/mp4") ? "mp4" : "webm" };
  return null;
}
