# Hanafuda Koi-Koi

A Hanafuda Koi-Koi game for the Pip-Boy 3000, played against a CPU
opponent.

## Controls

Only the **Left Wheel** (knob 1) is used, anywhere in the app:

- **Rotate** — move the cursor.
- **Press** — confirm / select.

The cursor only ever appears over **your own hand** or the **field cards**
(the shared cards on the table) — it never moves onto the CPU's face-down
hand or either player's captured piles, both of which are informational
only.

While the CPU is "thinking," pressing the Left Wheel skips straight to the
result instead of waiting out the pacing delay.

## Title screen

- **PLAY** sits below true center.
- Below that, choose how many rounds ("Months") the match runs: **3, 6,**
  or **12**. Rotate to the option, press to lock it in, rotate on to
  **PLAY** and press to start.

## How a game ends

Both players start with **1000 points**. Winning a hand takes points
directly from the opponent (nobody starts from zero). A game ends the
moment either:

1. A player's point total hits **0 or below** — the other player wins
   outright, regardless of how many rounds were scheduled, or
2. The selected number of rounds has been played — whoever has **more
   points** wins.

Between rounds you'll see both totals with **(WIN)** / **(LOSE)** under
the right player, plus the yaku that were scored (by name) with the points
for each. At the true end of the game, an extra **YOU WIN!!!** /
**YOU LOSE!** banner appears above that same summary, with
**"Press Left Wheel to Play Again"** underneath — pressing it returns to
the title screen.

## Yaku (winning hands) implemented

| Yaku                          | Points | Requirement                                    |
|--------------------------------|:------:|-------------------------------------------------|
| Chaffs                        | 1+     | Any 10 Kasu; +1 per extra                        |
| Ribbons                       | 1+     | Any 5 Tanzaku (any color); +1 per extra          |
| Animals                       | 1+     | Any 5 Tane; +1 per extra                         |
| Poetry Ribbons                | 5      | All 3 poetry ribbons (Pine, Plum, Cherry)        |
| Blue Ribbons                  | 5      | All 3 blue ribbons (Peony, Chrysanthemum, Maple) |
| Boar-Deer-Butterfly           | 5      | Boar + Deer + Butterfly                          |
| Moon Viewing                  | 5      | Full Moon + Sake Cup                             |
| Cherry Blossom Viewing        | 5      | Cherry Blossom Curtain + Sake Cup                |
| Three Brights (no Rain Man)   | 5      | Any 3 Hikari excluding the Willow/Rain Man card  |
| Rainy Four Brights            | 7      | Rain Man + any 3 other Hikari                    |
| Four Brights (no Rain Man)    | 8      | Any 4 Hikari excluding the Willow/Rain Man card  |
| Five Brights                  | 10     | All 5 Hikari                                     |

**Multipliers (stack):** total ≥ 7 points doubles the score; if the
opponent had called Koi-Koi and you score before they do, your score
*also* doubles. A hand with both conditions is doubled twice.

Card types are labeled **Hikari** (Light), **Tane** (Seed), **Tanzaku**
(Ribbon), and **Kasu** (Chaff) everywhere on screen and in the code —
never the English words, per spec.

## Card art: what to build and how it loads

Cards are **not bundled** with this holotape — the game reads them from
individual files you generate yourself and place on the device. Every
card renders as a clean vector placeholder (a bordered box with the month
number and type letter) until its real file is present, so the game is
fully playable before any art exists.

**Exact pixel size: 44 × 66 px (ratio 2:3), 4bpp indexed color.** The game
does not rescale images at runtime, so every file must be exactly this
size or it will clip or leave a gap in its slot. This size was solved
backward from the 480×320 display budget (score bar, CPU info, the 2-row
field grid, your hand row, and the status line all have to fit at once)
and comes out a little larger, proportionally, than the reference
screenshot.

**File format:** each card is one JSON file containing the object your
image tool exports — `{ "width": 44, "height": 66, "bpp": 4, "buffer":
"<base64>" }` — with `buffer` as a base64 string (the app calls `atob()`
on it before handing it to `h.drawImage`). Convert your 48 source images
with the Espruino Image Converter at exactly 44×66/4bpp and export each
one to JSON in that shape.

**Filenames are unchanged from your reference sheet, just with `.json`
instead of `.png`** — e.g. `01-1-L.json`, `12-4-C.json`. Place all 48
files on the device at:

```
HOLO/HANAFUDA_KOIKOI/CARDS/<filename>.json
```

Full id → filename → month → card → type table (`id` is just
`monthIndex*4 + slotIndex`, matching the `TYPES` table at the top of
`app.js`):

| id | filename | month | card | type |
|---:|----------|-------|------|------|
| 0 | `01-1-L.json` | Pine | Crane & Sun | Hikari |
| 1 | `01-2-PR.json` | Pine | Poetry Ribbon | Tanzaku (Poetry) |
| 2 | `01-3-C.json` | Pine | Chaff | Kasu |
| 3 | `01-4-C.json` | Pine | Chaff | Kasu |
| 4 | `02-1-S.json` | Plum | Bush Warbler | Tane |
| 5 | `02-2-PR.json` | Plum | Poetry Ribbon | Tanzaku (Poetry) |
| 6 | `02-3-C.json` | Plum | Chaff | Kasu |
| 7 | `02-4-C.json` | Plum | Chaff | Kasu |
| 8 | `03-1-L.json` | Cherry Blossom | Curtain | Hikari |
| 9 | `03-2-PR.json` | Cherry Blossom | Poetry Ribbon | Tanzaku (Poetry) |
| 10 | `03-3-C.json` | Cherry Blossom | Chaff | Kasu |
| 11 | `03-4-C.json` | Cherry Blossom | Chaff | Kasu |
| 12 | `04-1-S.json` | Wisteria | Cuckoo | Tane |
| 13 | `04-2-RR.json` | Wisteria | Red Ribbon | Tanzaku (Plain) |
| 14 | `04-3-C.json` | Wisteria | Chaff | Kasu |
| 15 | `04-4-C.json` | Wisteria | Chaff | Kasu |
| 16 | `05-1-S.json` | Iris | Bridge (Yatsuhashi) | Tane |
| 17 | `05-2-RR.json` | Iris | Red Ribbon | Tanzaku (Plain) |
| 18 | `05-3-C.json` | Iris | Chaff | Kasu |
| 19 | `05-4-C.json` | Iris | Chaff | Kasu |
| 20 | `06-1-S.json` | Peony | Butterflies | Tane |
| 21 | `06-2-BR.json` | Peony | Blue Ribbon | Tanzaku (Blue) |
| 22 | `06-3-C.json` | Peony | Chaff | Kasu |
| 23 | `06-4-C.json` | Peony | Chaff | Kasu |
| 24 | `07-1-S.json` | Bush Clover | Boar | Tane |
| 25 | `07-2-RR.json` | Bush Clover | Red Ribbon | Tanzaku (Plain) |
| 26 | `07-3-C.json` | Bush Clover | Chaff | Kasu |
| 27 | `07-4-C.json` | Bush Clover | Chaff | Kasu |
| 28 | `08-1-L.json` | Pampas Grass | Full Moon | Hikari |
| 29 | `08-2-S.json` | Pampas Grass | Geese | Tane |
| 30 | `08-3-C.json` | Pampas Grass | Chaff | Kasu |
| 31 | `08-4-C.json` | Pampas Grass | Chaff | Kasu |
| 32 | `09-1-S.json` | Chrysanthemum | Sake Cup | Tane |
| 33 | `09-2-BR.json` | Chrysanthemum | Blue Ribbon | Tanzaku (Blue) |
| 34 | `09-3-C.json` | Chrysanthemum | Chaff | Kasu |
| 35 | `09-4-C.json` | Chrysanthemum | Chaff | Kasu |
| 36 | `10-1-S.json` | Maple | Deer | Tane |
| 37 | `10-2-BR.json` | Maple | Blue Ribbon | Tanzaku (Blue) |
| 38 | `10-3-C.json` | Maple | Chaff | Kasu |
| 39 | `10-4-C.json` | Maple | Chaff | Kasu |
| 40 | `11-1-L.json` | Willow | Rain Man | Hikari |
| 41 | `11-2-RR.json` | Willow | Red Ribbon | Tanzaku (Plain) |
| 42 | `11-3-S.json` | Willow | Swallow | Tane |
| 43 | `11-4-C.json` | Willow | Chaff | Kasu |
| 44 | `12-1-L.json` | Paulownia | Phoenix | Hikari |
| 45 | `12-2-C.json` | Paulownia | Chaff ("任天堂") | Kasu |
| 46 | `12-3-C.json` | Paulownia | Chaff | Kasu |
| 47 | `12-4-C.json` | Paulownia | Chaff (seal) | Kasu |

Once your 48 files are in place, add matching entries to
`metadata.json`'s `storageOptional` array so the installer offers them,
for example:

```json
{ "name": "HOLO/HANAFUDA/01-1-L.json", "url": "assets/01-1-L.json" }
```
repeated for all 48 files (put the source files under
`assets/cards/` in this holotape directory to match).

## Gameplay notes

- Standard Koi-Koi deal: 8 cards to you, 8 to the CPU (hidden), 8 to the
  field, 24 in the stock. If the field deals 4-of-a-month, it's reshuffled
  and redealt automatically. Exactly 16 of the 24 stock cards are drawn
  over a hand — 8 are never touched, which is normal.
- Play a hand card; if it matches exactly one field card, or all three
  remaining cards of a month, it captures automatically. If it matches
  two, you choose which one. Draw-from-stock afterward works the same
  way.
- Forming (or improving) a yaku pauses the game with a Koi-Koi / Agari
  choice: stop now and bank the points, or keep playing for more (at the
  risk the CPU scores first and doubles their points against you).
- The CPU plays a simple heuristic: it prefers the highest-value capture
  available each turn, dumps its lowest-value card when nothing matches,
  and leans toward banking (Agari) once its yaku is worth 6+ points, its
  hand is nearly empty, or you already have an active Koi-Koi against it.
- First-turn order alternates each round; you go first in round 1.

## Files

```
hanafuda-koikoi/
├── app.js            # source (unminified, commented)
├── app.min.js         # minified build actually installed to the device
├── metadata.json
├── README.md
├── ChangeLog
└── assets/
    ├── icon.png       # placeholder registry icon — swap for your own
    └── cards/         # put your 48 converted card .json files here
```
