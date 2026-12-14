# Query benchmark (2026-12-13, Node v22.12.0, win32)

| Asset | Size |
|---|---|
| ocgcore.sync.wasm | 0.92 MB |
| cards.json | 0.88 MB |
| scripts.json | 32.72 MB (uncompressed) |

Load: JSON parse 182 ms, wasm instantiate 10 ms, total 194 ms.

| Card | Source | Time (ms) | Effects/steps | Matches per step | Complete | Wasm heap (MB) |
|---|---|---|---|---|---|---|
| Reinforcement of the Army | DECK | 2122 | 1 | 614 | yes | 58 |
| One for One | DECK | 2515 | 2 | 0 / 652 | yes | 58 |
| Foolish Burial | DECK | 1970 | 1 | 7121 | yes | 58 |
| Monster Reborn | GRAVE | 10804 | 1 | 6523 | yes | 58 |
| Pot of Avarice | GRAVE | 10866 | 1 | 9295 | no: GRAVE/HAND: 50 batch(es) offered no action; a selection of min 5 may have lost c | 58 |
| Burial from a Different Dimension | REMOVED | 4247 | 1 | 9296 | yes | 58 |
| Emergency Teleport | DECK | 1961 | 1 | 80 | yes | 58 |
| Sage with Eyes of Blue | DECK | 2491 | 1 | 39 | no: some activatable effects were not reachable in the generated scenarios | 58 |
| Reasoning | DECK | 9813 | 12 | 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 | yes | 58 |
| Super Polymerization | EXTRA | 718 | 0 | — | no: some activatable effects were not reachable in the generated scenarios | 58 |
| Dark Magician | DECK | 1248 | 0 | — | yes | 58 |

Second Reinforcement of the Army query in the same process: 1970 ms.

| Materials | Pool | Discover (ms) | Total with material replay of 10 (ms) | Results |
|---|---|---|---|---|
| Junk Synchron + Gene-Warped Warwolf | 2301 | 454 | 915 | {"SYNCHRO":52,"LINK":38} |
| Gagaga Magician + Goblindbergh | 2301 | 342 | 814 | {"XYZ":107,"LINK":61} |
| Gagaga Magician + Goblindbergh + Mystic Tomato | 2301 | 414 | 911 | {"XYZ":138,"LINK":99,"FUSION":2} |
| Effect Veiler | 2301 | 330 | 733 | {"LINK":5} |
