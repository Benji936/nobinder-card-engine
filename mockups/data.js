// Fake data for the static mockups. Passcodes checked against public/data/cards.json; no engine runs here.
export const CARDS = {
  9674034: { name: "Snake-Eye Ash", kind: "Monster" },
  90241276: { name: "Snake-Eyes Poplar", kind: "Monster" },
  45663742: { name: "Snake-Eye Oak", kind: "Monster" },
  72270339: { name: "Diabellstar the Black Witch", kind: "Monster" },
  89023486: { name: "Original Sinful Spoils - Snake-Eye", kind: "Spell" },
  80845034: { name: "WANTED: Seeker of Sinful Spoils", kind: "Spell" },
  48452496: { name: "Snake-Eyes Flamberge Dragon", kind: "Monster" },
  58071334: { name: "Snake-Eyes Doomed Dragon", kind: "Fusion" },
  60764609: { name: "Fiendsmith Engraver", kind: "Monster" },
  98567237: { name: "Fiendsmith's Tract", kind: "Spell" },
  2463794: { name: "Fiendsmith's Requiem", kind: "Link" },
  49867899: { name: "Fiendsmith's Sequence", kind: "Link" },
  46640168: { name: "Fiendsmith's Lacrima", kind: "Fusion" },
  82135803: { name: "Fiendsmith's Desirae", kind: "Fusion" },
  2772337: { name: "Promethean Princess, Bestower of Flames", kind: "Link" },
  65741786: { name: "I:P Masquerena", kind: "Link" },
  29301450: { name: "S:P Little Knight", kind: "Link" },
  86066372: { name: "Accesscode Talker", kind: "Link" },
  24224830: { name: "Called by the Grave", kind: "Spell" },
  14558127: { name: "Ash Blossom & Joyous Spring", kind: "Monster" },
  97268402: { name: "Effect Veiler", kind: "Monster" },
  10045474: { name: "Infinite Impermanence", kind: "Trap" },
  23434538: { name: "Maxx \"C\"", kind: "Monster" },
  59438930: { name: "Ghost Ogre & Snow Rabbit", kind: "Monster" },
  94145021: { name: "Droll & Lock Bird", kind: "Monster" },
  27204311: { name: "Nibiru, the Primal Being", kind: "Monster" },
  73642296: { name: "Ghost Belle & Haunted Mansion", kind: "Monster" },
  47084486: { name: "Vanity's Fiend", kind: "Monster" },
  82732705: { name: "Skill Drain", kind: "Trap" },
  24207889: { name: "There Can Be Only One", kind: "Trap" },
  83326048: { name: "Dimensional Barrier", kind: "Trap" },
  91800273: { name: "Dimension Shifter", kind: "Monster" },
  76375976: { name: "Mystic Mine", kind: "Spell" },
  58921041: { name: "Anti-Spell Fragrance", kind: "Trap" },
  90846359: { name: "Rivalry of Warlords", kind: "Trap" },
  // stands in for one of the 94 newest monsters missing from the pinned BabelCDB
  99999001: { name: "Snake-Eye Birch (new set)", kind: "Monster", missing: true },
};
export const name = (id) => CARDS[id]?.name ?? `#${id}`;
export const thumb = (id) => `https://images.ygoprodeck.com/images/cards_small/${id}.jpg`;
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const img = (id, cls = "cardimg") => CARDS[id]?.missing
  ? `<span class="${cls} facedown" role="img" aria-label="${esc(name(id))}"></span>`
  : `<img class="${cls}" src="${thumb(id)}" alt="${esc(name(id))}" loading="lazy" width="59" height="86">`;

/** The explorer's combobox (src/demo/explorer.ts), over the fake card list. */
export function combobox(input, list, onPick, filter = () => true) {
  let hits = [], active = -1;
  const rows = Object.entries(CARDS).map(([id, c]) => ({ id: +id, ...c })).filter(filter);
  const draw = () => {
    const open = document.activeElement === input && input.value.trim().length >= 2;
    list.hidden = !open;
    input.setAttribute("aria-expanded", String(open));
    if (!open) return;
    list.innerHTML = hits.length
      ? hits.map((r, i) => `<li id="${list.id}-${i}" role="option" aria-selected="${i === active}" class="${i === active ? "is-active" : ""} ${r.missing ? "unsupported" : ""}" data-id="${r.id}" ${r.missing ? 'aria-disabled="true"' : ""}>
          ${img(r.id, "")}<span>${esc(r.name)}</span><span class="meta">${r.missing ? "Not in the engine yet" : r.kind}</span></li>`).join("")
      : `<li class="none" role="presentation">No card matches "${esc(input.value.trim())}"</li>`;
    list.querySelectorAll("img").forEach((i) => { i.width = 29; i.height = 42; });
    if (active >= 0) input.setAttribute("aria-activedescendant", `${list.id}-${active}`); else input.removeAttribute("aria-activedescendant");
  };
  const pick = (id) => { if (CARDS[id]?.missing) return; input.value = ""; hits = []; draw(); onPick(id); };
  input.addEventListener("input", () => {
    const s = input.value.trim().toLowerCase();
    hits = rows.filter((r) => r.name.toLowerCase().includes(s)).slice(0, 8); active = -1; draw();
  });
  input.addEventListener("focus", draw);
  input.addEventListener("blur", () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); });
  list.addEventListener("mousedown", (e) => e.preventDefault());
  list.addEventListener("click", (e) => { const li = e.target.closest("li[data-id]"); if (li) pick(+li.dataset.id); });
  input.addEventListener("keydown", (e) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && hits.length) { e.preventDefault(); active = (active + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length; draw(); }
    else if (e.key === "Enter") { e.preventDefault(); const r = hits[active >= 0 ? active : 0]; if (r) pick(r.id); }
    else if (e.key === "Escape") { input.value = ""; hits = []; draw(); }
  });
}
