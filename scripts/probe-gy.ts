// Probe: are GY effects offered? idle activations, chain windows, End Phase triggers.
import { nodeEngine } from "../src/node.ts";
import { SimSession, type SimSetup, type Placed } from "../src/engine/session.ts";
const { env } = await nodeEngine();
const id = (name: string) => { const r = [...env.db.rows.values()].find((r) => r[9] === name && !r[1]); if (!r) throw new Error(name); return r[0]; };
const mk = (o: { hand?: string[]; grave?: string[]; field?: [string, "MZONE" | "SZONE"][] }): SimSetup => ({
  seed: 1, hand: (o.hand ?? []).map(id), field: (o.field ?? []).map(([n, l], i): Placed => ({ code: id(n), location: l, sequence: i, position: "ATK" })),
  grave: (o.grave ?? []).map(id), banished: [], opponent: { field: [], activate: [] },
  main: { mode: "list", cards: Array(10).fill(id("Blue-Eyes White Dragon")) }, extra: { mode: "list", cards: [] }, banlist: null, top: [] });
const offered = (s: SimSession, code: number) => {
  const p = s.prompt; if (!p) return false;
  const l = p.msg.activates ?? p.msg.selects ?? [];
  return l.some((c: any) => c.code === code && c.location === 0x10) || (p.kind === "SELECT_EFFECTYN" && p.msg.code === code);
};
const toIdle = (s: SimSession) => { while (s.prompt && s.prompt.kind !== "SELECT_IDLECMD") s.answer(s.prompt.kind === "SELECT_CHAIN" ? { t: "index", index: null } : { t: "auto" }); return s; };
function idle(name: string, o: Parameters<typeof mk>[0]) {
  const s = toIdle(new SimSession(env, mk(o))); const ok = offered(s, id(name)); s.destroy(); return ok;
}
function chain(name: string, o: Parameters<typeof mk>[0], first: string) {
  const s = toIdle(new SimSession(env, mk(o)));
  const i = s.prompt!.msg.activates.findIndex((c: any) => c.code === id(first));
  s.answer({ t: "idle", action: "activate", index: i });
  while (s.prompt && s.prompt.kind !== "SELECT_CHAIN" && s.prompt.kind !== "SELECT_IDLECMD") s.answer({ t: "auto" });
  const ok = s.prompt?.kind === "SELECT_CHAIN" && offered(s, id(name)); s.destroy(); return ok;
}
function endPhase(name: string, o: Parameters<typeof mk>[0]) {
  const s = toIdle(new SimSession(env, mk(o))); s.answer({ t: "idle", action: "ep" });
  const ok = offered(s, id(name)); const kind = s.prompt?.kind; s.destroy(); return ok || kind;
}
const r: [string, unknown][] = [
  ["EP: Samsara Lotus (no S/T)", endPhase("Samsara Lotus", { grave: ["Samsara Lotus"] })],
  ["EP: Red-Eyes Wyvern (no Normal Summon, Red-Eyes in GY)", endPhase("Red-Eyes Wyvern", { grave: ["Red-Eyes Wyvern", "Red-Eyes Black Dragon"] })],
  ["EP: Witchcrafter Creation (control Witchcrafter)", endPhase("Witchcrafter Creation", { grave: ["Witchcrafter Creation"], field: [["Witchcrafter Genni", "MZONE"]] })],
  ["idle GY ignition: Glow-Up Bulb", idle("Glow-Up Bulb", { grave: ["Glow-Up Bulb"] })],
  ["idle GY ignition: Mezuki", idle("Mezuki", { grave: ["Mezuki", "Zombie Master"] })],
  ["idle GY ignition: Plaguespreader Zombie", idle("Plaguespreader Zombie", { grave: ["Plaguespreader Zombie"], hand: ["Dark Hole"] })],
  ["idle GY quick: Phantom Knights' Fog Blade", idle("Phantom Knights' Fog Blade", { grave: ["Phantom Knights' Fog Blade", "The Phantom Knights of Ancient Cloak"] })],
  ["chain GY quick: Phantom Knights' Fog Blade (to Dark Hole)", chain("Phantom Knights' Fog Blade", { hand: ["Dark Hole"], grave: ["Phantom Knights' Fog Blade", "The Phantom Knights of Ancient Cloak"], field: [["Blue-Eyes White Dragon", "MZONE"]] }, "Dark Hole")],
];
for (const [k, v] of r) console.log(v === true ? "OK  " : "MISS", k, v === true ? "" : v);
