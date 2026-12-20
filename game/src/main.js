// Aurora Ring Flight - browser bootstrap: Canvas2D backend for the
// shared display list, keyboard/mouse input, particles and the loop.
(function () {
  'use strict';
  var Logic = window.ARFLogic, Scene = window.ARFScene;
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var audio = window.ARFAudio.createAudio();
  var W = 1280, H = 800;

  var game = Logic.createGame();
  try { game.bestScore = parseInt(localStorage.getItem('aurora-ring-flight-best') || '0', 10) || 0; } catch (e) { /* private mode */ }
  game.particles = [];

  function fitCanvas() {
    var scale = Math.min(window.innerWidth / W, window.innerHeight / H);
    canvas.style.width = Math.floor(W * scale) + 'px';
    canvas.style.height = Math.floor(H * scale) + 'px';
  }
  window.addEventListener('resize', fitCanvas);
  fitCanvas();

  // ---------- Canvas2D backend for the display list ----------
  function paint(list) {
    ctx.clearRect(0, 0, W, H);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      ctx.globalAlpha = p.alpha == null ? 1 : Math.max(0, Math.min(1, p.alpha));
      if (p.t === 'grad') {
        var grad = p.dir === 'h'
          ? ctx.createLinearGradient(p.x, 0, p.x + p.w, 0)
          : ctx.createLinearGradient(0, p.y, 0, p.y + p.h);
        p.stops.forEach(function (s) { grad.addColorStop(s[0], s[1]); });
        ctx.fillStyle = grad;
        if (p.poly) {
          ctx.beginPath();
          p.poly.forEach(function (pt, j) { j ? ctx.lineTo(pt[0], pt[1]) : ctx.moveTo(pt[0], pt[1]); });
          ctx.closePath(); ctx.fill();
        } else ctx.fillRect(p.x, p.y, p.w, p.h);
      } else if (p.t === 'poly') {
        ctx.beginPath();
        p.pts.forEach(function (pt, j) { j ? ctx.lineTo(pt[0], pt[1]) : ctx.moveTo(pt[0], pt[1]); });
        ctx.closePath();
        ctx.fillStyle = p.fill; ctx.fill();
      } else if (p.t === 'line') {
        ctx.beginPath();
        p.pts.forEach(function (pt, j) { j ? ctx.lineTo(pt[0], pt[1]) : ctx.moveTo(pt[0], pt[1]); });
        ctx.strokeStyle = p.color; ctx.lineWidth = p.width; ctx.stroke();
      } else if (p.t === 'circle' || p.t === 'ellipse') {
        ctx.beginPath();
        if (p.t === 'circle') ctx.arc(p.x, p.y, Math.max(0.1, p.r), 0, Math.PI * 2);
        else ctx.ellipse(p.x, p.y, Math.max(0.1, p.rx), Math.max(0.1, p.ry), 0, 0, Math.PI * 2);
        if (p.fill) { ctx.fillStyle = p.fill; ctx.fill(); }
        if (p.stroke) { ctx.strokeStyle = p.stroke; ctx.lineWidth = p.sw; ctx.stroke(); }
      } else if (p.t === 'rrect') {
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(p.x, p.y, p.w, p.h, Math.min(p.r, p.w / 2, p.h / 2));
        else ctx.rect(p.x, p.y, p.w, p.h);
        if (p.fill) { ctx.fillStyle = p.fill; ctx.fill(); }
        if (p.stroke) { ctx.strokeStyle = p.stroke; ctx.lineWidth = p.sw; ctx.stroke(); }
      } else if (p.t === 'text') {
        ctx.font = (p.weight || 700) + ' ' + p.size + 'px "Segoe UI", "Noto Sans", system-ui, sans-serif';
        ctx.textAlign = p.align || 'center';
        ctx.textBaseline = 'alphabetic';
        try { ctx.letterSpacing = (p.spacing || 0) + 'px'; } catch (e) { /* older engines */ }
        ctx.fillStyle = p.color;
        ctx.fillText(p.s, p.x, p.y);
        try { ctx.letterSpacing = '0px'; } catch (e) { /* ignore */ }
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---------- input ----------
  var keys = {};
  var mouse = { active: false, x: 0.5, y: 0.5, seenAt: -10 };
  var nowSec = 0;

  function startOrRestart() {
    audio.unlock();
    audio.click();
    var best = game.bestScore;
    game = Logic.startRun(game);
    game.bestScore = best;
    game.particles = [];
  }

  window.addEventListener('keydown', function (e) {
    var k = e.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].indexOf(k) >= 0) e.preventDefault();
    keys[k] = true;
    if (k === 'enter') {
      if (game.mode === 'title' || game.mode === 'won' || game.mode === 'lost') startOrRestart();
    } else if (k === 'p' || k === 'escape') {
      if (game.mode === 'flying' || game.mode === 'paused') Logic.togglePause(game);
    } else if (k === 'r') {
      if (game.mode !== 'title') startOrRestart();
    } else if (k === 'm') {
      audio.toggleMute();
      flashMute();
    }
  });
  window.addEventListener('keyup', function (e) { keys[e.key.toLowerCase()] = false; });

  canvas.addEventListener('pointermove', function (e) {
    var rect = canvas.getBoundingClientRect();
    mouse.x = (e.clientX - rect.left) / rect.width;
    mouse.y = (e.clientY - rect.top) / rect.height;
    mouse.active = true;
    mouse.seenAt = nowSec;
  });
  canvas.addEventListener('pointerdown', function () {
    audio.unlock();
    if (game.mode === 'title' || game.mode === 'won' || game.mode === 'lost') startOrRestart();
  });
  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    if (game.mode === 'flying') {
      game.throttle = Logic.clamp(game.throttle - Math.sign(e.deltaY) * 0.07, 0, 1);
    }
  }, { passive: false });

  var muteNote = document.getElementById('mute-note');
  function flashMute() {
    if (!muteNote) return;
    muteNote.textContent = audio.isMuted() ? 'Sound off (M)' : 'Sound on (M)';
    muteNote.style.opacity = '1';
    setTimeout(function () { muteNote.style.opacity = '0'; }, 1400);
  }

  function readInput() {
    var pitch = 0, roll = 0, throttleDelta = 0;
    if (keys['w'] || keys['arrowup']) pitch += 1;
    if (keys['s'] || keys['arrowdown']) pitch -= 1;
    if (keys['a'] || keys['arrowleft']) roll -= 1;
    if (keys['d'] || keys['arrowright']) roll += 1;
    if (keys['shift']) throttleDelta += 1;
    if (keys['control']) throttleDelta -= 1;
    if (keys['='] || keys['+']) throttleDelta += 1;
    if (keys['-'] || keys['_']) throttleDelta -= 1;
    // Mouse steering takes over only while it is moving recently and
    // no steering key is held, so the two never fight.
    if (pitch === 0 && roll === 0 && mouse.active && nowSec - mouse.seenAt < 2.5) {
      roll = Logic.clamp((mouse.x - 0.5) * 2.6, -1, 1);
      pitch = Logic.clamp((0.46 - mouse.y) * 2.6, -1, 1);
      if (Math.abs(roll) < 0.06) roll = 0;
      if (Math.abs(pitch) < 0.06) pitch = 0;
    }
    return { pitch: pitch, roll: roll, throttleDelta: throttleDelta, boost: !!keys[' '] };
  }

  // ---------- particles & events ----------
  function burst(x, alt, z, colors, count, speed) {
    for (var i = 0; i < count; i++) {
      var a = Math.random() * Math.PI * 2, v = (0.3 + Math.random() * 0.7) * speed;
      game.particles.push({
        x: x, alt: alt, z: z,
        vx: Math.cos(a) * v, va: Math.sin(a) * v, vz: (Math.random() - 0.5) * 8,
        born: game.time, life: 0.9 + Math.random() * 0.7,
        size: 2 + Math.random() * 3.4,
        color: colors[i % colors.length]
      });
    }
  }
  function stepParticles(dt) {
    game.particles = game.particles.filter(function (p) { return game.time - p.born < p.life; });
    game.particles.forEach(function (p) {
      p.x += p.vx * dt; p.alt += p.va * dt; p.z += p.vz * dt;
      p.va -= 9 * dt;
    });
  }
  function drainEvents() {
    game.events.forEach(function (e) {
      if (e.type === 'ring') {
        var ring = game.rings[e.index];
        burst(ring.x, ring.alt, ring.z, ['#22e6ff', '#3dff8e', '#ffd76b', '#ffffff'], 46, 26);
        audio.ring(e.accuracy || 0.5);
      } else if (e.type === 'ringMissed') audio.ringMissed();
      else if (e.type === 'fuelEmpty') audio.fuelEmpty();
      else if (e.type === 'touchdown') {
        burst(game.x, 3, game.z + 20, ['#e8e2d2', '#cfd4dc', '#ffffff'], 34, 13);
        audio.touchdown();
      } else if (e.type === 'crash') {
        burst(game.x, Math.max(6, game.alt), game.z + 16, ['#ff7a3c', '#ffb36b', '#5b6470'], 52, 22);
        audio.crash();
      } else if (e.type === 'win') {
        audio.win();
        try { localStorage.setItem('aurora-ring-flight-best', String(game.bestScore)); } catch (err) { /* ignore */ }
      } else if (e.type === 'lose') audio.lose();
    });
    game.events.length = 0;
  }

  // ---------- main loop ----------
  var last = performance.now();
  function frame(now) {
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    nowSec += dt;
    if (game.mode === 'flying') {
      Logic.step(game, dt, readInput());
      stepParticles(dt);
      drainEvents();
    } else {
      game.animTime += dt; // keep aurora, water and blinkers alive on menus
      if (game.mode === 'won' || game.mode === 'lost') { game.time += dt * 0; stepParticles(dt); drainEvents(); }
    }
    audio.update(game.throttle, game.speed, game.mode === 'flying');
    paint(Scene.buildScene(game, W, H));
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
