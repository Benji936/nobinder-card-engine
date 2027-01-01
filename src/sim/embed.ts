// The simulator embedded in NoBinder (embed.html): the postMessage bridge of the sim embed contract v1 and the pure
// helpers that turn the engine's state into NoBinder's Combo shape. See docs/INTEGRATION.md.
// Nothing here touches `window` at import: the tests load it in Node.
import type { Answer, Prompt } from "../engine/session.ts";

export const V = 1;

/** VITE_ALLOWED_ORIGINS="https://nobinder.com,https://*.nobinder.pages.dev": exact origins, or `https://*.<suffix>` (see originAllowed). */
export const parseOrigins = (s: string | undefined | null, dflt: string): string[] =>
  (s?.trim() ? s : dflt).split(",").map((x) => x.trim().replace(/\/+$/, "")).filter(Boolean);

export type Act = "summon" | "defense" | "set" | "activate" | "gy" | "banish" | "hand" | "other";
export type Pos = "atk" | "def" | "set";
export interface ComboStep { card: number | null; act: Act; text: string }

// OCGCore positions: 1 face-up Attack, 2 face-down Attack, 4 face-up Defense, 8 face-down Defense
const posOf = (position: number, monster: boolean): Pos => (position & 0xA ? "set" : monster && position & 0x4 ? "def" : "atk");

/** Player 0's field in NoBinder's zone keys (m1..m5, emzL, emzR, s1..s5, fs). */
export function zonesOf(p: { monsters: any[]; spells: any[] }): Record<string, { card: number; pos: Pos }> {
  const out: Record<string, { card: number; pos: Pos }> = {};
  const M = ["m1", "m2", "m3", "m4", "m5", "emzL", "emzR"], S = ["s1", "s2", "s3", "s4", "s5", "fs"];
  p.monsters.forEach((c, i) => { if (c && M[i]) out[M[i]] = { card: c.code, pos: posOf(c.position ?? 1, true) }; });
  p.spells.forEach((c, i) => { if (c && S[i]) out[S[i]] = { card: c.code, pos: posOf(c.position ?? 1, false) }; });
  return out;
}

/** What kind of step a group of engine answers is (its first answer starts it, a Defense position answer later makes it "defense"). */
export function actOf(group: { prompt: Prompt; answer: Answer }[]): Act {
  const a: any = group[0]?.answer, k = group[0]?.prompt?.kind;
  if (!a) return "other";
  if (a.t === "idle") {
    if (a.action === "summon" || a.action === "spsummon") return group.some((s: any) => s.answer.t === "position" && s.answer.position & 0xC) ? "defense" : "summon";
    if (a.action === "mset" || a.action === "sset") return "set";
    if (a.action === "activate") return "activate";
    return "other"; // ep, bp, repos
  }
  if ((k === "SELECT_CHAIN" && a.index != null) || (k === "SELECT_EFFECTYN" && a.yes)) return "activate";
  return "other";
}

/**
 * Cards the combo uses beyond the deck list: each copy over what the list holds. `used` counts copies (starting hand,
 * cards added from the search, Extra Deck monsters brought in).
 */
export function outsideCards(used: number[], deck: number[]): number[] {
  const left = new Map<number, number>();
  for (const c of deck) left.set(c, (left.get(c) ?? 0) + 1);
  const out: number[] = [];
  for (const c of used) { const n = left.get(c) ?? 0; if (n > 0) left.set(c, n - 1); else out.push(c); }
  return out;
}

/**
 * Whether `origin` is allowed: an exact entry, or an `https://*.<suffix>` entry matching exactly one DNS label before
 * the suffix (a Pages preview: `https://555790b8.nobinder.pages.dev`), https only, no port. Not the bare suffix, not
 * `evil-nobinder.pages.dev`, not `x.nobinder.pages.dev.evil.com`, not `a.b.nobinder.pages.dev`.
 */
export function originAllowed(allowed: string[], origin: string | null | undefined): boolean {
  if (!origin) return false;
  if (!origin.includes("*") && allowed.includes(origin)) return true;
  const m = /^https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9.-]+)$/.exec(origin);
  return !!m && allowed.some((a) => a.startsWith("https://*.") && a.slice(9) === m[2]);
}

/** Where sim:ready goes before the parent has spoken: the embedder's origin, when the browser tells it and it is allowed. */
export function guessParent(allowed: string[], hints: { ancestor?: string | null; query?: string | null; referrer?: string | null }): string | null {
  const ref = (() => { try { return hints.referrer ? new URL(hints.referrer).origin : null; } catch { return null; } })();
  for (const o of [hints.ancestor, hints.query, ref]) if (o && originAllowed(allowed, o)) return o;
  return null;
}

/**
 * What the host of a `sim:open` offers. `offers` names what it can do ("import", "plans", "links"); the others are on
 * unless it says false: `save`, `deckAdds` (the save form's "add to your deck" ticks) and `video`.
 */
export const hostOptions = (m: any) => ({
  offers: (Array.isArray(m.offers) ? m.offers : []).filter((x: unknown) => typeof x === "string") as string[],
  save: m.save !== false, adds: m.deckAdds !== false, video: m.video !== false,
});

export interface Bridge { post(m: { type: string; [k: string]: unknown }): void; readonly parent: string | null }

/**
 * Listen to the parent window only, from an allowed origin only; once an origin has spoken (or was guessed), only that
 * one. Messages to the parent go to that exact origin (never "*"); before it is known they wait in a queue.
 */
export function connect(allowed: string[], on: (m: any) => void): Bridge | null {
  if (window.parent === window) return null;
  let parent = guessParent(allowed, {
    ancestor: (location as any).ancestorOrigins?.[0] ?? null,
    query: new URLSearchParams(location.search).get("parentOrigin"),
    referrer: document.referrer,
  });
  const queue: object[] = [];
  const send = (m: object) => window.parent.postMessage(m, parent!);
  window.addEventListener("message", (ev: MessageEvent) => {
    if (ev.source !== window.parent) return; // never sibling frames or popups
    if (!originAllowed(allowed, ev.origin) || (parent && ev.origin !== parent)) { console.warn(`[embed] rejected message from ${ev.origin}`); return; }
    const m = ev.data;
    if (!m || typeof m !== "object" || m.v !== V || typeof m.type !== "string") return;
    if (!parent) { parent = ev.origin; queue.splice(0).forEach(send); }
    on(m);
  });
  return {
    post(m) { const x = { ...m, v: V }; if (parent) send(x); else queue.push(x); },
    get parent() { return parent; },
  };
}
