// Discord's URL mappings on http://localhost:5190, with a policy that refuses every outside host as its proxy does.
//   /engine -> dist   /img -> the card image bucket   / -> dist   (each also under /.proxy)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
const DIST = new URL("../dist/", import.meta.url).pathname, IMG = "https://pub-a7826d0bf6284cb18b0f60f24462f35b.r2.dev";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".webp": "image/webp", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const CSP = "default-src 'self' blob: data: 'unsafe-inline' 'unsafe-eval'; frame-ancestors http://localhost:5190";
createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/\.proxy(?=\/)/, "");
  res.setHeader("Content-Security-Policy", CSP);
  try {
    if (path.startsWith("/img/")) {
      const r = await fetch(IMG + path.slice(4));
      res.writeHead(r.status, { "Content-Type": r.headers.get("content-type") ?? "" });
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    let file = normalize(path.replace(/^\/engine(?=\/)/, ""));
    if (file.endsWith("/")) file += "index.html"; else if (!extname(file)) file += ".html";
    const body = await readFile(join(DIST, file));
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(body);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(5190, "localhost", () => console.log("http://localhost:5190"));
