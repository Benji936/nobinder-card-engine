// After `vite build`: split <dir>/scripts.json into parts under Cloudflare Pages' 25 MiB file limit and list them in
// <dir>/version.json ("scriptParts"), which the workers read (src/scripts-data.ts). Also writes them one by one for
// deck-only ("scriptDir": s/<content hash>/c<id>.lua, plus shared.json), a folder browsers may cache for good
// (public/_headers). Usage: split-scripts.ts dist/data
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { splitScripts } from "../src/scripts-data.ts";

const dir = process.argv[2] ?? "dist/data", whole = join(dir, "scripts.json");
if (!existsSync(whole)) { console.log(`split-scripts: no ${whole}, nothing to do`); process.exit(0); }
const text = readFileSync(whole, "utf8"), all: Record<string, string> = JSON.parse(text);
const parts = splitScripts(all, 20 * 1024 * 1024);
const names = parts.map((p, i) => { const n = `scripts-${i}.json`; writeFileSync(join(dir, n), JSON.stringify(p)); return n; });
const scriptDir = `s/${createHash("sha256").update(text).digest("hex").slice(0, 16)}`, shared: Record<string, string> = {};
mkdirSync(join(dir, scriptDir), { recursive: true });
let files = 0;
for (const [n, src] of Object.entries(all)) if (/^c\d+\.lua$/.test(n)) { writeFileSync(join(dir, scriptDir, n), src); files++; } else shared[n] = src;
writeFileSync(join(dir, scriptDir, "shared.json"), JSON.stringify(shared));
if (files > 19_000) console.warn(`split-scripts: ${files} script files, close to Cloudflare Pages' 20,000 files per site`);
const version = JSON.parse(readFileSync(join(dir, "version.json"), "utf8"));
writeFileSync(join(dir, "version.json"), JSON.stringify({ ...version, scriptParts: names, scriptDir }, null, 2));
rmSync(whole);
console.log(`split-scripts: ${whole} → ${names.join(", ")}, ${scriptDir} (${files} files)`);
