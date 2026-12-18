// Card image URLs. Production reads NoBinder's Cloudflare R2 mirror, the same bucket and layout as NoBinder's
// lib/cards/cardImage.js: cards/{id}.jpg (full card) and cards_thumb/{id}.webp (280px thumbnail).
// Set VITE_R2_CARDS_BASE at build time, e.g. https://pub-xxxx.r2.dev or https://cards.nobinder.com.
// Committed in .env (dev and build). Unset falls back to YGOPRODeck, whose API guide asks not to hotlink: never ship without it.
const BASE: string = ((import.meta as any).env?.VITE_R2_CARDS_BASE ?? "").replace(/\/$/, "");

export const cardThumb = (id: number) =>
  BASE ? `${BASE}/cards_thumb/${id}.webp` : `https://images.ygoprodeck.com/images/cards_small/${id}.jpg`;
export const cardImage = (id: number) =>
  BASE ? `${BASE}/cards/${id}.jpg` : `https://images.ygoprodeck.com/images/cards/${id}.jpg`;

/** A thumbnail newer than the mirror's last thumbnail run is missing: step up to the full card once. */
export function installThumbFallback() {
  window.addEventListener("error", (e) => {
    const el = e.target as HTMLImageElement;
    const m = el?.tagName === "IMG" ? /\/cards_thumb\/(\d+)\.webp$/.exec(el.src) : null;
    if (m) el.src = cardImage(+m[1]);
  }, true);
}
