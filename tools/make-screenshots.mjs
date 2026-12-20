// Generates screenshots/ by running the game's own logic + scene code
// headlessly and rasterising the resulting display lists with
// tools/rasterize.py. Run from the repository root:
//   node tools/make-screenshots.mjs
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const Logic = require('../game/src/logic.js');
const Scene = require('../game/src/scene.js');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const W = 1280, H = 800;

function settle(g, seconds, input) {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i++) Logic.step(g, 1 / 60, input);
  g.events.length = 0;
  return g;
}

// 1. Title screen over the dawn valley.
function titleShot() {
  const g = Logic.createGame();
  g.animTime = 6.4;
  g.alt = 205; g.speed = 58; g.roll = 0.12;
  return g;
}

// 2. Mid-flight: banking toward ring 2 with town, river and coast below.
function flightShot() {
  const g = Logic.startRun(Logic.createGame());
  const ring = g.rings[1];
  g.z = ring.z - 430; g.x = ring.x - 95; g.alt = ring.alt + 34;
  g.speed = 66; g.throttle = 0.72; g.heading = 57;
  g.rings[0].state = 'passed'; g.nextRing = 1; g.ringsPassed = 1;
  g.score = 174; g.time = 41; g.fuel = 74; g.animTime = 41;
  return settle(g, 0.55, { pitch: -0.08, roll: 0.42 });
}

// 3. The instant of threading ring 3 dead centre.
function ringShot() {
  const g = Logic.startRun(Logic.createGame());
  const ring = g.rings[2];
  g.z = ring.z - 78; g.x = ring.x + 5; g.alt = ring.alt - 3;
  g.speed = 71; g.throttle = 0.8; g.heading = 49;
  g.rings[0].state = 'passed'; g.rings[1].state = 'passed';
  g.nextRing = 2; g.ringsPassed = 2;
  g.score = 352; g.time = 63; g.fuel = 61; g.animTime = 63;
  g.message = 'DEAD CENTRE!'; g.messageUntil = g.time + 2;
  g.popups = [{ text: '+192', x: ring.x, alt: ring.alt + 20, z: ring.z, born: g.time - 0.25, kind: 'score' }];
  const rand = Logic.mulberry32(777);
  g.particles = Array.from({ length: 54 }, (_, i) => {
    const a = rand() * Math.PI * 2, rad = ring.radius * (0.55 + rand() * 0.5);
    return {
      x: ring.x + Math.cos(a) * rad, alt: ring.alt + Math.sin(a) * rad,
      z: ring.z - rand() * 14, born: g.time - rand() * 0.3, life: 1.4,
      size: 2.4 + rand() * 3.2,
      color: ['#22e6ff', '#3dff8e', '#ffd76b', '#ffffff'][i % 4]
    };
  });
  return settle(g, 0.12, { pitch: 0.04, roll: -0.14 });
}

// 4. Victory: rolled out on the strip with the results panel.
function victoryShot() {
  const g = Logic.startRun(Logic.createGame());
  g.z = Logic.COURSE.runwayZ + 315; g.x = 2; g.alt = 1.5;
  g.speed = 17; g.throttle = 0.08; g.heading = 44; g.roll = 0.02;
  g.rings.forEach((r, i) => { r.state = i === 5 ? 'missed' : 'passed'; });
  g.nextRing = 8; g.ringsPassed = 7; g.ringsMissed = 1;
  g.time = 117; g.animTime = 117; g.fuel = 23;
  g.landed = true; g.touchdownSpeed = 41;
  g.fuelBonus = 92; g.timeBonus = 99; g.grade = 'A';
  g.score = 1246 + 250 + g.fuelBonus + g.timeBonus;
  g.bestScore = g.score;
  g.mode = 'won';
  g.endReason = 'Touchdown on the aurora strip.';
  return g;
}

const shots = [
  ['01-title.jpg', titleShot()],
  ['02-flight.jpg', flightShot()],
  ['03-ring-pass.jpg', ringShot()],
  ['04-landing-victory.jpg', victoryShot()]
];

mkdirSync(join(root, 'screenshots'), { recursive: true });
const tmp = join(root, 'tools', '.display-list.json');
for (const [name, game] of shots) {
  const list = Scene.buildScene(game, W, H);
  writeFileSync(tmp, JSON.stringify(list));
  execFileSync('python3', [join(root, 'tools', 'rasterize.py'), tmp,
    join(root, 'screenshots', name), String(W), String(H)], { stdio: 'inherit' });
}
rmSync(tmp, { force: true });
console.log('screenshots done');
