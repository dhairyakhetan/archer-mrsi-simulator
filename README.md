# Archer MRSI Simulator

A 3-D physics simulation of how the Archer 155 mm howitzer lands up to six shells on one target at the same moment (MRSI: multiple rounds simultaneous impact). It is built on BAE Systems' published data. Every number on the page is calculated live, and every assumption is listed on the page.

## Run it

Open `index.html` in a browser. There is no build step and no install. The 3-D view loads three.js from a CDN and the page loads IBM Plex from Google Fonts, so it needs an internet connection for both; offline, the charts and tables still work and the text falls back to system fonts.

## Deploy on Vercel

The site is static files with no build step. Import this repository in Vercel and deploy with the default settings. `vercel.json` tells Vercel there is no framework, build or install command, and sets basic headers.

## What is in here

| File | Purpose |
| --- | --- |
| `index.html` | Page layout, official data tables, method and sources |
| `style.css` | Styles |
| `js/physics.js` | Interior ballistics, 3-D trajectory, fire-control solver, blast and fragment maths |
| `js/scenery.js` | The landscape: boreal forest, bog, lakes, gravel roads, fells on the horizon, sky |
| `js/models.js` | 3-D models built in code: the Archer, the shell, the target battery |
| `js/audio.js` | Synthesised sound: gun, blasts, incoming shells, the autoloader's metal, wind |
| `favicon.*`, `icon-*.png`, `og.jpg` | Icons and the link-preview image |
| `js/app.js` | Scene, cameras, effects, sound timing, charts and data panels |

`js/physics.js` has no browser dependencies and also runs in Node:

```bash
node -e "const B=require('./js/physics.js');console.log(B.plan({R:15000,rounds:6,cycle:7.5,mode:'mrsi',lat:66,bearing:45,wind:4,windFrom:270}).shells.map(s=>[s.zone,s.thDeg.toFixed(1),s.T.toFixed(1)]))"
```

## How it works

1. **Charges.** A lumped-parameter interior-ballistics model gives the muzzle speed for each of the 11 charges (1 to 6 modules in half steps). It is fitted to 945 m/s and 360 MPa at the top charge.
2. **Flight.** A 3-D point-mass trajectory with the ICAO standard atmosphere, the G7 drag curve, inverse-square gravity over a round Earth, Coriolis force and wind. The drag is scaled so the top charge reaches BAE's 30 km.
3. **Fire control.** For each charge the solver finds the low and high barrel angles that hit the target. It then keeps the largest set whose flight times are at least one loader cycle apart, re-aims each round at its own point across the battery, and fires the longest-flying round first so all arrive together.
4. **Target.** Blast pressure from the Kinney-Graham equation, fragment speed from the Gurney equation, and a simple expected-fragment-hits model for damage.
5. **Sound.** Each sound reaches the camera after distance ÷ 340 m/s and is quieter and duller with distance.

## Official data used

From BAE Systems' ARCHER brochures and product page, and BAE's 155 mm ammunition brochure:

- Elevation −1° to +70°, 21-round magazine, 108 full and 18 half charge modules
- Rate of fire: up to 8 to 9 rounds a minute, 3 rounds in 20 s, 21 rounds in 3 min
- MRSI: up to 6 rounds, "4 to 6 depending on range"
- HE range 30 km
- L15 HE shell: 43.5 kg, 874 mm, 11.3 kg RDX/TNT filling

Assumed values (module mass, chamber volume, top-charge speed and pressure, scatter) are listed on the page under "How it is calculated".

## Viewing controls

- **Guided** (the default) picks the shots for a first viewing and captions each step. Dragging takes over the camera.
- Drag to orbit, scroll or pinch to zoom, double-click to reset the view.
- Keys, with the 3-D view focused: `1`–`6` follow a round, `Space` play or pause, arrows orbit, `+`/`-` zoom, `R` reset, `G` guided, `F` full screen.
- Select a row in the fire-mission table to follow that round.

## URL options for testing

- `?t=60` starts at 60 s into the mission, `&pause=1` holds it there
- `&view=gun|shell|arc|target` picks the camera, `&round=3` the round the shell camera follows
- `&km=20`, `&rounds=4`, `&mode=normal`, `&aim=point`, `&scatter=0` set the mission
- `window.archerSim.advance(seconds)` in the console steps the simulation at a fixed rate

## Accuracy

This is a teaching model, not firing-table data. It leaves out spin drift, terrain, layered weather and barrel wear, and it cannot be used to aim anything.
