// After `vite build`: split <dir>/scripts.json into parts under Cloudflare Pages' 25 MiB file limit and list them in
// <dir>/version.json ("scriptParts"), which the workers read (src/scripts-data.ts). Usage: split-scripts.ts dist/data
import { readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { splitScripts } from "../src/scripts-data.ts";

const dir = process.argv[2] ?? "dist/data", whole = join(dir, "scripts.json");
if (!existsSync(whole)) { console.log(`split-scripts: no ${whole}, nothing to do`); process.exit(0); }
const parts = splitScripts(JSON.parse(readFileSync(whole, "utf8")), 20 * 1024 * 1024);
const names = parts.map((p, i) => { const n = `scripts-${i}.json`; writeFileSync(join(dir, n), JSON.stringify(p)); return n; });
const version = JSON.parse(readFileSync(join(dir, "version.json"), "utf8"));
writeFileSync(join(dir, "version.json"), JSON.stringify({ ...version, scriptParts: names }, null, 2));
rmSync(whole);
console.log(`split-scripts: ${whole} → ${names.join(", ")}`);
