// The engine for one Discord activity: `npm run build:discord -- <application id>` writes dist/.
// Discord serves it through the activity's own address (URL mappings: /engine -> this deployment, /img -> the card
// image bucket), so the paths, the allowed parent and who may frame it differ from NoBinder's build. docs/INTEGRATION.md.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** public/_headers with only the frame-ancestors changed: this activity and the Discord pages around it. */
export function discordHeaders(headers: string, id: string): string {
  if (!/^\d+$/.test(id)) throw new Error("usage: npm run build:discord -- <application id>");
  const line = /^(\s*Content-Security-Policy: frame-ancestors) .*$/m;
  if (!line.test(headers)) throw new Error("public/_headers has no frame-ancestors line");
  // shell.<id> is not in Discord's docs: its own responses name it as a parent
  return headers.replace(line, `$1 https://${id}.discordsays.com https://shell.${id}.discordsays.com https://discord.com https://*.discord.com`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const id = process.argv[2] ?? "", headers = discordHeaders(readFileSync("public/_headers", "utf8"), id);
  const env = { ...process.env, VITE_ALLOWED_ORIGINS: `https://${id}.discordsays.com`, VITE_R2_CARDS_BASE: "/.proxy/img" };
  execFileSync("npx", ["vite", "build", "--base=/.proxy/engine/"], { stdio: "inherit", env });
  execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "scripts/split-scripts.ts", "dist/data"], { stdio: "inherit" });
  writeFileSync("dist/_headers", headers);
}
