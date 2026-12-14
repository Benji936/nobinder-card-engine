// End-to-end tests against the real wasm engine and real Project Ignis scripts.
// Reference expectations come from card DB attributes and are used ONLY here, never by the engine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeEngine } from "../src/node.ts";
import { analyze } from "../src/engine/analyze.ts";
import { possibleSummons } from "../src/engine/summons.ts";
import { analyzeCard, getSearchableCards, getSummonableCards, validateInteraction, buildRelationIndex, getReverseRelations } from "../src/api.ts";
import { loadEngine, CardDB } from "../src/engine/core.ts";
import { validateRequest } from "../src/protocol.ts";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const { env, scripts } = await nodeEngine();
const db = env.db;
const id = (name: string) => [...db.rows.values()].find((r) => r[9] === name && !r[1])![0];
const row = (c: number) => db.get(c)!;
const level = (c: number) => row(c)[6] & 0xff;
const race = (c: number) => row(c)[7];
const isMonster = (c: number) => (row(c)[3] & 1) !== 0;
// deterministic sample of the catalogue, so tests stay fast
const sample = (n: number) => [...db.rows.values()].filter((r) => !(r[3] & 0x4000) && !r[1]).map((r) => r[0]).filter((_, i) => i % 5 === 0).slice(0, n);
const POOL = sample(2500);
const mainDeck = POOL.filter((c) => !db.isExtra(c));

test("Reinforcement of the Army: candidates come from the engine and equal the Warrior Lv<=4 subset", () => {
  const rota = id("Reinforcement of the Army");
  const r = getSearchableCards(env, rota, { source: "DECK", pool: POOL });
  assert.equal(r.effects.length, 1);
  const e = r.effects[0];
  assert.equal(e.action, "ADD_TO_HAND");
  assert.equal(e.role, "EFFECT");
  assert.deepEqual(e.quantity, { min: 1, max: 1 });
  const expected = mainDeck.filter((c) => isMonster(c) && race(c) & 0x1 && level(c) <= 4).sort();
  assert.deepEqual([...e.matchingCardIds].sort(), expected);
  assert.equal(e.validation, "INCOMPLETE", "a custom pool must never be reported as exhaustive");
});

test("One for One: cost (send from hand) is separated from the effect (Special Summon Lv1)", () => {
  const r = analyzeCard(env, id("One for One"), { source: "DECK", pool: POOL });
  const cost = r.effects.find((e) => e.role === "COST")!;
  const eff = r.effects.find((e) => e.action === "SPECIAL_SUMMON")!;
  assert.equal(cost.action, "SEND_TO_GRAVE");
  assert.ok(cost.source.includes("HAND"));
  assert.ok(eff.matchingCardIds.length > 0);
  assert.ok(eff.matchingCardIds.every((c) => level(c) === 1), "every Special Summon candidate is Level 1");
});

test("Foolish Burial: Deck to GY, monsters only", () => {
  const r = analyzeCard(env, id("Foolish Burial"), { source: "DECK", pool: POOL });
  const e = r.effects.find((x) => x.action === "SEND_TO_GRAVE")!;
  assert.deepEqual(e.source, ["DECK"]);
  assert.equal(e.destination, "GRAVE");
  assert.ok(e.matchingCardIds.every(isMonster));
  assert.ok(e.matchingCardIds.length > mainDeck.filter(isMonster).length * 0.9);
});

test("Monster Reborn: target in GY, recognised as TARGET via MSG_BECOME_TARGET", () => {
  const r = getSummonableCards(env, id("Monster Reborn"), { source: "GRAVE", pool: POOL.slice(0, 300) });
  const e = r.effects[0];
  assert.equal(e.role, "TARGET");
  assert.equal(e.action, "SPECIAL_SUMMON");
  assert.ok(e.matchingCardIds.length > 50 && e.matchingCardIds.every(isMonster));
});

test("Pot of Avarice: multi-target selection of exactly 5", () => {
  const r = analyzeCard(env, id("Pot of Avarice"), { source: "GRAVE", pool: POOL.slice(0, 200) });
  const e = r.effects.find((x) => x.action === "RETURN_TO_DECK")!;
  assert.deepEqual(e.quantity, { min: 5, max: 5 });
  assert.equal(e.role, "TARGET");
});

test("Emergency Teleport: Psychic Lv<=3 only", () => {
  const r = getSummonableCards(env, id("Emergency Teleport"), { source: "DECK", pool: POOL });
  const e = r.effects[0];
  assert.ok(e.matchingCardIds.length > 0);
  assert.ok(e.matchingCardIds.every((c) => race(c) & 0x100000 && level(c) <= 3));
});

test("Sage with Eyes of Blue: Normal Summon trigger explored; 2nd effect needs a custom state", () => {
  const sage = id("Sage with Eyes of Blue");
  const r = analyzeCard(env, sage, { source: "DECK", pool: POOL });
  const trig = r.effects.find((e) => e.trigger.startsWith("NORMAL_SUMMON"))!;
  assert.equal(trig.action, "ADD_TO_HAND");
  assert.ok(trig.matchingCardIds.every((c) => level(c) === 1 && row(c)[8] === 0x10 && row(c)[3] & 0x1000), "LIGHT Tuner Lv1");
  const natural = analyzeCard(env, sage, { source: "DECK", pool: POOL, forceConditions: false });
  assert.ok(natural.unexploredEffects.some((u) => u.validation === "CONDITIONAL"), "ignition effect is unreachable without a monster on the field");
  // custom game state: an Effect Monster on the field and Blue-Eyes in the Deck
  const v = validateInteraction(env, sage, { home: "HAND", field: [id("Effect Veiler")], pool: [id("Blue-Eyes White Dragon"), id("Dark Magician")], zones: ["DECK"], targetId: id("Blue-Eyes White Dragon"), action: "SPECIAL_SUMMON" });
  assert.equal(v.valid, true);
  assert.ok(!v.interactions.some((i) => i.candidates.DECK?.includes(id("Dark Magician"))));
});

test("Reasoning: each declared level is a separate replayed branch", () => {
  const a = analyze(env, { card: id("Reasoning"), home: "HAND", pool: mainDeck.slice(0, 120), zones: ["DECK"] }, { maxBranches: 4 });
  assert.equal(a.branches.length, 4);
  assert.deepEqual(a.branches.map((b) => b.options[0]), [0, 1, 2, 3]);
  assert.equal(a.complete, false, "branch limit must be reported");
});

test("Summon Finder: Tuner Lv3 + non-Tuner Lv4 gives Level 7 Synchros, procedures from proc_synchro.lua", () => {
  const r = possibleSummons(env, [id("Junk Synchron"), id("Gene-Warped Warwolf")], { materials: true, maxResults: 3 });
  const syn = r.results.filter((x) => x.method === "SYNCHRO");
  assert.ok(syn.length > 10);
  // 3 + 4 = 7, or 4 - 3 = 1 for Ursarctic "negative" Synchros: a card-specific rule the engine applies by itself
  assert.ok(syn.every((x) => level(x.code) === 7 || (level(x.code) === 1 && /Ursarctic/.test(row(x.code)[9]))));
  assert.ok(syn.some((x) => level(x.code) === 1), "Ursarctic negative-level Synchro found");
  assert.ok(syn.some((x) => x.code === id("Black Rose Dragon")));
  const replayed = r.results.filter((x) => x.materialsUsed);
  assert.ok(replayed.every((x) => x.summoned && x.materialsUsed!.length === 2));
});

test("Summon Finder: two Level 4 monsters give Rank 4 Xyz and Link-2", () => {
  const r = possibleSummons(env, [id("Gagaga Magician"), id("Goblindbergh")]);
  assert.ok(r.results.some((x) => x.code === id("Daigusto Emeral")));
  assert.ok(r.results.some((x) => x.method === "LINK" && level(x.code) === 2));
});

test("Summon Finder: incompatible materials give no Synchro/Xyz", () => {
  const r = possibleSummons(env, [id("Effect Veiler")]);
  assert.ok(!r.results.some((x) => x.method === "SYNCHRO" || x.method === "XYZ"));
});

test("continuous lock: Vanity's Fiend on the opponent's field removes Special Summon actions", () => {
  const fiend = [id("Vanity's Fiend")];
  const reborn = analyze(env, { card: id("Monster Reborn"), home: "HAND", pool: POOL.slice(0, 300), zones: ["GRAVE"], opponentField: fiend, support: { DECK: [id("Dark Magician")] } });
  assert.equal(reborn.actions.length, 0);
  const ofo = analyze(env, { card: id("One for One"), home: "HAND", pool: mainDeck.slice(0, 300), zones: ["DECK"], opponentField: fiend, support: { HAND: [id("Dark Magician")] } });
  assert.equal(ofo.actions.length, 0);
  const s = possibleSummons(env, [id("Gagaga Magician"), id("Goblindbergh")], { opponentField: fiend });
  assert.equal(s.results.length, 0);
  // control: same scenario without the lock offers the action
  assert.ok(analyze(env, { card: id("Monster Reborn"), home: "HAND", pool: POOL.slice(0, 300), zones: ["GRAVE"], support: { DECK: [id("Dark Magician")] } }).actions.length > 0);
});

test("full Monster Zones: Monster Reborn is not offered", () => {
  const five = Array(5).fill(id("Dark Magician"));
  const r = analyze(env, { card: id("Monster Reborn"), home: "HAND", pool: POOL.slice(0, 300), zones: ["GRAVE"], field: five, support: { DECK: [id("Dark Magician")] } });
  assert.equal(r.actions.length, 0);
});

test("all homes are explored: Lonefire Blossom's field ignition is not hidden by its Normal Summon", () => {
  const r = getSummonableCards(env, id("Lonefire Blossom"), { source: "DECK", pool: mainDeck });
  const e = r.effects.find((x) => x.trigger === "ACTIVATE@MZONE" && x.action === "SPECIAL_SUMMON")!;
  assert.ok(e && e.matchingCardIds.length > 0 && e.matchingCardIds.every((c) => race(c) === 0x400), "Plant monsters");
});

test("forced pass: Sage's 2nd effect resolves on the auto-filled board, tagged CONDITIONAL", () => {
  const r = analyzeCard(env, id("Sage with Eyes of Blue"), { source: "DECK", pool: [...mainDeck, id("Blue-Eyes White Dragon")] });
  const e = r.effects.find((x) => x.forced && x.action === "SPECIAL_SUMMON")!;
  assert.equal(e.validation, "INCOMPLETE"); // custom pool; on the full catalogue it is CONDITIONAL
  assert.match(e.conditions[0], /forced/);
  assert.ok(e.matchingCardIds.includes(id("Blue-Eyes White Dragon")));
  assert.ok(e.matchingCardIds.every((c) => row(c)[2].includes(0xdd)), "Blue-Eyes archetype only");
  assert.ok(!r.effects.some((x) => x.forced && x.effectIndex === 0), "effects reached naturally are not re-run by the harness");
});

test("forced pass: Sangan's GY trigger and Mirror Force's battle trigger are explored", () => {
  const sangan = analyzeCard(env, id("Sangan"), { source: "DECK", pool: mainDeck });
  const s = sangan.effects.find((x) => x.forced && x.action === "ADD_TO_HAND")!;
  assert.ok(s.matchingCardIds.length > 0 && s.matchingCardIds.every((c) => isMonster(c) && row(c)[4] <= 1500));
  const mf = analyzeCard(env, id("Mirror Force"), { source: "DECK", pool: mainDeck.slice(0, 50) });
  assert.ok(mf.effects.some((x) => x.forced && x.resolved.some((m) => m.from === "MZONE" && m.to === "GRAVE")));
});

test("user pick: Small World reveals the chosen monster, and the Deck bridge follows that choice", () => {
  const sw = id("Small World"), ash = id("Ash Blossom & Joyous Spring");
  const base = analyzeCard(env, sw, { source: "DECK", pool: mainDeck });
  const reveal = base.effects.find((e) => e.source.includes("HAND"))!;
  assert.ok(reveal, "first step reveals from the hand");
  const r = analyzeCard(env, sw, { source: "DECK", pool: mainDeck, picks: [{ action: reveal.actionKey, step: reveal.step, code: ash, zone: "HAND" }] });
  const steps = r.effects.filter((e) => e.actionKey === reveal.actionKey);
  assert.deepEqual(steps[0].chosen, [ash], "the engine revealed the picked card");
  // reference rule, used only here: exactly one of Type, Attribute, Level, ATK, DEF in common
  const a = row(ash);
  const one = (c: number) => { const x = row(c); return [x[7] === a[7], x[8] === a[8], level(c) === level(ash), x[4] === a[4], x[5] === a[5]].filter(Boolean).length === 1; };
  const bridge = steps[1];
  assert.ok(bridge.matchingCardIds.length > 0);
  assert.ok(bridge.matchingCardIds.every(one), "every bridge shares exactly one property with Ash Blossom");
});

test("card without effect: nothing explored, still complete", () => {
  const r = analyzeCard(env, id("Dark Magician"), { source: "DECK", pool: mainDeck.slice(0, 100) });
  assert.equal(r.registeredEffects.length, 0);
  assert.equal(r.effects.length, 0);
});

test("script error is reported, not thrown", async () => {
  const wasm = readFileSync(createRequire(import.meta.url).resolve("ocgcore-wasm/lib/ocgcore.sync.wasm"));
  const broken = await loadEngine(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength), new CardDB([...db.rows.values()]),
    (n) => (n === "c32807846.lua" ? "error('boom')" : scripts[n] ?? null));
  const r = analyzeCard(broken, 32807846, { source: "DECK", pool: mainDeck.slice(0, 50) });
  assert.ok(r.errors.some((e) => e.includes("boom")));
  assert.equal(r.effects.length, 0);
});

test("timeout yields an explicitly incomplete result", () => {
  const r = analyzeCard(env, id("Monster Reborn"), { source: "GRAVE", pool: POOL, timeoutMs: 1 });
  assert.equal(r.complete, false);
  assert.ok(r.incompleteReasons.some((x) => x.includes("timeout")));
});

test("reverse relations: inverted forward results", () => {
  const idx = buildRelationIndex(env, [id("Reinforcement of the Army"), id("Foolish Burial")], { source: "DECK", pool: mainDeck.slice(0, 400) });
  const warrior = mainDeck.slice(0, 400).find((c) => isMonster(c) && race(c) & 1 && level(c) <= 4)!;
  const rel = getReverseRelations(idx, warrior);
  assert.ok(rel.relations.some((x) => x.from === id("Reinforcement of the Army") && x.action === "ADD_TO_HAND"));
  assert.ok(rel.relations.some((x) => x.from === id("Foolish Burial") && x.action === "SEND_TO_GRAVE"));
});

test("protocol validation rejects malformed requests", () => {
  const ok = { protocol: "nobinder-card-engine", version: 1, type: "request", requestId: "a-1", action: "GET_SEARCHABLE_CARDS", payload: { cardId: 32807846, source: "DECK" } };
  assert.equal(validateRequest(ok), null);
  assert.match(validateRequest({ ...ok, version: 2 })!, /version/);
  assert.match(validateRequest({ ...ok, action: "EVAL" })!, /unknown action/);
  assert.match(validateRequest({ ...ok, payload: { cardId: "x" } })!, /cardId/);
  assert.match(validateRequest({ ...ok, payload: { cardId: 1, source: "MOON" } })!, /source/);
  assert.match(validateRequest({ ...ok, requestId: "<script>" })!, /requestId/);
  assert.match(validateRequest({ ...ok, action: "GET_POSSIBLE_SUMMONS", payload: { materials: [1, 2, 3, 4, 5, 6] } })!, /materials/);
});
