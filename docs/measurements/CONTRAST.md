# Contrast, computed

Ratios are computed by `npm run contrast` from the colour tokens in `src/web/styles/tokens.css` (WCAG 2.2 relative luminance).
Text needs 4.5:1 and UI parts and the focus ring 3:1. A status is never shown by colour alone: each also has a word and a shape.

Pairs checked: 62. Failures: **0**.

| Theme | Pair | Colours | Ratio | Needed | Result |
|---|---|---|---|---|---|
| Light | body text on page | `#1b1d1f` on `#f6f3ec` | 15.26 | 4.5 | Pass |
| Light | body text on surface | `#1b1d1f` on `#fffdf8` | 16.63 | 4.5 | Pass |
| Light | body text on raised surface | `#1b1d1f` on `#efebe1` | 14.20 | 4.5 | Pass |
| Light | muted text on page | `#50565a` on `#f6f3ec` | 6.72 | 4.5 | Pass |
| Light | muted text on surface | `#50565a` on `#fffdf8` | 7.33 | 4.5 | Pass |
| Light | muted text on raised surface | `#50565a` on `#efebe1` | 6.26 | 4.5 | Pass |
| Light | text on the demo banner | `#1b1d1f` on `#e7e0cd` | 12.83 | 4.5 | Pass |
| Light | link on page | `#0b5a5f` on `#f6f3ec` | 7.17 | 4.5 | Pass |
| Light | link on surface | `#0b5a5f` on `#fffdf8` | 7.82 | 4.5 | Pass |
| Light | link on the demo banner | `#0b5a5f` on `#e7e0cd` | 6.03 | 4.5 | Pass |
| Light | primary button text on accent | `#ffffff` on `#0b5a5f` | 7.95 | 4.5 | Pass |
| Light | outline button text on page | `#0b5a5f` on `#f6f3ec` | 7.17 | 4.5 | Pass |
| Light | outline button text on hover | `#0b5a5f` on `#dcebea` | 6.48 | 4.5 | Pass |
| Light | current menu item text on accent tint | `#1b1d1f` on `#dcebea` | 13.78 | 4.5 | Pass |
| Light | error text on page | `#a1261b` on `#f6f3ec` | 6.75 | 4.5 | Pass |
| Light | error text on surface | `#a1261b` on `#fffdf8` | 7.36 | 4.5 | Pass |
| Light | text on error alert | `#1b1d1f` on `#f6dedb` | 13.20 | 4.5 | Pass |
| Light | text on warning alert | `#1b1d1f` on `#f5e8cc` | 13.93 | 4.5 | Pass |
| Light | text on success alert | `#1b1d1f` on `#dcefdf` | 14.05 | 4.5 | Pass |
| Light | status "ok" on page | `#1d6a39` on `#f6f3ec` | 5.97 | 4.5 | Pass |
| Light | status "warn" on page | `#7a4f00` on `#f6f3ec` | 6.43 | 4.5 | Pass |
| Light | status "bad" on page | `#a1261b` on `#f6f3ec` | 6.75 | 4.5 | Pass |
| Light | status "ok" in a table row | `#1d6a39` on `#fffdf8` | 6.51 | 4.5 | Pass |
| Light | update bar text | `#ffffff` on `#0b5a5f` | 7.95 | 4.5 | Pass |
| Light | field border on page (UI part) | `#8f8873` on `#f6f3ec` | 3.19 | 3 | Pass |
| Light | field border on surface (UI part) | `#8f8873` on `#fffdf8` | 3.48 | 3 | Pass |
| Light | error border on page (UI part) | `#a1261b` on `#f6f3ec` | 6.75 | 3 | Pass |
| Light | focus ring on page | `#1f5fd0` on `#f6f3ec` | 5.26 | 3 | Pass |
| Light | focus ring on surface | `#1f5fd0` on `#fffdf8` | 5.73 | 3 | Pass |
| Light | focus ring on the demo banner | `#1f5fd0` on `#e7e0cd` | 4.42 | 3 | Pass |
| Light | progress bar fill on its track | `#0b5a5f` on `#efebe1` | 6.68 | 3 | Pass |
| Dark | body text on page | `#ece9e1` on `#15171a` | 14.80 | 4.5 | Pass |
| Dark | body text on surface | `#ece9e1` on `#1d2024` | 13.48 | 4.5 | Pass |
| Dark | body text on raised surface | `#ece9e1` on `#262a2f` | 11.90 | 4.5 | Pass |
| Dark | muted text on page | `#a9aeb2` on `#15171a` | 8.03 | 4.5 | Pass |
| Dark | muted text on surface | `#a9aeb2` on `#1d2024` | 7.31 | 4.5 | Pass |
| Dark | muted text on raised surface | `#a9aeb2` on `#262a2f` | 6.45 | 4.5 | Pass |
| Dark | text on the demo banner | `#ece9e1` on `#2a2d30` | 11.41 | 4.5 | Pass |
| Dark | link on page | `#8fd8d0` on `#15171a` | 11.03 | 4.5 | Pass |
| Dark | link on surface | `#8fd8d0` on `#1d2024` | 10.05 | 4.5 | Pass |
| Dark | link on the demo banner | `#8fd8d0` on `#2a2d30` | 8.51 | 4.5 | Pass |
| Dark | primary button text on accent | `#08262a` on `#6cc9c0` | 8.14 | 4.5 | Pass |
| Dark | outline button text on page | `#6cc9c0` on `#15171a` | 9.20 | 4.5 | Pass |
| Dark | outline button text on hover | `#6cc9c0` on `#1b3a3c` | 6.26 | 4.5 | Pass |
| Dark | current menu item text on accent tint | `#ece9e1` on `#1b3a3c` | 10.08 | 4.5 | Pass |
| Dark | error text on page | `#ff9187` on `#15171a` | 8.25 | 4.5 | Pass |
| Dark | error text on surface | `#ff9187` on `#1d2024` | 7.52 | 4.5 | Pass |
| Dark | text on error alert | `#ece9e1` on `#402220` | 11.79 | 4.5 | Pass |
| Dark | text on warning alert | `#ece9e1` on `#3a2f16` | 10.83 | 4.5 | Pass |
| Dark | text on success alert | `#ece9e1` on `#1c3324` | 11.18 | 4.5 | Pass |
| Dark | status "ok" on page | `#86d6a1` on `#15171a` | 10.39 | 4.5 | Pass |
| Dark | status "warn" on page | `#f0c066` on `#15171a` | 10.64 | 4.5 | Pass |
| Dark | status "bad" on page | `#ff9187` on `#15171a` | 8.25 | 4.5 | Pass |
| Dark | status "ok" in a table row | `#86d6a1` on `#1d2024` | 9.46 | 4.5 | Pass |
| Dark | update bar text | `#08262a` on `#6cc9c0` | 8.14 | 4.5 | Pass |
| Dark | field border on page (UI part) | `#70777e` on `#15171a` | 3.96 | 3 | Pass |
| Dark | field border on surface (UI part) | `#70777e` on `#1d2024` | 3.60 | 3 | Pass |
| Dark | error border on page (UI part) | `#ff9187` on `#15171a` | 8.25 | 3 | Pass |
| Dark | focus ring on page | `#8ab4ff` on `#15171a` | 8.60 | 3 | Pass |
| Dark | focus ring on surface | `#8ab4ff` on `#1d2024` | 7.83 | 3 | Pass |
| Dark | focus ring on the demo banner | `#8ab4ff` on `#2a2d30` | 6.63 | 3 | Pass |
| Dark | progress bar fill on its track | `#6cc9c0` on `#262a2f` | 7.39 | 3 | Pass |
