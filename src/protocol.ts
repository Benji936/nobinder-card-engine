// JSON protocol shared by the Web Worker and the cross-origin iframe bridge. Documented in docs/PROTOCOL.md.
import type { EngineEnv } from "./engine/core.ts";
import * as api from "./api.ts";

export const PROTOCOL = "nobinder-card-engine";
export const PROTOCOL_VERSION = 1;

export const ACTIONS = [
  "HANDSHAKE", "SEARCH_CARDS", "GET_CARD_EFFECTS", "GET_SEARCHABLE_CARDS", "GET_SUMMONABLE_CARDS", "GET_MOVABLE_CARDS",
  "GET_POSSIBLE_SUMMONS", "GET_REVERSE_RELATIONS", "VALIDATE_INTERACTION", "ANALYZE_CARD", "CANCEL",
] as const;
export type Action = (typeof ACTIONS)[number];

export interface Request { protocol: typeof PROTOCOL; version: number; type: "request"; requestId: string; action: Action; payload: any }
export interface Response {
  protocol: typeof PROTOCOL; version: number; type: "response"; requestId: string;
  status: "success" | "error" | "cancelled" | "timeout";
  data?: unknown; error?: { code: string; message: string };
  metadata: { engineVersion: string; scriptsVersion: string; executionTimeMs: number; complete: boolean };
}
export interface Progress { protocol: typeof PROTOCOL; version: number; type: "progress"; requestId: string; stage: string; done: number; total: number }

const ZONES = ["DECK", "HAND", "GRAVE", "REMOVED", "EXTRA", "ALL"];
const isId = (v: unknown) => Number.isInteger(v) && (v as number) > 0 && (v as number) < 2 ** 32;
const isIds = (v: unknown, max: number) => Array.isArray(v) && v.length <= max && v.every(isId);

/** Strict validation at the trust boundary. Returns an error message, or null when valid. */
export function validateRequest(m: any): string | null {
  if (!m || typeof m !== "object") return "message must be an object";
  if (m.protocol !== PROTOCOL) return "wrong protocol";
  if (m.version !== PROTOCOL_VERSION) return `unsupported protocol version ${m.version}`;
  if (m.type !== "request") return "type must be 'request'";
  if (typeof m.requestId !== "string" || !/^[\w.:-]{1,64}$/.test(m.requestId)) return "requestId must match [\\w.:-]{1,64}";
  if (!ACTIONS.includes(m.action)) return `unknown action ${m.action}`;
  const p = m.payload ?? {};
  if (typeof p !== "object") return "payload must be an object";
  switch (m.action as Action) {
    case "SEARCH_CARDS": return typeof p.query === "string" && p.query.length <= 100 ? null : "payload.query must be a string ≤ 100 chars";
    case "GET_POSSIBLE_SUMMONS":
      if (p.fusionSpell !== undefined && !isId(p.fusionSpell)) return "payload.fusionSpell must be a card id";
      if (p.fieldSpell !== undefined && !isId(p.fieldSpell)) return "payload.fieldSpell must be a card id";
      if (p.hand !== undefined && !isIds(p.hand, 5)) return "payload.hand must be ≤ 5 card ids";
      if (p.grave !== undefined && !isIds(p.grave, 5)) return "payload.grave must be ≤ 5 card ids";
      if (p.spellTrap !== undefined && !(Array.isArray(p.spellTrap) && p.spellTrap.length <= 5 && p.spellTrap.every((x: any) => x && isId(x.code) && Number.isInteger(x.seq) && x.seq >= 0 && x.seq <= 4)
        && new Set(p.spellTrap.map((x: any) => x.seq)).size === p.spellTrap.length)) return "payload.spellTrap must be ≤ 5 {code, seq 0-4}, one per zone";
      if (!isIds(p.materials, 5)) return "payload.materials must be ≤ 5 card ids";
      return p.materials.length || p.spellTrap?.length || p.fieldSpell ? null : "payload needs materials, spellTrap or fieldSpell";
    case "VALIDATE_INTERACTION":
      if (!isId(p.cardId) || !isId(p.targetId)) return "payload.cardId and payload.targetId required";
      return p.gameState && typeof p.gameState === "object" ? null : "payload.gameState required";
    case "HANDSHAKE": case "CANCEL": return null;
    default:
      if (!isId(p.cardId)) return "payload.cardId must be a card id";
      if (p.source !== undefined && !ZONES.includes(p.source)) return `payload.source must be one of ${ZONES.join(", ")}`;
      if (p.pool !== undefined && !isIds(p.pool, 20_000)) return "payload.pool must be ≤ 20000 card ids";
      if (p.picks !== undefined && !(Array.isArray(p.picks) && p.picks.length <= 8 && p.picks.every((x: any) => x && typeof x.action === "string" && x.action.length <= 80
        && Number.isInteger(x.step) && x.step >= 0 && x.step < 32 && isId(x.code) && typeof x.zone === "string" && /^(OPP_)?(HAND|GRAVE|REMOVED|DECK|SZONE|EXTRA|MZONE)$/.test(x.zone))))
        return "payload.picks must be ≤ 8 {action, step, code, zone}";
      return null;
  }
}

export interface Context { env: EngineEnv; version: Record<string, string>; relationIndex: api.RelationIndex | null; onProgress: (stage: string, done: number, total: number) => void }

/** Executes a validated request. Pure: no DOM, no postMessage. */
export function dispatch(ctx: Context, action: Action, p: any): { data: unknown; complete: boolean } {
  const { env } = ctx;
  const opts: api.QueryOptions = { source: p.source, pool: p.pool, picks: p.picks, maxBranches: p.maxBranches, timeoutMs: p.timeoutMs, onProgress: ctx.onProgress };
  const q = (r: api.QueryResult) => ({ data: r, complete: r.complete });
  switch (action) {
    case "HANDSHAKE": return { data: { protocol: PROTOCOL, version: PROTOCOL_VERSION, actions: ACTIONS, cards: env.db.rows.size, versions: ctx.version }, complete: true };
    case "SEARCH_CARDS": {
      const s = String(p.query).toLowerCase();
      const hits = [...env.db.rows.values()].filter((r) => !r[1] && (String(r[0]) === s || r[9].toLowerCase().includes(s))).slice(0, 50).map((r) => ({ id: r[0], name: r[9], type: r[3], level: r[6] & 0xff }));
      return { data: hits, complete: true };
    }
    case "GET_CARD_EFFECTS": return q(api.getCardEffects(env, p.cardId, opts));
    case "ANALYZE_CARD": return q(api.analyzeCard(env, p.cardId, opts));
    case "GET_SEARCHABLE_CARDS": return q(api.getSearchableCards(env, p.cardId, opts));
    case "GET_SUMMONABLE_CARDS": return q(api.getSummonableCards(env, p.cardId, opts));
    case "GET_MOVABLE_CARDS": return q(api.getMovableCards(env, p.cardId, opts));
    case "GET_POSSIBLE_SUMMONS": { const r = api.getPossibleSummons(env, p.materials, { materials: p.withMaterials !== false, maxResults: p.maxResults, fusionSpell: p.fusionSpell, spellTrap: p.spellTrap, fieldSpell: p.fieldSpell, hand: p.hand, grave: p.grave }); return { data: r, complete: r.complete }; }
    case "VALIDATE_INTERACTION": { const r = api.validateInteraction(env, p.cardId, { ...p.gameState, targetId: p.targetId, action: p.action }); return { data: { valid: r.valid, validation: r.validation, interactions: r.interactions }, complete: r.analysis.complete }; }
    case "GET_REVERSE_RELATIONS": {
      if (!ctx.relationIndex) return { data: { cardId: p.cardId, relations: [], note: "no relation index loaded (npm run index)" }, complete: false };
      const r = api.getReverseRelations(ctx.relationIndex, p.cardId, { action: p.action });
      return { data: r, complete: r.complete };
    }
    case "CANCEL": return { data: null, complete: true }; // handled by the host: it terminates the worker
  }
}
