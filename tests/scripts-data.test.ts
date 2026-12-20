// scripts.json split into parts under Cloudflare Pages' file limit (src/scripts-data.ts), and merged back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadScripts, splitScripts } from "../src/scripts-data.ts";

test("parts stay under the limit and merge back to the same scripts", async () => {
  const all: Record<string, string> = {};
  for (let i = 0; i < 200; i++) all[`c${i}.lua`] = "x".repeat(50 + i) + "é";
  const parts = splitScripts(all, 2000);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(Buffer.byteLength(JSON.stringify(p)) <= 2000);
  const files = Object.fromEntries(parts.map((p, i) => [`d/scripts-${i}.json`, p]));
  const merged = await loadScripts({ scriptParts: parts.map((_, i) => `scripts-${i}.json`) }, "d/", async (u) => files[u]);
  assert.deepEqual(merged, all);
  assert.equal(await loadScripts({}, "d/", async (u) => u), "d/scripts.json");
});
