// Card scripts, fetched as they are needed. The core reads scripts synchronously, so a script it asks for that isn't here
// yet is noted, fetched, and the engine work is done again from a fresh duel (`settle`).
import type { CardDB } from "./core.ts";
import type { SimSetup } from "./session.ts";

const CARD = /^c\d+\.lua$/;

/** The scripts a deck-only duel starts with: every card of the deck, and the card an alternate artwork stands for. */
export const scriptNames = (db: CardDB, s: SimSetup): string[] =>
  [...(s.main.mode === "list" ? s.main.cards : []), ...(s.extra.mode === "list" ? s.extra.cards : [])]
    .flatMap((c) => [c, db.get(c)?.[1] || c]).map((c) => `c${c}.lua`);

export class ScriptStore {
  private have: Map<string, string | null>;
  private asked = new Set<string>();
  private whole = false;
  private fetchOne: (name: string) => Promise<string | null>;

  /** `fetchOne`: null when the card has no script; it throws when the download failed. */
  constructor(shared: Record<string, string>, fetchOne: (name: string) => Promise<string | null>) {
    this.have = new Map(Object.entries(shared));
    this.fetchOne = fetchOne;
  }

  read = (name: string): string | null => {
    const s = this.have.get(name);
    if (s === undefined && !this.whole && CARD.test(name)) this.asked.add(name);
    return s ?? null;
  };

  /** Every script: nothing is fetched one by one from here on. */
  fill(all: Record<string, string>) { this.have = new Map(Object.entries(all)); this.whole = true; }

  async need(names: string[]) {
    if (this.whole) return;
    const todo = [...new Set(names)].filter((n) => !this.have.has(n));
    await Promise.all(todo.map(async (n) => { this.have.set(n, await this.fetchOne(n)); }));
  }

  /** Runs engine work; when it met scripts that weren't here, `reset` drops the duel, they are fetched and it runs again. */
  async settle<T>(run: () => T, reset: () => void): Promise<T> {
    for (;;) {
      this.asked.clear();
      const out = run();
      if (!this.asked.size) return out;
      reset();
      await this.need([...this.asked]);
    }
  }
}
