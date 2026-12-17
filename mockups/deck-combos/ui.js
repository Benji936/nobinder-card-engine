// Shared drawing for the deck-combos mockups: the builder's bar, the new tab row, card images and the mini field.
import { DECK, count, name, thumb, esc } from "./data.js";

const P = {
  undo: "M12.5 8c-2.65 0-5.05 1-6.9 2.6L2 7v9h9l-3.62-3.62A7.96 7.96 0 0 1 12.5 10.5c3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8Z",
  plus: "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2Z",
  play: "M8 5.14v13.72L19 12 8 5.14Z",
  dots: "M12 16a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm0-6a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm0-6a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z",
  pencil: "M20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.84 1.83 3.75 3.75 1.84-1.83ZM3 17.25V21h3.75L17.81 9.93l-3.75-3.75L3 17.25Z",
  export: "M5 20h14v-2H5v2Zm14-9h-4V3H9v8H5l7 7 7-7Z",
  check: "M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17Z",
  alert: "M13 14h-2V9h2v5Zm0 4h-2v-2h2v2ZM1 21h22L12 2 1 21Z",
  back: "M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2Z",
  chevL: "M15.41 16.58 10.83 12l4.58-4.59L14 6l-6 6 6 6 1.41-1.42Z",
  chevR: "M8.59 16.58 13.17 12 8.59 7.41 10 6l6 6-6 6-1.41-1.42Z",
  chevD: "M7.41 8.58 12 13.17l4.59-4.59L18 10l-6 6-6-6 1.41-1.42Z",
  search: "M9.5 3a6.5 6.5 0 0 1 5.25 10.33l5.46 5.46-1.42 1.42-5.46-5.46A6.5 6.5 0 1 1 9.5 3Zm0 2a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Z",
  lock: "M12 17a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm6-9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2h1V6a5 5 0 0 1 10 0v2h1Zm-6-5a3 3 0 0 0-3 3v2h6V6a3 3 0 0 0-3-3Z",
  restart: "M12 5V1L7 6l5 5V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8Z",
  shuffle: "M14.83 13.41 13.42 14.82l3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13ZM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5Zm-3.92 5.17L5.41 4 4 5.41l5.17 5.17 1.41-1.41Z",
  close: "M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41Z",
  tune: "M3 17v2h6v-2H3ZM3 5v2h10V5H3Zm10 16v-2h8v-2h-8v-2h-2v6h2ZM7 9v2H3v2h4v2h2V9H7Zm14 4v-2H11v2h10Zm-6-4h2V7h4V5h-4V3h-2v6Z",
};
export const icon = (k, cls = "") => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[k]}"/></svg>`;

export const img = (id, w = 59, cls = "") =>
  `<img class="cimg ${cls}" src="${thumb(id)}" alt="${esc(name(id))}" title="${esc(name(id))}" width="${w}" height="${Math.round(w * 86 / 59)}" loading="lazy">`;

/** The builder's one bar, as DeckBuilderPage draws it, with the deck-only controls left out on the Combos tab. */
export function bar(tab) {
  const deckOnly = tab === "deck" ? `
      <button class="dm" type="button"><span class="dm__k">Grouping</span> Types ${icon("chevD")}</button>
      <button class="dm" type="button"><span class="dm__k">Sort</span> Manual ${icon("chevD")}</button>` : "";
  return `
  <header class="db-head">
    <div class="db-head__left">
      <button class="db-name" type="button">${esc(DECK.name)}</button>
      <span class="dl" title="No problems with this deck">${icon("check")}<span class="dl__t">Legal</span></span>
      <span class="db-status">Saved</span>
    </div>
    <div class="db-head__mid">
      <button class="dm" type="button"><span class="dm__k">Format</span> TCG · Current ${icon("chevD")}</button>${deckOnly}
    </div>
    <div class="db-head__actions">
      <button class="db-btn" type="button" aria-label="Export">${icon("export")}</button>
      <button class="db-btn" type="button" aria-label="Undo">${icon("undo")}</button>
      <button class="db-btn" type="button" aria-label="Redo">${icon("undo", "flip")}</button>
      <a class="db-primary" href="#">Done</a>
    </div>
  </header>`;
}

/** New: the tab row under the bar. Text tabs, a 2px vermilion underline on the open one (the card info pane's tabs). */
export function tabs(active, combos) {
  const t = (key, label, n, href) => `<a class="db-tab" href="${href}" ${active === key ? 'aria-current="page"' : ""}>${label}<span class="db-tab__n">${n}</span></a>`;
  return `<nav class="db-tabs" aria-label="Deck builder">
    ${t("deck", "Deck", `${count(DECK.main)} · ${count(DECK.extra)}`, "#")}
    ${t("combos", "Combos", combos, "#")}
  </nav>`;
}

const ROWS = [["emzL", "", "emzR"], ["m1", "m2", "m3", "m4", "m5"], ["s1", "s2", "s3", "s4", "s5"]];
/** The end board on a mini field: two Extra Monster Zones over five monster and five spell/trap zones. */
export function miniField(board, { label = true } = {}) {
  const zone = (k) => {
    const v = board[k];
    if (!v) return `<span class="mf__z"></span>`;
    const [id, pos] = v;
    return `<span class="mf__z is-on ${pos === "def" ? "is-def" : ""} ${pos === "set" ? "is-set" : ""}">${img(id, 40)}${pos === "set" ? `<span class="setchip">Set</span>` : ""}</span>`;
  };
  const emz = `<div class="mf__row mf__row--emz"><span class="mf__gap"></span>${zone("emzL")}<span class="mf__gap"></span>${zone("emzR")}<span class="mf__gap"></span></div>`;
  return `<div class="mf" ${label ? 'role="img"' : ""} aria-label="End board: ${esc(Object.values(board).map(([id, p]) => name(id) + (p === "set" ? " (set)" : "")).join(", "))}">
    ${emz}
    <div class="mf__row">${ROWS[1].map(zone).join("")}</div>
    <div class="mf__row">${ROWS[2].map(zone).join("")}</div>
  </div>`;
}

/** The end board as a flat line of cards: monsters first, then a hairline, then spells and traps. */
export function boardLine(board, w = 44) {
  const mon = ["emzL", "emzR", "m1", "m2", "m3", "m4", "m5"].filter((k) => board[k]);
  const st = ["s1", "s2", "s3", "s4", "s5", "fs"].filter((k) => board[k]);
  const card = (k) => { const [id, pos] = board[k]; return pos === "set"
    ? `<span class="bl__c is-set">${img(id, w)}<span class="setchip">Set</span></span>`
    : pos === "def" ? `<span class="bl__c is-def" style="width:${Math.round(w * 86 / 59)}px">${img(id, w)}</span>`
    : `<span class="bl__c">${img(id, w)}</span>`; };
  return `<span class="bl">${mon.map(card).join("")}${st.length ? `<span class="bl__sep" aria-hidden="true"></span>${st.map(card).join("")}` : ""}</span>`;
}

export const starterFan = (ids, w = 56) =>
  `<span class="fan" style="--w:${w}px">${ids.map((id, i) => `<span class="fan__c" style="--i:${i};--n:${ids.length}">${img(id, w)}</span>`).join("")}</span>`;
