# Archer MRSI Simulator

An interactive website that shows how the Swedish Archer 155 mm howitzer lands several shells on one target at the same moment (MRSI: multiple rounds simultaneous impact).

## Run it

Open `index.html` in a browser. There is no build step and no install.

## What is in here

| File | Purpose |
| --- | --- |
| `index.html` | Page layout and text |
| `style.css` | Styles |
| `physics.js` | Ballistics engine and the MRSI fire-control solver |
| `app.js` | Animation, controls, timeline and data table |

## Accuracy

The trajectory model is a point-mass shell with air drag, solved numerically. Figures for the Archer come from public sources and are approximate. This is a learning tool, not firing-table data.
