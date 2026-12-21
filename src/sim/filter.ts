// The card search's filters: pure, so they are tested without a page (tests/filter.test.ts). A card row is cards.json's
// [id, alias, setcodes, type, atk, def, level, race, attr, name, ot]. Choices in one group are OR (Fusion or Synchro),
// groups are AND (Synchro and LIGHT); Pendulum and Tuner narrow any frame (Synchro + Tuner = Synchro Tuners).
export type Row = [number, number, number[], number, number, number, number, number, number, string, number];
export type Range = [number | null, number | null];
export interface Filter {
  kind: "" | "m" | "s" | "t";
  frames: string[];
  traits: string[];
  attrs: number[];
  races: number[];
  lv: Range;
  atk: Range;
  def: Range;
  subs: string[];
  arch: string;
}
export const empty = (): Filter => ({ kind: "", frames: [], traits: [], attrs: [], races: [], lv: [null, null], atk: [null, null], def: [null, null], subs: [], arch: "" });

const MON = 0x1, SPELL = 0x2, TRAP = 0x4, NORMAL = 0x10, EFFECT = 0x20, RITUAL = 0x80, FUSION = 0x40, SYNCHRO = 0x2000, XYZ = 0x800000, LINK = 0x4000000;
const BIG = RITUAL | FUSION | SYNCHRO | XYZ | LINK;
export const FRAMES: [string, string, (t: number) => boolean][] = [
  ["normal", "Normal", (t) => !!(t & NORMAL)], ["effect", "Effect", (t) => !!(t & EFFECT) && !(t & BIG)], ["ritual", "Ritual", (t) => !!(t & RITUAL)],
  ["fusion", "Fusion", (t) => !!(t & FUSION)], ["synchro", "Synchro", (t) => !!(t & SYNCHRO)], ["xyz", "Xyz", (t) => !!(t & XYZ)], ["link", "Link", (t) => !!(t & LINK)],
];
export const TRAITS: [string, string, number][] = [["pendulum", "Pendulum", 0x1000000], ["tuner", "Tuner", 0x1000]];
export const SUBS: [string, string, (t: number) => boolean][] = [
  ["normal", "Normal", (t) => !(t & 0x1f0080)], ["quickplay", "Quick-Play", (t) => !!(t & 0x10000)], ["continuous", "Continuous", (t) => !!(t & 0x20000)],
  ["field", "Field", (t) => !!(t & 0x80000)], ["equip", "Equip", (t) => !!(t & 0x40000)], ["ritual", "Ritual", (t) => !!(t & RITUAL)], ["counter", "Counter", (t) => !!(t & 0x100000)],
];
export const ATTRS: [number, string][] = [[1, "EARTH"], [2, "WATER"], [4, "FIRE"], [8, "WIND"], [16, "LIGHT"], [32, "DARK"], [64, "DIVINE"]];
export const RACES = ["Warrior", "Spellcaster", "Fairy", "Fiend", "Zombie", "Machine", "Aqua", "Pyro", "Rock", "Winged Beast", "Plant", "Insect", "Thunder", "Dragon", "Beast", "Beast-Warrior", "Dinosaur", "Fish", "Sea Serpent", "Reptile", "Psychic", "Divine-Beast", "Creator God", "Wyrm", "Cyberse", "Illusion"].map((n, i): [number, string] => [2 ** i, n]);

/** Archetype name → its setcodes (setnames.json is setcode → name; a name can cover several setcodes). */
export function archIndex(setnames: Record<string, string>): Map<string, number[]> {
  const m = new Map<string, number[]>();
  for (const [k, v] of Object.entries(setnames)) m.set(v, [...(m.get(v) ?? []), +k]);
  return m;
}
/** EDOPro's rule: a card is in set A when the low 12 bits match and it carries all of A's sub-archetype bits. */
const inSet = (cardSets: number[], a: number) => cardSets.some((s) => (s & 0xfff) === (a & 0xfff) && (s & a) === a);
const inRange = (v: number, [lo, hi]: Range) => (lo == null || v >= lo) && (hi == null || v <= hi);
const set = (r: Range) => r[0] != null || r[1] != null;
const monsterOnly = (f: Filter) => f.frames.length + f.traits.length + f.attrs.length + f.races.length > 0 || set(f.lv) || set(f.atk) || set(f.def);

export const isActive = (f: Filter) => !!f.kind || monsterOnly(f) || f.subs.length > 0 || !!f.arch;

export function matches(r: Row, f: Filter, arch: Map<string, number[]>): boolean {
  const t = r[3];
  const k = t & MON ? "m" : t & SPELL ? "s" : t & TRAP ? "t" : "";
  if (f.kind && f.kind !== k) return false;
  if (monsterOnly(f)) {
    if (k !== "m") return false;
    if (f.frames.length && !FRAMES.some(([id, , ok]) => f.frames.includes(id) && ok(t))) return false;
    if (f.traits.some((id) => !(t & TRAITS.find((x) => x[0] === id)![2]))) return false;
    if (f.attrs.length && !f.attrs.includes(r[8])) return false;
    if (f.races.length && !f.races.includes(r[7])) return false;
    if (set(f.lv) && !inRange(r[6] & 0xff, f.lv)) return false;
    if (set(f.atk) && (r[4] < 0 || !inRange(r[4], f.atk))) return false;
    if (set(f.def) && (t & LINK || r[5] < 0 || !inRange(r[5], f.def))) return false;
  }
  if (f.subs.length && (k === "m" || !SUBS.some(([id, , ok]) => f.subs.includes(id) && ok(t)))) return false;
  if (f.arch) { const codes = arch.get(f.arch); if (!codes || !codes.some((a) => inSet(r[2], a))) return false; }
  return true;
}

const rng = (label: string, [lo, hi]: Range) => (lo != null && hi != null ? (lo === hi ? `${label} ${lo}` : `${label} ${lo}–${hi}`) : lo != null ? `${label} ≥ ${lo}` : `${label} ≤ ${hi}`);
/** The active filters as removable chips: key for `without`, label to show. */
export function chips(f: Filter): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = [];
  if (f.kind) out.push({ key: "kind", label: { m: "Monsters", s: "Spells", t: "Traps" }[f.kind] });
  for (const id of f.frames) out.push({ key: `frames:${id}`, label: FRAMES.find((x) => x[0] === id)![1] });
  for (const id of f.traits) out.push({ key: `traits:${id}`, label: TRAITS.find((x) => x[0] === id)![1] });
  for (const a of f.attrs) out.push({ key: `attrs:${a}`, label: ATTRS.find((x) => x[0] === a)![1] });
  for (const a of f.races) out.push({ key: `races:${a}`, label: RACES.find((x) => x[0] === a)![1] });
  if (set(f.lv)) out.push({ key: "lv", label: rng("Level/Rank/Link", f.lv) });
  if (set(f.atk)) out.push({ key: "atk", label: rng("ATK", f.atk) });
  if (set(f.def)) out.push({ key: "def", label: rng("DEF", f.def) });
  for (const id of f.subs) out.push({ key: `subs:${id}`, label: `${SUBS.find((x) => x[0] === id)![1]} ${f.kind === "s" ? "Spell" : f.kind === "t" ? "Trap" : "S/T"}` });
  if (f.arch) out.push({ key: "arch", label: `“${f.arch}”` });
  return out;
}
/** The filter without one chip. */
export function without(f: Filter, key: string): Filter {
  const [g, v] = key.split(":") as [keyof Filter, string?];
  const n: Filter = structuredClone(f);
  if (v == null) (n as any)[g] = (empty() as any)[g];
  else (n as any)[g] = (n[g] as (string | number)[]).filter((x) => String(x) !== v);
  return n;
}
/** Toggle one value of a multi-choice group. */
export function toggle(f: Filter, g: "frames" | "traits" | "attrs" | "races" | "subs", v: string | number): Filter {
  const n: Filter = structuredClone(f), a = n[g] as (string | number)[];
  (n as any)[g] = a.includes(v) ? a.filter((x) => x !== v) : [...a, v];
  return n;
}
