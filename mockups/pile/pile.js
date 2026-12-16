// Shared fake data + helpers for the pile viewer mockups. Stats come from public/data/cards.json; no engine runs here.
const C = (id, n, k, lv, atk, def, attr, race, tuner = false) => ({ id, n, k, lv, atk, def, attr, race, tuner });
export const CARDS = Object.fromEntries([
  // Extra Deck
  C(58071334, "Snake-Eyes Doomed Dragon", "Fusion", 8, 3000, 2500, "FIRE", "Dragon"),
  C(46640168, "Fiendsmith's Lacrima", "Fusion", 6, 2400, 2400, "LIGHT", "Fiend"),
  C(82135803, "Fiendsmith's Desirae", "Fusion", 9, 2800, 2400, "LIGHT", "Fiend"),
  C(11765832, "Garura, Wings of Resonant Life", "Fusion", 6, 1500, 2400, "DARK", "Winged Beast"),
  C(44146295, "Mirrorjade the Iceblade Dragon", "Fusion", 8, 3000, 2500, "DARK", "Wyrm"),
  C(84815190, "Baronne de Fleur", "Synchro", 10, 3000, 2400, "WIND", "Warrior"),
  C(22850702, "Chaos Angel", "Synchro", 10, 3500, 2800, "DARK", "Fiend"),
  C(90448279, "Divine Arsenal AA-ZEUS - Sky Thunder", "Xyz", 12, 3000, 3000, "LIGHT", "Machine"),
  C(90590303, "Number 41: Bagooska the Terribly Tired Tapir", "Xyz", 4, 2100, 2000, "EARTH", "Fiend"),
  C(2463794, "Fiendsmith's Requiem", "Link", 1, 600, null, "LIGHT", "Fiend"),
  C(49867899, "Fiendsmith's Sequence", "Link", 2, 1200, null, "LIGHT", "Fiend"),
  C(65741786, "I:P Masquerena", "Link", 2, 800, null, "DARK", "Cyberse"),
  C(29301450, "S:P Little Knight", "Link", 2, 1600, null, "DARK", "Warrior"),
  C(2772337, "Promethean Princess, Bestower of Flames", "Link", 3, 2700, null, "FIRE", "Fiend"),
  C(98127546, "Underworld Goddess of the Closed World", "Link", 5, 3000, null, "LIGHT", "Fiend"),
  // not in the Extra Deck list, but the board check says they could be summoned now
  C(86066372, "Accesscode Talker", "Link", 4, 2300, null, "DARK", "Cyberse"),
  C(38342335, "Knightmare Unicorn", "Link", 3, 2200, null, "DARK", "Fiend"),
  C(71818935, "Moon of the Closed Heaven", "Link", 2, 1200, null, "LIGHT", "Fiend"),
  C(2857636, "Knightmare Phoenix", "Link", 2, 1900, null, "FIRE", "Fiend"),
  C(50277355, "Cross-Sheep", "Link", 2, 700, null, "EARTH", "Beast"),
  C(41999284, "Linkuriboh", "Link", 1, 300, null, "DARK", "Cyberse"),
  C(60303245, "Salamangreat Almiraj", "Link", 1, 0, null, "FIRE", "Cyberse"),
  C(94259633, "Relinquished Anima", "Link", 1, 0, null, "DARK", "Spellcaster"),
  C(96633955, "Swordsoul Supreme Sovereign - Chengying", "Synchro", 10, 3000, 3000, "WATER", "Wyrm"),
  C(73580471, "Black Rose Dragon", "Synchro", 7, 2400, 1800, "FIRE", "Dragon"),
  // Main Deck
  C(9674034, "Snake-Eye Ash", "Monster", 1, 800, 1000, "FIRE", "Pyro"),
  C(90241276, "Snake-Eyes Poplar", "Monster", 1, 700, 200, "FIRE", "Pyro"),
  C(45663742, "Snake-Eye Oak", "Monster", 1, 900, 200, "FIRE", "Pyro"),
  C(12058741, "Snake-Eye Birch", "Monster", 1, 0, 2100, "FIRE", "Pyro"),
  C(72270339, "Diabellstar the Black Witch", "Monster", 7, 2500, 2000, "DARK", "Spellcaster"),
  C(27260347, "Snake-Eyes Diabellstar", "Monster", 8, 2800, 2600, "FIRE", "Spellcaster"),
  C(53765052, "Diabellze the Original Sinkeeper", "Monster", 7, 2500, 2000, "LIGHT", "Illusion"),
  C(48452496, "Snake-Eyes Flamberge Dragon", "Monster", 8, 3000, 2500, "FIRE", "Dragon"),
  C(60764609, "Fiendsmith Engraver", "Monster", 6, 1800, 2400, "LIGHT", "Fiend"),
  C(28803166, "Lacrima the Crimson Tears", "Monster", 4, 1200, 1200, "LIGHT", "Fiend"),
  C(97651498, "Fabled Lurrie", "Monster", 1, 200, 400, "LIGHT", "Fiend"),
  C(14558127, "Ash Blossom & Joyous Spring", "Monster", 3, 0, 1800, "FIRE", "Zombie", true),
  C(97268402, "Effect Veiler", "Monster", 1, 0, 0, "LIGHT", "Spellcaster", true),
  C(73642296, "Ghost Belle & Haunted Mansion", "Monster", 3, 0, 1800, "EARTH", "Zombie", true),
  C(23434538, "Maxx \"C\"", "Monster", 2, 500, 200, "EARTH", "Insect"),
  C(94145021, "Droll & Lock Bird", "Monster", 1, 0, 0, "WIND", "Spellcaster"),
  C(27204311, "Nibiru, the Primal Being", "Monster", 11, 3000, 600, "LIGHT", "Rock"),
  C(89023486, "Original Sinful Spoils - Snake-Eye", "Spell"),
  C(80845034, "WANTED: Seeker of Sinful Spoils", "Spell"),
  C(67457739, "Sinful Spoils Struggle", "Spell"),
  C(98567237, "Fiendsmith's Tract", "Spell"),
  C(24224830, "Called by the Grave", "Spell"),
  C(25311006, "Triple Tactics Talent", "Spell"),
  C(84211599, "Pot of Prosperity", "Spell"),
  C(65681983, "Crossout Designator", "Spell"),
  C(85106525, "Bonfire", "Spell"),
  C(10045474, "Infinite Impermanence", "Trap"),
  C(99989863, "Fiendsmith in Paradise", "Trap"),
].map((c) => [c.id, c]));

const ids = (...names) => names.map((n) => +Object.values(CARDS).find((c) => c.n === n).id);

/** Each pile: the cards in it (GY / banished oldest first, like the engine), plus what you can do with some of them right now. */
export const PILES = {
  deck: {
    label: "Deck", note: "Order hidden. Shown sorted; searches and draws come from here.",
    cards: ids("Snake-Eye Ash", "Snake-Eye Ash", "Snake-Eyes Poplar", "Snake-Eye Oak", "Snake-Eye Birch", "Diabellstar the Black Witch", "Diabellstar the Black Witch",
      "Snake-Eyes Diabellstar", "Diabellze the Original Sinkeeper", "Snake-Eyes Flamberge Dragon", "Fiendsmith Engraver", "Lacrima the Crimson Tears", "Fabled Lurrie",
      "Ash Blossom & Joyous Spring", "Ash Blossom & Joyous Spring", "Effect Veiler", "Ghost Belle & Haunted Mansion", "Maxx \"C\"", "Maxx \"C\"",
      "Original Sinful Spoils - Snake-Eye", "Original Sinful Spoils - Snake-Eye", "WANTED: Seeker of Sinful Spoils", "Sinful Spoils Struggle", "Fiendsmith's Tract",
      "Called by the Grave", "Triple Tactics Talent", "Crossout Designator", "Bonfire", "Infinite Impermanence", "Infinite Impermanence"),
    acts: {},
  },
  gy: {
    label: "GY", note: "Newest first.",
    cards: ids("Pot of Prosperity", "Snake-Eye Ash", "Original Sinful Spoils - Snake-Eye", "Snake-Eyes Poplar", "Diabellstar the Black Witch", "WANTED: Seeker of Sinful Spoils",
      "Fiendsmith Engraver", "Fiendsmith's Tract", "Lacrima the Crimson Tears", "Fabled Lurrie", "Fiendsmith's Requiem", "Snake-Eye Oak", "Called by the Grave",
      "Ash Blossom & Joyous Spring", "Effect Veiler", "Infinite Impermanence", "Maxx \"C\"", "Snake-Eyes Flamberge Dragon", "Fiendsmith's Sequence",
      "Triple Tactics Talent", "Crossout Designator").reverse(),
    acts: { 60764609: "Special Summon it", 2463794: "Equip to a LIGHT Fiend", 90241276: "Special Summon it" },
  },
  banished: {
    label: "Banished", note: "Newest first.",
    cards: ids("Droll & Lock Bird", "Nibiru, the Primal Being", "Ghost Belle & Haunted Mansion", "Fiendsmith in Paradise", "Snake-Eye Birch", "Effect Veiler").reverse(),
    acts: {},
  },
  extra: {
    label: "Extra Deck", note: "",
    cards: ids("Snake-Eyes Doomed Dragon", "Fiendsmith's Lacrima", "Fiendsmith's Desirae", "Garura, Wings of Resonant Life", "Mirrorjade the Iceblade Dragon",
      "Baronne de Fleur", "Chaos Angel", "Divine Arsenal AA-ZEUS - Sky Thunder", "Number 41: Bagooska the Terribly Tired Tapir", "Fiendsmith's Requiem",
      "Fiendsmith's Sequence", "I:P Masquerena", "S:P Little Knight", "Promethean Princess, Bestower of Flames", "Underworld Goddess of the Closed World"),
    acts: { 2463794: "Link Summon", 49867899: "Link Summon", 65741786: "Link Summon", 29301450: "Link Summon", 2772337: "Link Summon" },
    also: ids("Accesscode Talker", "Knightmare Unicorn", "Moon of the Closed Heaven", "Knightmare Phoenix", "Cross-Sheep", "Linkuriboh", "Salamangreat Almiraj",
      "Relinquished Anima", "Swordsoul Supreme Sovereign - Chengying", "Black Rose Dragon"),
  },
};

/** A pick prompt to show selection: banish 2 monsters from the GY. */
export const PICK = { pile: "gy", need: 2, title: "Banish 2 monsters from your GY", source: 27260347, ok: (c) => c.lv != null && c.k === "Monster" };

export const card = (id) => CARDS[id];
export const thumb = (id) => `https://images.ygoprodeck.com/images/cards_small/${id}.jpg`;
export const big = (id) => `https://images.ygoprodeck.com/images/cards/${id}.jpg`;
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const img = (id, w = 59, h = 86) => `<img src="${thumb(id)}" alt="" width="${w}" height="${h}" draggable="false">`;
export const isExtraKind = (k) => k === "Fusion" || k === "Synchro" || k === "Xyz" || k === "Link";
export const isMonster = (c) => c.lv != null;
/** "Lv 8", "Rank 4", "Link-2", or "" for Spells/Traps. */
export const lvl = (c) => c.lv == null ? "" : c.k === "Xyz" ? `Rank ${c.lv}` : c.k === "Link" ? `Link-${c.lv}` : `Lv ${c.lv}`;
export const lvShort = (c) => c.lv == null ? "" : c.k === "Xyz" ? `R${c.lv}` : c.k === "Link" ? `L${c.lv}` : `${c.lv}`;
export const stats = (c) => c.lv == null ? "" : c.def == null ? `${c.atk} ATK` : `${c.atk} / ${c.def}`;
export const kindLabel = (c) => c.k === "Monster" ? (c.tuner ? "Tuner" : "Monster") : c.k;
/** One line under a name: "Link-2 · DARK Cyberse · 800 ATK". */
export const meta = (c) => c.lv == null ? `${c.k} Card` : [lvl(c), `${c.attr} ${c.race}${c.tuner ? " Tuner" : ""}`, stats(c)].join(", ");
export const KIND_ORDER = ["Monster", "Spell", "Trap", "Fusion", "Synchro", "Xyz", "Link"];
export const ATTRS = ["DARK", "LIGHT", "FIRE", "WATER", "EARTH", "WIND"];

/** Groups a list of ids by a key, keeping the given group order. */
export function groupBy(list, keyFn, order) {
  const m = new Map();
  for (const id of list) { const k = keyFn(card(id)); if (!m.has(k)) m.set(k, []); m.get(k).push(id); }
  return [...m.entries()].sort((a, b) => order ? order.indexOf(a[0]) - order.indexOf(b[0]) : 0);
}

/** Roving focus over a set of buttons laid out in a grid: arrows, Home/End. Returns nothing; reads columns from layout. */
export function gridKeys(root, sel = "[data-id]") {
  root.addEventListener("keydown", (e) => {
    const items = [...root.querySelectorAll(sel)].filter((b) => b.offsetParent);
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    const top0 = items[0].getBoundingClientRect().top;
    const cols = Math.max(1, items.findIndex((b) => b.getBoundingClientRect().top > top0 + 4) === -1 ? items.length : items.findIndex((b) => b.getBoundingClientRect().top > top0 + 4));
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    let j = step != null ? i + step : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : -1;
    if (j < 0 || j >= items.length) return;
    e.preventDefault();
    items[i].tabIndex = -1; items[j].tabIndex = 0; items[j].focus();
  });
}

/** The review strip at the top of every mockup: concept switcher + Browse / Pick toggle. */
export function reviewBar(current, mode, onMode) {
  const el = document.createElement("nav");
  el.className = "review";
  el.setAttribute("aria-label", "Mockup controls");
  const links = [["a-sheet.html", "A Contact sheet"], ["b-shelves.html", "B Shelves"], ["c-ledger.html", "C Ledger"], ["d-fan.html", "D Fan + tray"]];
  el.innerHTML = `<a href="index.html" class="home">All concepts</a>${links.map(([h, t]) => `<a href="${h}"${h === current ? ' aria-current="page"' : ""}>${t}</a>`).join("")}
    <span class="sp"></span><span class="seg" role="group" aria-label="Scenario"><button type="button" data-mode="browse" aria-pressed="${mode === "browse"}">Browse</button><button type="button" data-mode="pick" aria-pressed="${mode === "pick"}">Pick 2 (GY)</button></span>`;
  el.addEventListener("click", (e) => { const b = e.target.closest("[data-mode]"); if (b) onMode(b.dataset.mode); });
  document.body.prepend(el);
  return (m) => el.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === m)));
}
