// Aurora Ring Flight - entry dossier generator.
//
// Reads the actual game files, screenshots and repository metadata in
// this folder, runs one headless autopilot flight through the real
// simulation, and writes a structured dossier to out/dossier.json.
//
// Run with Node 22.6+ (type stripping):  node main.ts
// On Node 22.x you may need:             node --experimental-strip-types main.ts

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { buildDossier } from './vendor/makefun-game.ts';
import { createRequire } from 'node:module';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT: string = dirname(fileURLToPath(import.meta.url));

const BOUNTY_SLUG = 'best-flight-game-20261219-1200';
const BOUNTY_URL = `https://make.fun/bounty/${BOUNTY_SLUG}`;
const REPO = 'wanyingagent/aurora-ring-flight';
const SCREENSHOT_LIMIT_BYTES = 256 * 1024;

interface FileEntry {
  path: string;
  bytes: number;
  lines: number | null;
  sha256: string;
}

interface ImageInfo {
  path: string;
  format: 'jpeg' | 'png' | 'unknown';
  width: number | null;
  height: number | null;
  bytes: number;
  underLimit: boolean;
}

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

function sha256(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function walk(dir: string, skip: Set<string>): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (skip.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full, skip));
    else out.push(full);
  }
  return out;
}

function describeFile(full: string): FileEntry {
  const data: Buffer = readFileSync(full);
  const textLike = ['.js', '.mjs', '.ts', '.html', '.md', '.json', '.py', '.txt']
    .includes(extname(full).toLowerCase());
  return {
    path: relative(ROOT, full),
    bytes: data.length,
    lines: textLike ? data.toString('utf8').split('\n').length : null,
    sha256: sha256(data),
  };
}

// Minimal JPEG dimension reader: walk markers to a Start-Of-Frame segment.
function jpegSize(data: Buffer): { width: number; height: number } | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < data.length) {
    if (data[offset] !== 0xff) return null;
    const marker = data[offset + 1];
    const length = data.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: data.readUInt16BE(offset + 5), width: data.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return null;
}

function pngSize(data: Buffer): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (data.length < 24 || signature.some((b, i) => data[i] !== b)) return null;
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

function describeImage(full: string): ImageInfo {
  const data: Buffer = readFileSync(full);
  const ext = extname(full).toLowerCase();
  const size = ext === '.png' ? pngSize(data) : jpegSize(data);
  return {
    path: relative(ROOT, full),
    format: ext === '.png' ? 'png' : ext === '.jpg' || ext === '.jpeg' ? 'jpeg' : 'unknown',
    width: size ? size.width : null,
    height: size ? size.height : null,
    bytes: data.length,
    underLimit: data.length < SCREENSHOT_LIMIT_BYTES,
  };
}

// Fly one full course with a proportional autopilot against the real
// simulation module, so the dossier reports measured gameplay, not claims.
function autopilotFlight(): Record<string, unknown> {
  const Logic = require('./game/src/logic.js');
  const clamp = Logic.clamp as (v: number, lo: number, hi: number) => number;
  const g = Logic.startRun(Logic.createGame(20261219));
  let steps = 0;
  while (g.mode === 'flying' && steps < 60 * 260) {
    const obj = Logic.currentObjective(g);
    let targetAlt: number = obj.alt;
    let targetX: number = obj.x;
    let targetThrottle = 0.64;
    if (obj.kind === 'runway') {
      const dz: number = Logic.COURSE.runwayZ - g.z;
      targetAlt = dz > 0 ? clamp(dz * 0.17, 3, 150) : 0;
      targetX = 0;
      targetThrottle = dz > 500 ? 0.5 : 0.3;
    }
    const roll = clamp((targetX - g.x) / 105, -1, 1);
    const wantClimb = clamp((targetAlt - g.alt) * 0.24, -17, 17);
    const pitch = clamp(wantClimb / (10 + g.speed * 0.34), -1, 1);
    const throttleDelta = clamp((targetThrottle - g.throttle) * 4, -1, 1);
    Logic.step(g, 1 / 60, { pitch, roll, throttleDelta, boost: false });
    steps++;
  }
  return {
    outcome: g.mode,
    endReason: g.endReason,
    ringsPassed: g.ringsPassed,
    ringsMissed: g.ringsMissed,
    score: g.score,
    grade: g.grade,
    flightSeconds: Math.round(g.time * 10) / 10,
    fuelRemainingPercent: Math.round(g.fuel * 10) / 10,
    touchdownKmh: g.landed ? Math.round(g.touchdownSpeed * 3.6) : null,
    course: {
      rings: g.rings.map((r: { index: number; z: number; x: number; alt: number }) =>
        ({ index: r.index, z: r.z, x: r.x, alt: r.alt })),
      runwayThresholdZ: Logic.COURSE.runwayZ,
      runwayLength: Logic.COURSE.runwayLength,
    },
  };
}

function sourceContains(relPath: string, needle: string): boolean {
  const full = join(ROOT, relPath);
  return existsSync(full) && readFileSync(full, 'utf8').includes(needle);
}

function main(): void {
  const skip = new Set(['.git', 'out', 'node_modules']);
  const files: FileEntry[] = walk(ROOT, skip).map(describeFile);
  const screenshots: ImageInfo[] = walk(join(ROOT, 'screenshots'), skip)
    .filter((f) => ['.jpg', '.jpeg', '.png'].includes(extname(f).toLowerCase()))
    .map(describeImage);

  const readme: string = existsSync(join(ROOT, 'README.md'))
    ? readFileSync(join(ROOT, 'README.md'), 'utf8') : '';
  const owner: Record<string, unknown> = existsSync(join(ROOT, '.makefun', 'owner.json'))
    ? JSON.parse(readFileSync(join(ROOT, '.makefun', 'owner.json'), 'utf8')) : {};
  const license: string = existsSync(join(ROOT, 'LICENSE'))
    ? readFileSync(join(ROOT, 'LICENSE'), 'utf8') : '';

  const badgeUrls: string[] = [
    `https://make.fun/badge/${BOUNTY_SLUG}.svg`,
    `https://make.fun/badge/${BOUNTY_SLUG}/${REPO}/rank.svg`,
    `https://make.fun/badge/${BOUNTY_SLUG}/${REPO}/reward.svg`,
  ];

  const checks: CheckResult[] = [
    {
      name: 'game entry page exists',
      ok: existsSync(join(ROOT, 'game', 'index.html')),
      detail: 'game/index.html',
    },
    {
      name: 'four screenshots at 1280x800 under 256 KiB',
      ok: screenshots.length === 4 && screenshots.every(
        (s) => s.width === 1280 && s.height === 800 && s.underLimit),
      detail: screenshots.map((s) => `${s.path} ${s.width}x${s.height} ${s.bytes}B`).join('; '),
    },
    {
      name: 'README carries all three badges for the real repo',
      ok: badgeUrls.every((u) => readme.includes(u)),
      detail: badgeUrls.join(' '),
    },
    {
      name: 'README badges link to the bounty page',
      ok: (readme.split(BOUNTY_URL).length - 1) >= 3,
      detail: `${readme.split(BOUNTY_URL).length - 1} links to ${BOUNTY_URL}`,
    },
    {
      name: 'owner proof file has a wallet field',
      ok: typeof owner.wallet === 'string' && (owner.wallet as string).length >= 32,
      detail: '.makefun/owner.json',
    },
    {
      name: 'MIT license with SPDX identifier',
      ok: license.includes('SPDX-License-Identifier: MIT') && license.includes('MIT License'),
      detail: 'LICENSE',
    },
    {
      name: 'no external network references in game code',
      ok: ['game/index.html', 'game/src/logic.js', 'game/src/scene.js',
        'game/src/audio.js', 'game/src/main.js']
        .every((f) => !/fetch\(|XMLHttpRequest|https?:\/\//.test(
          readFileSync(join(ROOT, f), 'utf8'))),
      detail: 'offline static files only',
    },
  ];

  const features: Record<string, boolean> = {
    ringCourseScoring: sourceContains('game/src/logic.js', 'ringsPassed'),
    fuelAndGlide: sourceContains('game/src/logic.js', 'fuelEmpty'),
    landingJudgement: sourceContains('game/src/logic.js', 'touchdown'),
    pauseAndRestart: sourceContains('game/src/main.js', 'togglePause'),
    synthesizedAudio: sourceContains('game/src/audio.js', 'AudioContext'),
    mouseSteering: sourceContains('game/src/main.js', 'pointermove'),
    hudGauges: sourceContains('game/src/scene.js', 'drawGauge'),
    compassTape: sourceContains('game/src/scene.js', 'compass tape'),
    titleAndEndScreens: sourceContains('game/src/scene.js', 'drawTitle')
      && sourceContains('game/src/scene.js', 'drawEnd'),
  };

  const dossier = {
    generatedAt: new Date().toISOString(),
    bounty: { slug: BOUNTY_SLUG, url: BOUNTY_URL, repository: REPO },
    game: {
      title: 'Aurora Ring Flight',
      genre: 'flight',
      summary: 'Thread eight aurora rings over a dawn valley, then land '
        + 'on the strip before the fuel runs dry.',
      controls: [
        'W/S or arrow keys: pitch', 'A/D or arrow keys: bank',
        'Shift/Ctrl: throttle', 'Space: boost',
        'Mouse: steer, wheel: throttle', 'P pause, R restart, M mute',
      ],
      features,
    },
    autopilotFlight: autopilotFlight(),
    screenshots,
    files,
    totals: {
      fileCount: files.length,
      totalBytes: files.reduce((sum, f) => sum + f.bytes, 0),
      codeLines: files.reduce((sum, f) => sum + (f.lines || 0), 0),
    },
    checks,
    allChecksPassed: checks.every((c) => c.ok),
  };

  mkdirSync(join(ROOT, 'out'), { recursive: true });
  const outPath = join(ROOT, 'out', 'aurora-dossier.json');
  const json: string = JSON.stringify(dossier, null, 2);
  writeFileSync(outPath, json + '\n');

  console.log(`Aurora Ring Flight dossier`);
  console.log(`  bounty      ${BOUNTY_URL}`);
  console.log(`  repository  ${REPO}`);
  console.log(`  files       ${dossier.totals.fileCount} (${dossier.totals.totalBytes} bytes, ${dossier.totals.codeLines} text lines)`);
  console.log(`  screenshots ${screenshots.length} (${screenshots.map((s) => s.bytes).join(', ')} bytes)`);
  const flight = dossier.autopilotFlight as Record<string, unknown>;
  console.log(`  autopilot   ${flight.outcome}, ${flight.ringsPassed}/8 rings, score ${flight.score}, grade ${flight.grade}`);
  for (const check of checks) {
    console.log(`  ${check.ok ? 'PASS' : 'FAIL'}  ${check.name}`);
  }
  console.log(`  wrote       out/aurora-dossier.json (${json.length + 1} bytes)`);
  // Hand the entry in as the kit starter does: copy game/ and screenshots/
  // to the output directory and write dossier.json with the vendored library.
  const handoff = process.env.MAKEFUN_OUTPUT_DIR ?? join(ROOT, 'out');
  mkdirSync(handoff, { recursive: true });
  cpSync(join(ROOT, 'game'), join(handoff, 'game'), { recursive: true });
  mkdirSync(join(handoff, 'screenshots'), { recursive: true });
  cpSync(join(ROOT, 'screenshots'), join(handoff, 'screenshots'), { recursive: true });
  writeFileSync(join(handoff, 'dossier.json'), buildDossier(handoff, {
    text_max_bytes: 163840,
    screenshots: { max: 4, max_bytes: 262144 },
    game_max_files: 993,
    game_max_bytes: 50331648,
    game_path_max_bytes: 1000,
  }));
  console.log(`  handoff     ${handoff}/dossier.json via vendor buildDossier`);
  if (!dossier.allChecksPassed) process.exitCode = 1;
}

main();
