// Headless self-test for Aurora Ring Flight.
//   node tools/selftest.mjs
// Flies the real simulation with a simple autopilot, checks the lose
// paths, determinism, scene generation for every mode, and that the
// page only references local files.
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const Logic = require('../game/src/logic.js');
const Scene = require('../game/src/scene.js');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const clamp = Logic.clamp;

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
}

// A proportional autopilot: steer at the objective, manage throttle,
// then fly a glide slope onto the strip.
function autopilot(g) {
  const obj = Logic.currentObjective(g);
  let targetAlt = obj.alt, targetX = obj.x, targetThrottle = 0.64;
  if (obj.kind === 'runway') {
    const dz = Logic.COURSE.runwayZ - g.z;
    targetAlt = dz > 0 ? clamp(dz * 0.17, 3, 150) : 0;
    targetX = 0;
    targetThrottle = dz > 500 ? 0.5 : 0.3;
  }
  const roll = clamp((targetX - g.x) / 105, -1, 1);
  const wantClimb = clamp((targetAlt - g.alt) * 0.24, -17, 17);
  const pitch = clamp(wantClimb / (10 + g.speed * 0.34), -1, 1);
  const throttleDelta = clamp((targetThrottle - g.throttle) * 4, -1, 1);
  return { pitch, roll, throttleDelta, boost: false };
}

function flyFullRun(seed) {
  const g = Logic.startRun(Logic.createGame(seed));
  let steps = 0;
  while (g.mode === 'flying' && steps < 60 * 260) {
    Logic.step(g, 1 / 60, autopilot(g));
    steps++;
  }
  return g;
}

// 1. Full course: autopilot should thread most rings and land.
const run = flyFullRun(20261219);
check('autopilot completes the course', run.mode === 'won',
  `mode=${run.mode} reason="${run.endReason}"`);
check('autopilot threads at least 6 of 8 rings', run.ringsPassed >= 6,
  `passed=${run.ringsPassed} missed=${run.ringsMissed}`);
check('lands with fuel to spare', run.fuel > 0, `fuel=${run.fuel.toFixed(1)}%`);
check('score includes landing + bonuses', run.score > 1000,
  `score=${run.score} grade=${run.grade} time=${run.time.toFixed(1)}s`);
check('touchdown speed is sane', run.touchdownSpeed > 20 && run.touchdownSpeed <= 82,
  `${Math.round(run.touchdownSpeed * 3.6)} km/h`);

// 2. Determinism: identical inputs, identical outcome.
const again = flyFullRun(20261219);
check('simulation is deterministic',
  again.score === run.score && Math.abs(again.z - run.z) < 1e-9,
  `score ${run.score} vs ${again.score}`);

// 3. Diving into the ground loses.
{
  const g = Logic.startRun(Logic.createGame());
  for (let i = 0; i < 60 * 30 && g.mode === 'flying'; i++) {
    Logic.step(g, 1 / 60, { pitch: -1, roll: 0, throttleDelta: 0 });
  }
  check('terrain impact loses', g.mode === 'lost', g.endReason);
}

// 4. Flying wide of a ring records a miss, game continues.
{
  const g = Logic.startRun(Logic.createGame());
  g.x = 520; g.alt = 420;
  for (let i = 0; i < 60 * 30 && g.nextRing === 0 && g.mode === 'flying'; i++) {
    Logic.step(g, 1 / 60, { pitch: 0, roll: 0, throttleDelta: 0 });
  }
  check('wide pass records a missed ring',
    g.ringsMissed === 1 && g.mode === 'flying', `missed=${g.ringsMissed}`);
}

// 5. Fuel exhaustion: engine dies, plane glides down.
{
  const g = Logic.startRun(Logic.createGame());
  g.fuel = 0.05; g.throttle = 1;
  let sawEvent = false;
  for (let i = 0; i < 60 * 4; i++) {
    Logic.step(g, 1 / 60, { pitch: 0, roll: 0, throttleDelta: 1 });
    if (g.events.some(e => e.type === 'fuelEmpty')) sawEvent = true;
    g.events.length = 0;
  }
  check('fuel exhaustion fires once and glides',
    g.fuel === 0 && sawEvent && g.verticalSpeed < 0,
    `fuel=${g.fuel} v/s=${(g.verticalSpeed || 0).toFixed(1)}`);
}

// 6. Pause toggles and freezes the simulation.
{
  const g = Logic.startRun(Logic.createGame());
  Logic.step(g, 1 / 60, {});
  const zBefore = g.z;
  Logic.togglePause(g);
  Logic.step(g, 1 / 60, { pitch: 1 });
  check('pause freezes flight', g.mode === 'paused' && g.z === zBefore);
  Logic.togglePause(g);
  check('resume returns to flying', g.mode === 'flying');
}

// 7. Overshooting the strip loses.
{
  const g = Logic.startRun(Logic.createGame());
  g.z = Logic.COURSE.runwayZ + Logic.COURSE.runwayLength + 200;
  g.alt = 300; g.nextRing = 8;
  for (let i = 0; i < 60 * 10 && g.mode === 'flying'; i++) {
    Logic.step(g, 1 / 60, { pitch: 0.4, roll: 0, throttleDelta: 0 });
  }
  check('overshooting the strip loses', g.mode === 'lost', g.endReason);
}

// 8. Scene builds for every mode with finite coordinates.
for (const mode of ['title', 'flying', 'paused', 'won', 'lost']) {
  const g = Logic.startRun(Logic.createGame());
  g.mode = mode; g.animTime = 9.2; g.time = 30;
  g.endReason = 'test'; g.grade = 'A'; g.landed = mode === 'won';
  const list = Scene.buildScene(g, 1280, 800);
  const allFinite = (v) => typeof v === 'number' ? Number.isFinite(v)
    : Array.isArray(v) ? v.every(allFinite)
    : v && typeof v === 'object' ? Object.values(v).every(allFinite)
    : true;
  check(`scene renders in ${mode} mode`, list.length > 500 && allFinite(list),
    `${list.length} primitives`);
}

// 9. Page references only local files that exist; no network calls.
{
  const html = readFileSync(join(root, 'game', 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1]);
  const missing = refs.filter(r => !existsSync(join(root, 'game', r)));
  check('index.html references exist', missing.length === 0, refs.join(', '));
  const external = refs.filter(r => /^https?:\/\//.test(r));
  check('index.html has no external references', external.length === 0);
  const sources = ['game/index.html', 'game/src/logic.js', 'game/src/scene.js',
    'game/src/audio.js', 'game/src/main.js'];
  const network = sources.filter(f =>
    /fetch\(|XMLHttpRequest|https?:\/\//.test(readFileSync(join(root, f), 'utf8')));
  check('game code makes no network requests', network.length === 0,
    network.join(', ') || 'clean');
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
