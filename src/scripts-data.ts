// scripts.json (the CardScripts, ~34 MB) is split into parts at build time: Cloudflare Pages refuses files over 25 MiB.
// `vite build` runs scripts/split-scripts.ts, which writes data/scripts-N.json and lists them in version.json
// ("scriptParts"). Dev serves the whole scripts.json, and so does any build without the list.

/** Group the scripts into parts of at most `maxBytes` (UTF-8, as JSON). */
export function splitScripts(scripts: Record<string, string>, maxBytes: number): Record<string, string>[] {
  const parts: Record<string, string>[] = [];
  let cur: Record<string, string> = {}, size = 2;
  for (const [k, v] of Object.entries(scripts)) {
    const n = Buffer.byteLength(JSON.stringify(k) + JSON.stringify(v)) + 2;
    if (size + n > maxBytes && size > 2) { parts.push(cur); cur = {}; size = 2; }
    cur[k] = v; size += n;
  }
  parts.push(cur);
  return parts;
}

/** All scripts: the parts listed in version.json, merged, else the whole scripts.json. `json` fetches (and caches) one file. */
export async function loadScripts(version: { scriptParts?: string[] }, data: string, json: (url: string) => Promise<any>): Promise<Record<string, string>> {
  if (!version.scriptParts?.length) return json(`${data}scripts.json`);
  return Object.assign({}, ...(await Promise.all(version.scriptParts.map((p) => json(`${data}${p}`)))));
}
