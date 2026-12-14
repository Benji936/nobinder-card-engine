// Thin wrapper over ocgcore-wasm (sync build). Runs unchanged in Node (tests) and in a Web Worker.
import createCore, { OcgDuelMode, OcgLocation, OcgPosition, OcgProcessResult } from "ocgcore-wasm";
import type { OcgCardData, OcgCoreSync, OcgDuelHandle, OcgMessage, OcgResponse } from "ocgcore-wasm";

// cards.json row: [id, alias, setcodes, type, atk, def, level, race, attribute, name, ot]
export type CardRow = [number, number, number[], number, number, number, number, number, number, string, number];

export const TYPE = { MONSTER: 0x1, SPELL: 0x2, TRAP: 0x4, FUSION: 0x40, RITUAL: 0x80, TUNER: 0x1000, SYNCHRO: 0x2000, TOKEN: 0x4000, XYZ: 0x800000, PENDULUM: 0x1000000, LINK: 0x4000000 } as const;
export const EXTRA_TYPES = TYPE.FUSION | TYPE.SYNCHRO | TYPE.XYZ | TYPE.LINK;
export { OcgLocation as LOC, OcgPosition as POS };

export class CardDB {
  rows = new Map<number, CardRow>();
  constructor(rows: CardRow[]) {
    for (const r of rows) this.rows.set(r[0], r);
  }
  get(id: number) { return this.rows.get(id); }
  name(id: number) { return this.rows.get(id)?.[9] ?? `#${id}`; }
  isExtra(id: number) { return ((this.rows.get(id)?.[3] ?? 0) & EXTRA_TYPES) !== 0; }
  toOcg(id: number): OcgCardData | null {
    const r = this.rows.get(id);
    if (!r) return null;
    const [code, alias, setcodes, type, atk, def, level, race, attribute] = r;
    const link = (type & TYPE.LINK) !== 0;
    return {
      code, alias, setcodes, type, attack: atk,
      defense: link ? 0 : def, link_marker: link ? def : 0,
      level: level & 0xff, lscale: (level >> 24) & 0xff, rscale: (level >> 16) & 0xff,
      race: BigInt(race), attribute,
    };
  }
}

export type ScriptSource = (name: string) => string | null;

export interface EngineEnv {
  core: OcgCoreSync;
  db: CardDB;
  scripts: ScriptSource;
  log: (line: string) => void;
}

export async function loadEngine(wasmBinary: ArrayBuffer, db: CardDB, scripts: ScriptSource, log: (l: string) => void = () => {}): Promise<EngineEnv> {
  const core = await createCore({ sync: true, wasmBinary });
  return { core, db, scripts, log };
}

/** One headless duel. Player 0 is the analysed player; player 1 is an inert opponent. */
export class Duel {
  env: EngineEnv;
  handle: OcgDuelHandle;
  /** Lua/engine error and Debug.Message lines produced during this duel. */
  errors: string[] = [];
  debug: string[] = [];
  steps = 0;

  /** `extraFlags`: OR-ed into the duel mode, e.g. 0x10 = DUEL_PSEUDO_SHUFFLE (Decks keep insertion order). */
  constructor(env: EngineEnv, seed = 1n, extraFlags = 0) {
    this.env = env;
    const { core, db, scripts } = env;
    const handle = core.createDuel({
      flags: (OcgDuelMode.MODE_MR5 | BigInt(extraFlags)) as typeof OcgDuelMode.MODE_MR5,
      seed: [seed, 1n, 1n, 1n],
      team1: { drawCountPerTurn: 1, startingDrawCount: 0, startingLP: 8000 },
      team2: { drawCountPerTurn: 1, startingDrawCount: 0, startingLP: 8000 },
      cardReader: (code) => db.toOcg(code),
      scriptReader: (name) => {
        const s = scripts(name.replace(/^.*[\\/]/, ""));
        if (s == null) this.errors.push(`missing script ${name}`);
        return s ?? "";
      },
      errorHandler: (type, text) => {
        // type 1 (OCG_LOG_TYPE_FROM_SCRIPT) carries Debug.Message output, used by the probe.
        if (type === 1) this.debug.push(text);
        else this.errors.push(text);
      },
    });
    if (!handle) throw new Error("OCG_CreateDuel failed");
    this.handle = handle;
    for (const name of ["constant.lua", "utility.lua"]) {
      const src = scripts(name);
      if (!src || !core.loadScript(handle, name, src)) throw new Error(`failed to load ${name}`);
    }
  }

  loadScript(name: string, src: string) {
    return this.env.core.loadScript(this.handle, name, src);
  }

  add(code: number, location: number, player: 0 | 1 = 0, position: number = OcgPosition.FACEDOWN_DEFENSE, sequence = 0) {
    this.env.core.duelNewCard(this.handle, { code, team: player, duelist: 0, controller: player, location: location as any, position: position as any, sequence });
  }

  start() { this.env.core.startDuel(this.handle); }

  /** Process until the engine waits for a response or ends. Returns the messages produced. */
  process(maxSteps = 10_000): { status: number; messages: OcgMessage[] } {
    const messages: OcgMessage[] = [];
    for (let i = 0; i < maxSteps; i++) {
      this.steps++;
      const status = this.env.core.duelProcess(this.handle);
      messages.push(...this.env.core.duelGetMessage(this.handle).filter(Boolean));
      if (status !== OcgProcessResult.CONTINUE) return { status, messages };
    }
    throw new Error(`process exceeded ${maxSteps} steps (runaway loop guard)`);
  }

  respond(r: OcgResponse) { this.env.core.duelSetResponse(this.handle, r); }

  count(player: 0 | 1, location: number) { return this.env.core.duelQueryCount(this.handle, player, location as any); }

  destroy() { this.env.core.destroyDuel(this.handle); }
}
