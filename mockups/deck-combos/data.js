// Static data for the deck-combos mockups. Every passcode and name was checked against public/data/cards.json.
// No engine runs here: the field, steps and lists are drawn from these literals.

export const CARDS = {
  // Main Deck
  9674034: "Snake-Eye Ash", 45663742: "Snake-Eye Oak", 90241276: "Snake-Eyes Poplar", 12058741: "Snake-Eye Birch",
  72270339: "Diabellstar the Black Witch", 48452496: "Snake-Eyes Flamberge Dragon", 60764609: "Fiendsmith Engraver",
  97651498: "Fabled Lurrie", 14558127: "Ash Blossom & Joyous Spring", 23434538: 'Maxx "C"', 97268402: "Effect Veiler",
  59438930: "Ghost Ogre & Snow Rabbit", 27204311: "Nibiru, the Primal Being", 89023486: "Original Sinful Spoils - Snake-Eye",
  80845034: "WANTED: Seeker of Sinful Spoils", 98567237: "Fiendsmith's Tract", 53639887: "Divine Temple of the Snake-Eye",
  85106525: "Bonfire", 65681983: "Crossout Designator", 10045474: "Infinite Impermanence", 99989863: "Fiendsmith in Paradise",
  67457739: "Sinful Spoils Struggle",
  // Extra Deck
  2463794: "Fiendsmith's Requiem", 49867899: "Fiendsmith's Sequence", 32991300: "Fiendsmith's Agnumday",
  46640168: "Fiendsmith's Lacrima", 82135803: "Fiendsmith's Desirae", 11464648: "Fiendsmith's Rextremende",
  93860227: "Necroquip Princess", 58071334: "Snake-Eyes Doomed Dragon", 79415624: "Snake-Eyes Vengeance Dragon",
  2772337: "Promethean Princess, Bestower of Flames", 29301450: "S:P Little Knight", 65741786: "I:P Masquerena",
  86066372: "Accesscode Talker", 98127546: "Underworld Goddess of the Closed World", 50277355: "Cross-Sheep",
  // Not in the deck (found through search in the simulator)
  24224830: "Called by the Grave", 26334139: "Sinful Spoils Subdual", 24081957: "Sinful Spoils of Subversion - Snake-Eye",
  88695895: "Guilt of the Sinful Spoils",
};

export const DECK = {
  name: "Snake-Eye Fiendsmith",
  main: [
    [9674034, 3], [45663742, 2], [90241276, 3], [12058741, 1], [72270339, 2], [48452496, 1], [60764609, 3], [97651498, 1],
    [14558127, 3], [23434538, 3], [97268402, 2], [59438930, 2], [27204311, 1], [89023486, 2], [80845034, 1], [98567237, 2],
    [53639887, 1], [85106525, 1], [65681983, 1], [10045474, 3], [99989863, 1], [67457739, 1],
  ],
  extra: [2463794, 49867899, 32991300, 46640168, 82135803, 11464648, 93860227, 58071334, 79415624, 2772337, 29301450, 65741786, 86066372, 98127546, 50277355].map((id) => [id, 1]),
};
export const count = (zone) => zone.reduce((n, [, c]) => n + c, 0);
export const inDeck = (id) => [...DECK.main, ...DECK.extra].find(([c]) => c === id)?.[1] ?? 0;

// End boards: zone keys follow the field: emzL emzR, m1-m5, s1-s5, fs. pos: atk | def | set.
export const COMBOS = [
  {
    id: "c1", name: "Engraver 1-card", steps: 17, edited: "3 Dec", plays: 12,
    starters: [60764609],
    board: { emzL: [29301450], m2: [48452496], m3: [82135803], m4: [2772337], s3: [2463794, "set"] },
    gy: 9,
  },
  {
    id: "c2", name: "Ash + Diabellstar", steps: 22, edited: "1 Dec", plays: 4,
    starters: [9674034, 72270339],
    board: { emzR: [86066372], m1: [58071334], m3: [82135803], m5: [48452496], s2: [89023486, "set"], s4: [10045474, "set"] },
    gy: 14,
  },
  {
    id: "c3", name: "Poplar Normal Summon", steps: 11, edited: "28 Nov", plays: 7,
    starters: [90241276],
    board: { emzL: [65741786], m3: [48452496], m4: [2772337, "def"] },
    gy: 6,
  },
  {
    id: "c4", name: "Through Ash Blossom", steps: 14, edited: "Today", plays: 0,
    starters: [60764609, 45663742], versus: 14558127, outside: [24224830],
    board: { emzL: [29301450], m2: [82135803], m4: [48452496], s1: [24224830, "set"] },
    gy: 11,
  },
  {
    id: "c5", name: "Engraver + Diabellstar", steps: 26, edited: "24 Nov", plays: 3,
    starters: [60764609, 72270339],
    board: { emzL: [98127546], m1: [58071334], m2: [82135803], m4: [48452496], m5: [93860227], s2: [89023486, "set"] },
    gy: 15,
  },
  {
    id: "c6", name: "Oak + WANTED", steps: 15, edited: "20 Nov", plays: 5,
    starters: [45663742, 80845034],
    board: { emzR: [65741786], m2: [48452496], m3: [79415624, "def"], s3: [89023486, "set"] },
    gy: 8,
  },
];

// The simulator mockup: a new combo, nine steps in.
export const SIM = {
  name: "Engraver into Called by",
  hand: [24224830, 14558127, 10045474],
  startHand: [60764609, 24224830, 14558127, 10045474, 23434538],
  steps: [
    [60764609, "Fiendsmith Engraver: discard it, add Fiendsmith's Tract"],
    [98567237, "Activate Fiendsmith's Tract: add Fabled Lurrie, discard it"],
    [97651498, "Fabled Lurrie: Special Summon itself"],
    [60764609, "Fiendsmith Engraver: Special Summon it from the GY"],
    [2463794, "Link Summon Fiendsmith's Requiem"],
    [98567237, "Fiendsmith's Tract: Fusion Summon Fiendsmith's Lacrima"],
    [46640168, "Fiendsmith's Lacrima: Special Summon Fiendsmith's Requiem"],
    [49867899, "Link Summon Fiendsmith's Sequence"],
    [82135803, "Fiendsmith's Sequence: Fusion Summon Fiendsmith's Desirae"],
  ],
  board: { emzL: [49867899], m2: [60764609, "def"], m3: [82135803], s3: [2463794, "set"] },
  piles: { deck: 34, extra: 11, gy: 6, banished: 1 },
  search: { q: "spoils", results: [89023486, 80845034, 67457739, 26334139, 24081957, 88695895] },
};

export const name = (id) => CARDS[id] ?? `#${id}`;
export const thumb = (id) => `https://images.ygoprodeck.com/images/cards_small/${id}.jpg`;
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const empty = new URLSearchParams(location.search).has("empty");
