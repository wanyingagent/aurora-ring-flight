// Aurora Ring Flight - pure simulation logic.
// No DOM, no rendering: the same module drives the browser game,
// the headless self-test and the offline screenshot renderer.
(function (global) {
  'use strict';

  var COURSE = {
    ringCount: 8,
    firstRingZ: 650,      // metres from start to the first ring
    ringSpacing: 620,     // metres between rings
    ringRadius: 34,       // metres; generous enough to feel fair
    runwayZ: 650 + 620 * 8 + 900, // threshold of the landing strip
    runwayLength: 520,
    runwayHalfWidth: 30,
    ceiling: 620,         // metres, soft ceiling
    startAlt: 190,
    startSpeed: 52,       // m/s
    minSpeed: 24,
    maxSpeed: 98,
    fuelCapacity: 100,
    timeLimit: 240        // seconds; generous, fuel is the real clock
  };

  // Deterministic RNG so scenery and ring placement are identical
  // in the browser, in tests and in screenshots.
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }

  function buildCourse(seed) {
    var rand = mulberry32(seed || 20261219);
    var rings = [];
    var x = 0, alt = COURSE.startAlt;
    for (var i = 0; i < COURSE.ringCount; i++) {
      // Wander, but never further than a pilot can reasonably travel
      // in one ring spacing at cruise speed.
      x = clamp(x + (rand() * 2 - 1) * 190, -300, 300);
      alt = clamp(alt + (rand() * 2 - 1) * 120, 70, 380);
      rings.push({
        index: i,
        z: COURSE.firstRingZ + i * COURSE.ringSpacing,
        x: Math.round(x),
        alt: Math.round(alt),
        radius: COURSE.ringRadius,
        state: 'pending' // pending | passed | missed
      });
    }
    return rings;
  }

  function createGame(seed) {
    return {
      mode: 'title', // title | flying | paused | won | lost
      seed: seed || 20261219,
      time: 0,           // seconds flown this run
      animTime: 0,       // always advances; drives water, aurora, blinkers
      x: 0,              // lateral offset from course centreline, metres
      alt: COURSE.startAlt,
      z: 0,              // distance along course, metres
      speed: COURSE.startSpeed,
      throttle: 0.55,
      pitch: 0,          // -1 dive .. 1 climb (smoothed input)
      roll: 0,           // -1 left bank .. 1 right bank (smoothed input)
      heading: 42,       // degrees, drifts with bank for the compass tape
      fuel: COURSE.fuelCapacity,
      score: 0,
      rings: buildCourse(seed),
      nextRing: 0,
      ringsPassed: 0,
      ringsMissed: 0,
      events: [],        // transient events for audio / popups / particles
      popups: [],        // floating score text {text,x,alt,z,born,kind}
      message: '',
      messageUntil: 0,
      endReason: '',
      grade: '',
      landed: false,
      touchdownSpeed: 0,
      bestScore: 0
    };
  }

  function startRun(g) {
    var fresh = createGame(g.seed);
    fresh.mode = 'flying';
    fresh.animTime = g.animTime;
    fresh.bestScore = g.bestScore;
    return fresh;
  }

  function currentObjective(g) {
    if (g.nextRing < g.rings.length) {
      var r = g.rings[g.nextRing];
      return { kind: 'ring', x: r.x, alt: r.alt, z: r.z, ring: r };
    }
    return { kind: 'runway', x: 0, alt: 0, z: COURSE.runwayZ + 160 };
  }

  function pushEvent(g, type, data) {
    var e = { type: type, at: g.time };
    if (data) for (var k in data) e[k] = data[k];
    g.events.push(e);
  }

  function say(g, text, seconds) {
    g.message = text;
    g.messageUntil = g.time + (seconds || 2.6);
  }

  function finishRun(g, won, reason) {
    g.mode = won ? 'won' : 'lost';
    g.endReason = reason;
    if (won) {
      var fuelBonus = Math.round(g.fuel) * 4;
      var timeBonus = Math.max(0, Math.round((150 - g.time) * 3));
      g.fuelBonus = fuelBonus;
      g.timeBonus = timeBonus;
      g.score += fuelBonus + timeBonus;
      var ratio = g.ringsPassed / COURSE.ringCount;
      g.grade = ratio >= 0.99 && g.fuel > 18 ? 'S'
        : ratio >= 0.75 ? 'A'
        : ratio >= 0.5 ? 'B' : 'C';
      if (g.score > g.bestScore) g.bestScore = g.score;
    }
    pushEvent(g, won ? 'win' : 'lose', { reason: reason });
  }

  // input: {pitch:-1..1, roll:-1..1, throttleDelta:-1..1, boost:bool}
  function step(g, dt, input) {
    g.animTime += dt;
    if (g.mode !== 'flying') return g;
    input = input || {};
    dt = Math.min(dt, 0.05);
    g.time += dt;

    // --- controls, smoothed so the plane feels heavy, not twitchy ---
    var pitchIn = clamp(input.pitch || 0, -1, 1);
    var rollIn = clamp(input.roll || 0, -1, 1);
    g.pitch = lerp(g.pitch, pitchIn, 1 - Math.exp(-dt * 3.2));
    g.roll = lerp(g.roll, rollIn, 1 - Math.exp(-dt * 2.6));
    g.throttle = clamp(g.throttle + (input.throttleDelta || 0) * dt * 0.55, 0, 1);

    // --- engine & energy: climbing bleeds speed, diving gains it ---
    var engineOn = g.fuel > 0;
    var targetSpeed = engineOn
      ? COURSE.minSpeed + g.throttle * (COURSE.maxSpeed - COURSE.minSpeed)
      : COURSE.minSpeed * 0.82;
    if (input.boost && engineOn) targetSpeed = COURSE.maxSpeed + 14;
    g.speed = lerp(g.speed, targetSpeed, 1 - Math.exp(-dt * 0.55));
    g.speed = clamp(g.speed - g.pitch * dt * 9, 16, COURSE.maxSpeed + 16);

    if (engineOn) {
      g.fuel = Math.max(0, g.fuel - dt * (0.32 + g.throttle * 0.85 + (input.boost ? 0.7 : 0)));
      if (g.fuel === 0) { say(g, 'OUT OF FUEL - GLIDE TO THE STRIP'); pushEvent(g, 'fuelEmpty'); }
    }

    // --- motion ---
    var climbRate = g.pitch * (10 + g.speed * 0.34);
    if (!engineOn) climbRate -= 4.5; // dead engine: the nose wants to drop
    g.alt += climbRate * dt;
    g.verticalSpeed = climbRate;
    var lateralSpeed = g.roll * (14 + g.speed * 0.55);
    // A gentle deterministic crosswind keeps straight lines honest.
    lateralSpeed += Math.sin(g.z * 0.0016 + 1.7) * 3.2;
    g.x += lateralSpeed * dt;
    g.x = clamp(g.x, -640, 640);
    g.heading = (g.heading + g.roll * dt * 14 + 360) % 360;
    var prevZ = g.z;
    g.z += g.speed * dt;

    if (g.alt > COURSE.ceiling) {
      g.alt = COURSE.ceiling;
      if (g.time > 2) say(g, 'SERVICE CEILING - COME BACK DOWN', 1.4);
    }

    // --- rings: judged on the frame the plane crosses the ring plane ---
    while (g.nextRing < g.rings.length && prevZ < g.rings[g.nextRing].z && g.z >= g.rings[g.nextRing].z) {
      var ring = g.rings[g.nextRing];
      var dx = g.x - ring.x, da = g.alt - ring.alt;
      var dist = Math.sqrt(dx * dx + da * da);
      if (dist <= ring.radius) {
        ring.state = 'passed';
        g.ringsPassed++;
        var accuracy = 1 - dist / ring.radius;
        var points = 100 + Math.round(accuracy * 100);
        g.score += points;
        g.popups.push({ text: '+' + points, x: ring.x, alt: ring.alt + ring.radius * 0.55, z: ring.z, born: g.time, kind: 'score' });
        say(g, accuracy > 0.82 ? 'DEAD CENTRE!' : 'RING ' + g.ringsPassed + ' / ' + COURSE.ringCount);
        pushEvent(g, 'ring', { index: ring.index, accuracy: accuracy, points: points });
      } else {
        ring.state = 'missed';
        g.ringsMissed++;
        g.popups.push({ text: 'MISSED', x: ring.x, alt: ring.alt + ring.radius * 0.55, z: ring.z, born: g.time, kind: 'miss' });
        say(g, 'RING MISSED - KEEP FLYING');
        pushEvent(g, 'ringMissed', { index: ring.index });
      }
      g.nextRing++;
      if (g.nextRing === g.rings.length) say(g, 'ALL RINGS DONE - LINE UP FOR THE STRIP', 3.4);
    }

    // Popups live for two seconds.
    g.popups = g.popups.filter(function (p) { return g.time - p.born < 2; });

    // --- ground contact: runway touchdown, or it is a crash ---
    var onStrip = g.z >= COURSE.runwayZ && g.z <= COURSE.runwayZ + COURSE.runwayLength
      && Math.abs(g.x) <= COURSE.runwayHalfWidth;
    if (g.alt <= 2.5) {
      g.alt = Math.max(g.alt, 0);
      if (onStrip && g.speed <= 82 && climbRate > -26) {
        g.landed = true;
        g.touchdownSpeed = g.speed;
        g.score += 250;
        finishRun(g, true, 'Touchdown on the aurora strip.');
        pushEvent(g, 'touchdown');
      } else if (onStrip) {
        finishRun(g, false, g.speed > 82 ? 'Too hot: you ran off the end of the strip.'
          : 'You slammed into the strip. Flare gently next time.');
        pushEvent(g, 'crash');
      } else if (g.z > COURSE.runwayZ) {
        finishRun(g, false, 'Down in the fields beside the strip.');
        pushEvent(g, 'crash');
      } else {
        finishRun(g, false, 'You flew into the terrain.');
        pushEvent(g, 'crash');
      }
      return g;
    }

    // Flew past the whole strip still airborne.
    if (g.z > COURSE.runwayZ + COURSE.runwayLength + 260) {
      finishRun(g, false, 'You overshot the strip with nowhere left to land.');
      return g;
    }

    if (g.time > COURSE.timeLimit) {
      finishRun(g, false, 'Out of daylight. The aurora fades without you.');
      return g;
    }
    return g;
  }

  function togglePause(g) {
    if (g.mode === 'flying') g.mode = 'paused';
    else if (g.mode === 'paused') g.mode = 'flying';
    return g;
  }

  var api = {
    COURSE: COURSE,
    createGame: createGame,
    startRun: startRun,
    step: step,
    togglePause: togglePause,
    currentObjective: currentObjective,
    mulberry32: mulberry32,
    clamp: clamp,
    lerp: lerp
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ARFLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
