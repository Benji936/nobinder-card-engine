// The embed's pure helpers (src/sim/embed.ts): NoBinder zone keys, step kinds, cards from outside the deck, origins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actOf, guessParent, originAllowed, outsideCards, parseOrigins, zonesOf } from "../src/sim/embed.ts";

test("board → NoBinder zone keys and positions", () => {
  const mon = (code: number, position: number) => ({ code, position });
  const z = zonesOf({
    monsters: [mon(1, 1), null, mon(3, 4), null, mon(5, 8), mon(6, 1), null],
    spells: [null, mon(12, 10), null, null, null, mon(16, 1)],
  });
  assert.deepEqual(z, {
    m1: { card: 1, pos: "atk" }, m3: { card: 3, pos: "def" }, m5: { card: 5, pos: "set" }, emzL: { card: 6, pos: "atk" },
    s2: { card: 12, pos: "set" }, fs: { card: 16, pos: "atk" },
  });
});

test("step kinds", () => {
  const s = (answer: any, kind = "SELECT_IDLECMD") => ({ answer, prompt: { kind } as any });
  assert.equal(actOf([s({ t: "idle", action: "spsummon", index: 0 }), s({ t: "position", position: 1 }, "SELECT_POSITION")]), "summon");
  assert.equal(actOf([s({ t: "idle", action: "summon", index: 0 }), s({ t: "position", position: 4 }, "SELECT_POSITION")]), "defense");
  assert.equal(actOf([s({ t: "idle", action: "sset", index: 0 })]), "set");
  assert.equal(actOf([s({ t: "idle", action: "activate", index: 0 })]), "activate");
  assert.equal(actOf([s({ t: "index", index: 0 }, "SELECT_CHAIN")]), "activate");
  assert.equal(actOf([s({ t: "yesno", yes: true }, "SELECT_EFFECTYN")]), "activate");
  assert.equal(actOf([s({ t: "idle", action: "ep" })]), "other");
});

test("copies beyond the deck list", () => {
  assert.deepEqual(outsideCards([1, 1, 2, 3, 3], [1, 2, 3]), [1, 3]);
  assert.deepEqual(outsideCards([], [1]), []);
});

test("origins: exact matches only", () => {
  const allowed = parseOrigins(" https://nobinder.com/, https://www.nobinder.com ", "x");
  assert.deepEqual(allowed, ["https://nobinder.com", "https://www.nobinder.com"]);
  assert.deepEqual(parseOrigins("", "http://localhost:5173"), ["http://localhost:5173"]);
  assert.equal(guessParent(allowed, { referrer: "https://www.nobinder.com/deck/12" }), "https://www.nobinder.com");
  assert.equal(guessParent(allowed, { ancestor: "https://evil.example", referrer: "https://nobinder.com.evil.example/" }), null);
  assert.equal(guessParent(allowed, { query: "https://nobinder.com" }), "https://nobinder.com");
});

test("origins: https://*.<suffix> matches one label of a Pages preview, nothing else", () => {
  const allowed = parseOrigins("https://nobinder.com,https://*.nobinder.pages.dev,https://*.nobinderapp.pages.dev", "x");
  for (const o of ["https://555790b8.nobinder.pages.dev", "https://claude-engine-iframe-host-8d.nobinder.pages.dev",
    "https://preview.nobinder.pages.dev", "https://abc123.nobinderapp.pages.dev", "https://nobinder.com"])
    assert.equal(originAllowed(allowed, o), true, o);
  for (const o of ["https://nobinder.pages.dev", "https://evil-nobinder.pages.dev", "https://evilnobinder.pages.dev",
    "https://x.nobinder.pages.dev.evil.com", "https://a.b.nobinder.pages.dev", "http://x.nobinder.pages.dev",
    "https://x.nobinder.pages.dev:8443", "https://x.nobinder.pages.dev/", "https://-x.nobinder.pages.dev",
    "https://x-.nobinder.pages.dev", "https://.nobinder.pages.dev", "https://user@x.nobinder.pages.dev",
    "https://x.other.pages.dev", "https://*.nobinder.pages.dev", "null", "", null, undefined])
    assert.equal(originAllowed(allowed, o as any), false, String(o));
  // a wildcard entry only ever matches https
  assert.equal(originAllowed(["https://*.localhost"], "http://x.localhost"), false);
  assert.equal(guessParent(allowed, { referrer: "https://555790b8.nobinder.pages.dev/en/decks/1" }), "https://555790b8.nobinder.pages.dev");
  assert.equal(guessParent(allowed, { referrer: "https://555790b8.nobinder.pages.dev.evil.com/" }), null);
});
