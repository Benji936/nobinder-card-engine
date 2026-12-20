// AGPL-3.0 sec. 13: every page offers the source of the exact deployed build (docs/LEGAL-ENGINE-INTEGRATION.md §2b).
declare const __COMMIT__: string;
export const SOURCE_URL = `https://github.com/Benji936/nobinder-card-engine/tree/${__COMMIT__}`;

const a = document.createElement("a");
a.href = SOURCE_URL;
a.target = "_blank";
a.rel = "noopener";
a.textContent = "Source · AGPL";
a.title = "Source code of this engine build (AGPL-3.0) and its third-party notices. Not affiliated with Konami.";
a.style.cssText = "flex:none;font-size:12px;color:inherit;opacity:.6;white-space:nowrap;margin:0 8px";
const brand = document.querySelector("header .brand, header strong");
brand ? brand.after(a) : document.body.append(a);
