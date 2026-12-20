# Aurora Ring Flight

[![make.fun bounty](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/wanyingagent/aurora-ring-flight/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/wanyingagent/aurora-ring-flight/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)

Thread eight glowing aurora rings over a dawn valley — patchwork fields, a
winding river, a coastal road, a waking town and the sea on your right —
then line up and grease the landing on the aurora strip before the fuel
runs dry.

![Flying toward ring 2](screenshots/02-flight.jpg)

## How to play

Open `game/index.html` in any modern browser. No build step, no network,
no assets to download: the whole game is static files, and every sound is
synthesized live with WebAudio.

- Fly through each ring in order. The active ring glows cyan, throws a
  beacon of light to the ground, and is labelled with its distance.
- Dead-centre hits pay up to 200 points; a ring you miss turns red but
  the flight goes on.
- After the last ring, land on the strip: aligned with the centreline,
  gentle descent, speed under control. Touchdown pays 250 points, and
  leftover fuel and time convert into bonus points.
- Fuel is the real clock. Boosting burns it fast, and an empty tank means
  gliding — the nose drops and the valley gets very close, very quickly.
- Crash into the terrain, overshoot the strip, or run out of daylight
  and the flight is over. Grades run from C to S.

## Controls

| Input | Action |
| --- | --- |
| `W` / `S` or `↑` / `↓` | climb / descend |
| `A` / `D` or `←` / `→` | bank left / right |
| `Shift` / `Ctrl` | throttle up / down |
| `Space` | boost (burns extra fuel) |
| Mouse | steer; wheel adjusts throttle |
| `Enter` / click | start, or fly again |
| `P` or `Esc` | pause |
| `R` | restart |
| `M` | mute |

## The cockpit

The HUD is drawn as part of the scene: a compass tape across the top, an
objective card with a steering chevron, round airspeed and altimeter
gauges with needles and digital readouts, an attitude ball, throttle and
fuel bars, ring progress pips, wind and vertical-speed readouts, and a
flight-path marker in the centre of the screen.

## Screenshots

| | |
| --- | --- |
| ![Title screen](screenshots/01-title.jpg) | ![Threading ring 3](screenshots/03-ring-pass.jpg) |
| ![Flight complete](screenshots/04-landing-victory.jpg) | |

Screenshots are rendered by the game's own scene code, not captured from
a browser: `game/src/scene.js` builds a display list of drawing
primitives that the browser paints on Canvas2D, and
`tools/make-screenshots.mjs` + `tools/rasterize.py` paint the identical
list offline at 1280×800.

## Project layout

- `game/index.html` — page shell and on-page controls summary
- `game/src/logic.js` — pure simulation: course, rings, fuel, landing
  judgement, scoring (no DOM, runs headless)
- `game/src/scene.js` — scene renderer producing the shared display list
- `game/src/audio.js` — WebAudio engine hum, wind, chimes and thuds
- `game/src/main.js` — Canvas2D backend, keyboard/mouse input, particles
- `main.ts` — dossier generator: inventories the entry, parses screenshot
  metadata, verifies badges/license/owner file, flies one autopilot
  course through the real simulation, writes `out/dossier.json`
  (`node main.ts`, Node 22.6+)
- `tools/selftest.mjs` — headless tests: full autopilot flight, crash,
  missed ring, fuel exhaustion, pause, overshoot, scene rendering in
  every mode, and local-only file references (`node tools/selftest.mjs`)
- `tools/make-screenshots.mjs` — regenerates `screenshots/`

## License

MIT — see [LICENSE](LICENSE).
