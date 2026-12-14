// Node loader for tests and benchmarks: reads the same static data the browser fetches.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { CardDB, loadEngine } from "./engine/core.ts";

const root = new URL("../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");

export async function nodeEngine() {
  const t0 = performance.now();
  const db = new CardDB(JSON.parse(read("public/data/cards.json")));
  const scripts: Record<string, string> = JSON.parse(read("public/data/scripts.json"));
  const t1 = performance.now();
  const wasmPath = createRequire(import.meta.url).resolve("ocgcore-wasm/lib/ocgcore.sync.wasm");
  const wasm = readFileSync(wasmPath);
  const env = await loadEngine(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength), db, (n) => scripts[n] ?? null);
  return { env, scripts, timing: { dataMs: t1 - t0, wasmMs: performance.now() - t1 } };
}
