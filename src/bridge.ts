// Cross-origin iframe bridge: accepts protocol requests from the parent window only, from allowlisted origins only.
import type { EngineHost } from "./host.ts";
import { PROTOCOL, PROTOCOL_VERSION, validateRequest } from "./protocol.ts";

/** Configure with VITE_ALLOWED_ORIGINS="https://nobinder.com,https://preview.nobinder.pages.dev" at build time. */
export const ALLOWED_ORIGINS: string[] = ((import.meta as any).env?.VITE_ALLOWED_ORIGINS ?? "http://localhost:5174,http://127.0.0.1:5174").split(",").map((s: string) => s.trim()).filter(Boolean);

export function startBridge(host: EngineHost, log: (l: string) => void) {
  if (window.parent === window) return; // not embedded
  window.addEventListener("message", async (ev: MessageEvent) => {
    if (ev.source !== window.parent) return; // only our embedder, never sibling frames or popups
    if (!ALLOWED_ORIGINS.includes(ev.origin)) { log(`rejected message from origin ${ev.origin}`); return; }
    const reply = (m: unknown) => window.parent.postMessage(m, ev.origin); // never "*"
    const err = validateRequest(ev.data);
    if (err) {
      return reply({ protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "response", requestId: String(ev.data?.requestId ?? ""), status: "error", error: { code: "BAD_REQUEST", message: err }, metadata: { engineVersion: "", scriptsVersion: "", executionTimeMs: 0, complete: false } });
    }
    const { requestId, action, payload } = ev.data;
    log(`[bridge] ${ev.origin} ${action} ${requestId}`);
    if (action === "CANCEL") { host.cancel(String(payload?.requestId ?? "")); return reply({ protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "response", requestId, status: "success", data: null, metadata: { engineVersion: "", scriptsVersion: "", executionTimeMs: 0, complete: true } }); }
    const res = await host.request(action, payload, { requestId, timeoutMs: payload?.timeoutMs ? payload.timeoutMs + 5000 : undefined, onProgress: (p) => reply(p) });
    reply(res);
  });
  // announce readiness to the embedder, if it told us who it is and it is allowed
  const parentOrigin = new URLSearchParams(location.search).get("parentOrigin");
  if (parentOrigin && ALLOWED_ORIGINS.includes(parentOrigin)) window.parent.postMessage({ protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "ready" }, parentOrigin);
}
