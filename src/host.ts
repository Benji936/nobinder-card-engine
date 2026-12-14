// Main-thread side: owns the Worker, serialises requests, enforces timeouts and cancellation.
// The engine is synchronous inside the worker, so the only way to stop a running analysis is terminate() + restart.
import { PROTOCOL, PROTOCOL_VERSION, type Action, type Progress, type Response } from "./protocol.ts";

interface Job { started?: number; requestId: string; action: Action; payload: unknown; timeoutMs: number; resolve: (r: Response) => void; onProgress?: (p: Progress) => void }

export class EngineHost {
  private worker!: Worker;
  private queue: Job[] = [];
  private current: Job | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  restarts = 0;
  onLog: (line: string) => void = () => {};

  constructor() { this.spawn(); }

  private spawn() {
    this.worker = new Worker(new URL("./worker/engine.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (ev) => {
      const m = ev.data;
      if (m?.type === "progress") { const c = this.current; if (c && c.requestId === m.requestId) c.onProgress?.(m); return; }
      if (m?.type === "response" && this.current?.requestId === m.requestId) this.finish(m);
    };
    this.worker.onerror = (e) => { this.onLog(`worker error: ${e.message}`); this.abort("error", "WORKER_CRASH", e.message || "worker crashed"); };
  }

  private finish(r: Response) {
    if (this.timer) clearTimeout(this.timer);
    const job = this.current!;
    this.current = null;
    job.resolve(r);
    this.next();
  }

  private abort(status: Response["status"], code: string, message: string) {
    if (!this.current) return;
    this.worker.terminate();
    this.restarts++;
    this.onLog(`worker terminated (${code}); restarting`);
    this.spawn();
    this.finish({ protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "response", requestId: this.current.requestId, status, error: { code, message }, metadata: { engineVersion: "", scriptsVersion: "", executionTimeMs: Math.round(performance.now() - (this.current.started ?? performance.now())), complete: false } });
  }

  private next() {
    if (this.current || !this.queue.length) return;
    this.current = this.queue.shift()!;
    this.current.started = performance.now();
    const { requestId, action, payload, timeoutMs } = this.current;
    this.timer = setTimeout(() => this.abort("timeout", "TIMEOUT", `no answer within ${timeoutMs} ms; worker restarted`), timeoutMs);
    this.worker.postMessage({ protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "request", requestId, action, payload });
  }

  request(action: Action, payload: unknown, opts: { requestId?: string; timeoutMs?: number; onProgress?: (p: Progress) => void } = {}): Promise<Response> {
    const requestId = opts.requestId ?? `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve) => {
      this.queue.push({ requestId, action, payload, timeoutMs: opts.timeoutMs ?? 120_000, resolve, onProgress: opts.onProgress });
      this.next();
    });
  }

  cancel(requestId: string) {
    const q = this.queue.findIndex((j) => j.requestId === requestId);
    if (q >= 0) {
      const [job] = this.queue.splice(q, 1);
      job.resolve({ protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "response", requestId, status: "cancelled", metadata: { engineVersion: "", scriptsVersion: "", executionTimeMs: 0, complete: false } });
    } else if (this.current?.requestId === requestId) this.abort("cancelled", "CANCELLED", "cancelled by caller; worker restarted");
  }
}
