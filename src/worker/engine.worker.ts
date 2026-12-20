/// <reference lib="webworker" />
// The engine runs only here, never on the UI thread. Messages in/out follow src/protocol.ts.
import wasmUrl from "ocgcore-wasm/lib/ocgcore.sync.wasm?url";
import { CardDB, loadEngine, type EngineEnv } from "../engine/core.ts";
import { dispatch, validateRequest, PROTOCOL, PROTOCOL_VERSION, type Context } from "../protocol.ts";
import { idbGet, idbPut } from "../cache.ts";
import { ENGINE_REV } from "../api.ts";
import { loadScripts } from "../scripts-data.ts";

const DATA = `${import.meta.env.BASE_URL}data/`; // worker URLs resolve against the worker script, not the page
let ctx: Context | null = null;
let currentId = "";
const timing: Record<string, number> = {};

/** Versioned static data through the Cache API: a new vendor SHA means a new cache name, old ones are deleted. */
async function cachedJson(cache: Cache, url: string) {
  let res = await cache.match(url);
  if (!res) { res = await fetch(url); if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`); await cache.put(url, res.clone()); }
  return res.json();
}

async function init(): Promise<Context> {
  const t0 = performance.now();
  const version: Record<string, string> = await (await fetch(`${DATA}version.json`, { cache: "no-cache" })).json();
  const key = `nbce-${version.build}-${version["ocgcore-wasm"].slice(0, 12)}`;
  for (const k of await caches.keys()) if (k.startsWith("nbce-") && k !== key) await caches.delete(k);
  const cache = await caches.open(key);
  const [rows, scripts, wasm, index] = await Promise.all([
    cachedJson(cache, `${DATA}cards.json`),
    loadScripts(version, DATA, (u) => cachedJson(cache, u)),
    (async () => { let r = await cache.match(wasmUrl); if (!r) { r = await fetch(wasmUrl); await cache.put(wasmUrl, r.clone()); } return r.arrayBuffer(); })(),
    fetch(`${DATA}relations.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  timing.downloadMs = performance.now() - t0;
  const t1 = performance.now();
  const env: EngineEnv = await loadEngine(wasm, new CardDB(rows), (n) => scripts[n] ?? null);
  timing.wasmInitMs = performance.now() - t1;
  timing.wasmBytes = wasm.byteLength;
  return { env, version: { ...version, cacheKey: key }, relationIndex: index, onProgress: (stage, done, total) => post({ protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "progress", requestId: currentId, stage, done, total }) };
}
const ready = init();

const post = (m: unknown) => (self as unknown as Worker).postMessage(m, undefined as any);

self.onmessage = async (ev: MessageEvent) => {
  const m = ev.data;
  const t0 = performance.now();
  const meta = (complete: boolean) => ({
    engineVersion: ctx ? `ocgcore-wasm@${ctx.version["ocgcore-wasm"].slice(0, 7)} ygopro-core@${ctx.version["ygopro-core"].slice(0, 7)}` : "",
    scriptsVersion: ctx ? `CardScripts@${ctx.version.CardScripts.slice(0, 7)} BabelCDB@${ctx.version.BabelCDB.slice(0, 7)}` : "",
    executionTimeMs: Math.round(performance.now() - t0), complete,
  });
  const err = validateRequest(m);
  if (err) return post({ protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "response", requestId: String(m?.requestId ?? ""), status: "error", error: { code: "BAD_REQUEST", message: err }, metadata: meta(false) });
  try {
    ctx ??= await ready;
    currentId = m.requestId;
    const cacheKey = `${ctx.version.cacheKey}|${ENGINE_REV}|${m.action}|${JSON.stringify(m.payload ?? {})}`;
    const cacheable = !["HANDSHAKE", "CANCEL", "SEARCH_CARDS"].includes(m.action) && !m.payload?.noCache;
    const hit = cacheable ? await idbGet(cacheKey).catch(() => undefined) : undefined;
    const { data, complete } = hit ?? dispatch(ctx, m.action, m.payload ?? {});
    // only complete results are cached: timeouts and partial runs depend on wall-clock time
    if (cacheable && !hit && complete) await idbPut(cacheKey, { data, complete }).catch(() => {});
    const extra = m.action === "HANDSHAKE" ? { timing, memory: (performance as any).memory?.usedJSHeapSize ?? null } : {};
    post({ protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "response", requestId: m.requestId, status: "success", data: m.action === "HANDSHAKE" ? { ...(data as object), ...extra } : data, metadata: { ...meta(complete), cached: !!hit } });
  } catch (e: any) {
    post({ protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "response", requestId: m.requestId, status: "error", error: { code: "ENGINE_ERROR", message: String(e?.message ?? e) }, metadata: meta(false) });
  }
};
