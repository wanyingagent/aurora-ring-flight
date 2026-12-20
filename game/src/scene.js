// Aurora Ring Flight - scene renderer.
// buildScene(game, width, height) returns a display list of plain
// primitives (polygons, lines, circles, text...). The browser paints
// the list on Canvas2D; tools/rasterize.py paints the identical list
// offline for screenshots, so screenshots are the real game art.
(function (global) {
  'use strict';
  var Logic = (typeof module !== 'undefined' && module.exports)
    ? require('./logic.js') : global.ARFLogic;
  var COURSE = Logic.COURSE;
  var clamp = Logic.clamp, lerp = Logic.lerp;

  // ---------- colour helpers ----------
  function rgb(hex) {
    return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  }
  function toHex(c) {
    function h(v) { v = Math.round(clamp(v, 0, 255)); return (v < 16 ? '0' : '') + v.toString(16); }
    return '#' + h(c[0]) + h(c[1]) + h(c[2]);
  }
  function mix(a, b, t) {
    var ca = rgb(a), cb = rgb(b);
    return toHex([lerp(ca[0], cb[0], t), lerp(ca[1], cb[1], t), lerp(ca[2], cb[2], t)]);
  }
  function shade(hex, f) { var c = rgb(hex); return toHex([c[0] * f, c[1] * f, c[2] * f]); }
  function hash(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

  // ---------- display-list emitters ----------
  function Scene(w, h) { this.w = w; this.h = h; this.list = []; }
  Scene.prototype.grad = function (x, y, w, h, stops, dir, poly) {
    this.list.push({ t: 'grad', x: x, y: y, w: w, h: h, stops: stops, dir: dir || 'v', poly: poly || null });
  };
  Scene.prototype.poly = function (pts, fill, alpha) {
    if (pts.length < 3) return;
    this.list.push({ t: 'poly', pts: pts, fill: fill, alpha: alpha == null ? 1 : alpha });
  };
  Scene.prototype.line = function (pts, color, width, alpha) {
    if (pts.length < 2) return;
    this.list.push({ t: 'line', pts: pts, color: color, width: width, alpha: alpha == null ? 1 : alpha });
  };
  Scene.prototype.circle = function (x, y, r, fill, alpha, stroke, sw) {
    this.list.push({ t: 'circle', x: x, y: y, r: r, fill: fill || null, alpha: alpha == null ? 1 : alpha, stroke: stroke || null, sw: sw || 1 });
  };
  Scene.prototype.ellipse = function (x, y, rx, ry, fill, alpha, stroke, sw) {
    this.list.push({ t: 'ellipse', x: x, y: y, rx: rx, ry: ry, fill: fill || null, alpha: alpha == null ? 1 : alpha, stroke: stroke || null, sw: sw || 1 });
  };
  Scene.prototype.rrect = function (x, y, w, h, r, fill, alpha, stroke, sw) {
    this.list.push({ t: 'rrect', x: x, y: y, w: w, h: h, r: r, fill: fill || null, alpha: alpha == null ? 1 : alpha, stroke: stroke || null, sw: sw || 1 });
  };
  Scene.prototype.text = function (x, y, s, size, color, opts) {
    opts = opts || {};
    this.list.push({
      t: 'text', x: x, y: y, s: String(s), size: size, color: color,
      alpha: opts.alpha == null ? 1 : opts.alpha,
      align: opts.align || 'center', weight: opts.weight || 700,
      spacing: opts.spacing || 0
    });
  };
  // Text with a soft glow, faked with offset translucent copies so both
  // backends render it the same way.
  Scene.prototype.glowText = function (x, y, s, size, color, glow, opts) {
    opts = opts || {};
    var o = { align: opts.align, weight: opts.weight, spacing: opts.spacing, alpha: 0.35 };
    var d = Math.max(1.5, size * 0.045);
    this.text(x - d, y, s, size, glow, o); this.text(x + d, y, s, size, glow, o);
    this.text(x, y - d, s, size, glow, o); this.text(x, y + d, s, size, glow, o);
    this.text(x, y, s, size, color, opts);
  };

  function arcPts(cx, cy, r, a0, a1, steps) {
    var pts = [];
    for (var i = 0; i <= steps; i++) {
      var a = a0 + (a1 - a0) * i / steps;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return pts;
  }
  function ellipsePts(cx, cy, rx, ry, rot, steps) {
    var pts = [], c = Math.cos(rot), s = Math.sin(rot);
    for (var i = 0; i < steps; i++) {
      var a = i / steps * Math.PI * 2, ex = Math.cos(a) * rx, ey = Math.sin(a) * ry;
      pts.push([cx + ex * c - ey * s, cy + ex * s + ey * c]);
    }
    return pts;
  }
  function rotPts(pts, cx, cy, ang) {
    var c = Math.cos(ang), s = Math.sin(ang);
    return pts.map(function (p) {
      var dx = p[0] - cx, dy = p[1] - cy;
      return [cx + dx * c - dy * s, cy + dx * s + dy * c];
    });
  }

  // ---------- camera ----------
  function makeCamera(g, w, h) {
    var cam = {
      w: w, h: h, cx: w / 2,
      horizon: h * 0.455 + g.pitch * h * 0.055,
      focal: h * 1.02,
      camX: g.x * 0.93,
      camAlt: g.alt + 8,
      rollRot: -g.roll * 0.34,
      g: g
    };
    cam.project = function (wx, walt, wz) {
      var dz = wz - g.z;
      if (dz < 6) dz = 6;
      var s = cam.focal / dz;
      var x = cam.cx + (wx - cam.camX) * s;
      var y = cam.horizon + (cam.camAlt - walt) * s;
      if (cam.rollRot) {
        var c = Math.cos(cam.rollRot), sn = Math.sin(cam.rollRot);
        var dx = x - cam.cx, dy = y - h * 0.54;
        x = cam.cx + dx * c - dy * sn;
        y = h * 0.54 + dx * sn + dy * c;
      }
      return { x: x, y: y, s: s, dz: wz - g.z };
    };
    // Screen-space point that still tilts with the horizon (sky features).
    cam.tilt = function (x, y) {
      if (!cam.rollRot) return [x, y];
      var c = Math.cos(cam.rollRot), sn = Math.sin(cam.rollRot);
      var dx = x - cam.cx, dy = y - h * 0.54;
      return [cam.cx + dx * c - dy * sn, h * 0.54 + dx * sn + dy * c];
    };
    return cam;
  }

  var FOG = '#7d86b8'; // colour everything melts into at the horizon
  function fogged(color, dz, near, far) {
    return mix(color, FOG, clamp((dz - (near || 500)) / ((far || 2300) - (near || 500)), 0, 1) * 0.82);
  }

  // ---------- sky ----------
  function drawSky(sc, g, cam) {
    var w = sc.w, h = sc.h, t = g.animTime;
    sc.grad(0, 0, w, h, [
      [0, '#0b1030'], [0.3, '#1c2a5e'], [0.48, '#3d5a8f'],
      [0.56, '#c97e63'], [0.6, '#e8a56b'], [0.64, '#5d6ea6'], [1, '#2c3a63']
    ], 'v');

    // stars, fading toward the dawn
    for (var i = 0; i < 130; i++) {
      var sx = hash(i * 3 + 1) * w, sy = Math.pow(hash(i * 7 + 2), 1.6) * h * 0.42;
      var tw = 0.35 + 0.65 * Math.abs(Math.sin(t * 0.7 + i * 1.7));
      var a = (1 - sy / (h * 0.46)) * 0.75 * tw;
      if (a > 0.04) sc.circle(sx, sy, hash(i + 9) * 1.5 + 0.6, '#eaf2ff', a);
    }

    // aurora ribbons: three translucent sine curtains with ray streaks
    var ribbons = [
      { base: 0.1, amp: 0.045, col: '#2bffb0', a: 0.16, ph: 0 },
      { base: 0.16, amp: 0.055, col: '#22d3ee', a: 0.12, ph: 2.1 },
      { base: 0.07, amp: 0.035, col: '#a78bfa', a: 0.1, ph: 4.4 }
    ];
    ribbons.forEach(function (rb) {
      for (var pass = 0; pass < 3; pass++) {
        var top = [], bot = [], depth = h * (0.032 + pass * 0.026);
        for (var x = -40; x <= w + 40; x += 32) {
          var y = h * rb.base + Math.sin(x * 0.0035 + rb.ph + t * 0.12) * h * rb.amp
            + Math.sin(x * 0.011 + rb.ph * 2 - t * 0.07) * h * 0.014;
          top.push(cam.tilt(x, y));
          bot.push(cam.tilt(x, y + depth + Math.sin(x * 0.02 + t * 0.2) * 6));
        }
        sc.poly(top.concat(bot.reverse()), rb.col, rb.a * (1 - pass * 0.28));
      }
      for (var rx = 0; rx < w; rx += 46) {
        var ry = h * rb.base + Math.sin(rx * 0.0035 + rb.ph + t * 0.12) * h * rb.amp;
        var p1 = cam.tilt(rx, ry), p2 = cam.tilt(rx + 8, ry + h * 0.11);
        sc.line([p1, p2], rb.col, 6, 0.07 + 0.05 * Math.sin(t * 0.9 + rx * 0.05));
      }
    });

    // low sun, right of the course line, with layered glow
    var sun = cam.tilt(w * 0.72, cam.horizon - h * 0.045);
    [150, 105, 70, 44].forEach(function (r, i) {
      sc.circle(sun[0], sun[1], r * (w / 1280), '#ffb36b', 0.05 + i * 0.05);
    });
    sc.circle(sun[0], sun[1], 30 * (w / 1280), '#ffd9a0', 0.95);
    sc.circle(sun[0], sun[1], 24 * (w / 1280), '#fff3d6', 1);
  }

  function ridgeY(x, seed, amp) {
    return Math.sin(x * 0.004 + seed) * amp
      + Math.sin(x * 0.011 + seed * 2.7) * amp * 0.55
      + Math.sin(x * 0.031 + seed * 5.1) * amp * 0.22;
  }

  function drawMountains(sc, g, cam) {
    var w = sc.w, h = sc.h;
    var layers = [
      { seed: 1.3, amp: h * 0.075, base: -h * 0.012, col: '#46548c', snow: '#cdd9f5', par: 0.012 },
      { seed: 4.9, amp: h * 0.105, base: h * 0.012, col: '#2e3a66', snow: '#aebfe8', par: 0.03 }
    ];
    layers.forEach(function (L) {
      var pts = [], peaks = [];
      var off = -cam.camX * L.par - (g.heading - 42) * 1.4 * L.par * 8;
      for (var x = -60; x <= w + 60; x += 26) {
        var y = cam.horizon + L.base - Math.abs(ridgeY(x + off * 8, L.seed, L.amp)) - h * 0.018;
        pts.push(cam.tilt(x, y));
        peaks.push([x, y]);
      }
      var bottom = [cam.tilt(w + 60, cam.horizon + h * 0.05), cam.tilt(-60, cam.horizon + h * 0.05)];
      sc.poly(pts.concat(bottom), L.col, 0.96);
      // snow caps on the high points
      for (var i = 2; i < peaks.length - 2; i++) {
        var p = peaks[i];
        if (p[1] < peaks[i - 1][1] && p[1] < peaks[i + 1][1] && p[1] < cam.horizon - h * 0.075) {
          var cap = [[p[0] - 11, p[1] + 10], [p[0] - 4, p[1] + 6], [p[0], p[1] + 1],
                     [p[0] + 5, p[1] + 7], [p[0] + 12, p[1] + 11], [p[0] + 4, p[1] + 9], [p[0] - 4, p[1] + 9]];
          sc.poly(cap.map(function (q) { return cam.tilt(q[0], q[1]); }), L.snow, 0.7);
        }
      }
    });
  }

  // ---------- terrain ----------
  var FIELD_COLS = ['#3f7a3d', '#4c8a42', '#6a9a45', '#8aa84b', '#577f38', '#7d9b52', '#a8a558', '#466f4a'];
  function riverX(z) { return -195 + 150 * Math.sin(z * 0.00105 + 2.4); }
  function roadX(z) { return 215 + 70 * Math.sin(z * 0.00075 + 2.2); }

  function groundStrip(sc, cam, centerFn, halfWidth, color, alpha, zFrom, zTo, step) {
    var left = [], right = [], samples = [];
    for (var z = zFrom; z <= zTo; z += step) samples.push(z);
    samples.forEach(function (z) {
      var cx = centerFn(z);
      var a = cam.project(cx - halfWidth, 0, z), b = cam.project(cx + halfWidth, 0, z);
      left.push([a.x, a.y]); right.push([b.x, b.y]);
    });
    // draw far-to-near in segments so fog can vary along the strip
    for (var i = samples.length - 2; i >= 0; i--) {
      var dz = samples[i] - cam.g.z;
      sc.poly([left[i], right[i], right[i + 1], left[i + 1]], fogged(color, dz), alpha);
    }
  }

  function drawTerrain(sc, g, cam) {
    var rowH = 95, colW = 230;
    var zStart = Math.floor((g.z + 10) / rowH) * rowH;
    var rows = 26;
    for (var r = rows - 1; r >= 0; r--) {
      var z0 = zStart + r * rowH, z1 = z0 + rowH;
      var dz = z0 - g.z;
      for (var c = -7; c <= 7; c++) {
        var x0 = c * colW, x1 = x0 + colW;
        var hsh = hash(Math.floor(z0 / rowH) * 31 + c * 7);
        var col = FIELD_COLS[Math.floor(hsh * FIELD_COLS.length) % FIELD_COLS.length];
        var p = [
          cam.project(x0, 0, z0), cam.project(x1, 0, z0),
          cam.project(x1, 0, z1), cam.project(x0, 0, z1)
        ];
        sc.poly(p.map(function (q) { return [q.x, q.y]; }), fogged(col, dz), 1);
        // plough lines on near fields
        if (dz < 620 && hsh > 0.45 && x0 <= 230) {
          for (var k = 1; k <= 3; k++) {
            var lx = x0 + colW * k / 4;
            var a = cam.project(lx, 0, z0), b = cam.project(lx, 0, z1);
            sc.line([[a.x, a.y], [b.x, b.y]], shade(fogged(col, dz), 0.82), Math.max(1, a.s * 0.5), 0.5);
          }
        }
      }
    }

    // sea and sandy shore on the right, shoreline near x = 445
    groundStrip(sc, cam, function () { return 980; }, 540, '#1d5f7a', 1, g.z + 14, g.z + 2400, 95);
    groundStrip(sc, cam, function () { return 700; }, 260, '#256f8c', 0.55, g.z + 14, g.z + 2000, 95);
    groundStrip(sc, cam, function () { return 428; }, 17, '#c9b380', 1, g.z + 14, g.z + 2400, 95);
    // sea sparkle: short animated glints on the water
    for (var i = 0; i < 46; i++) {
      var gz = g.z + 120 + hash(i * 13 + Math.floor(g.z / 300)) * 1500;
      var gx = 470 + hash(i * 29) * 700;
      var gp = cam.project(gx, 0, gz);
      var gl = (14 + hash(i * 7) * 30) * gp.s * 0.4;
      var ga = 0.1 + 0.22 * Math.abs(Math.sin(g.animTime * 1.6 + i * 2.3));
      if (gp.dz > 60) sc.line([[gp.x - gl, gp.y], [gp.x + gl, gp.y]], '#bfe9ff', Math.max(1, gp.s * 0.35), ga);
    }

    // river with a bright centre thread, then the coast road
    groundStrip(sc, cam, riverX, 21, '#256d8f', 1, g.z + 14, g.z + 2300, 95);
    groundStrip(sc, cam, riverX, 11, '#4db3d9', 0.55, g.z + 14, g.z + 1900, 95);
    groundStrip(sc, cam, roadX, 8, '#3c414d', 1, g.z + 14, g.z + 2100, 95);
    for (var dz2 = 40; dz2 < 1500; dz2 += 46) {
      var rz = Math.floor((g.z + dz2) / 46) * 46;
      var ra = cam.project(roadX(rz), 0, rz), rb = cam.project(roadX(rz + 20), 0, rz + 20);
      sc.line([[ra.x, ra.y], [rb.x, rb.y]], '#f5e9c8', Math.max(1, ra.s * 0.45), 0.8);
    }
  }

  // ---------- town, trees, clouds (far-to-near billboards) ----------
  function drawScenery(sc, g, cam) {
    var items = [];
    var block = Math.floor(g.z / 1600);
    for (var b = block; b <= block + 1; b++) {
      for (var i = 0; i < 34; i++) {
        var hz = b * 1600 + hash(b * 101 + i * 17) * 1550;
        var side = hash(b * 57 + i * 3);
        var hx = side < 0.62 ? -430 + hash(i * 7 + b) * 250 : 90 + hash(i * 11 + b) * 230;
        if (Math.abs(hx - riverX(hz)) < 60 || Math.abs(hx - roadX(hz)) < 34) continue;
        items.push({ kind: 'house', x: hx, z: hz, seed: b * 100 + i });
      }
      for (var j = 0; j < 60; j++) {
        var tz = b * 1600 + hash(b * 211 + j * 23) * 1580;
        var tx = -560 + hash(j * 13 + b * 3) * 920;
        if (tx > 400 || Math.abs(tx - riverX(tz)) < 44 || Math.abs(tx - roadX(tz)) < 22) continue;
        items.push({ kind: 'tree', x: tx, z: tz, seed: b * 300 + j });
      }
    }
    for (var k = 0; k < 30; k++) {
      var cz = Math.floor(g.z / 2400) * 2400 + hash(k * 41) * 2400 + (k % 2) * 1200;
      items.push({
        kind: 'cloud', x: -700 + hash(k * 19) * 1400, z: cz,
        alt: 300 + hash(k * 23) * 240, seed: k
      });
    }
    items = items.filter(function (it) { var dz = it.z - g.z; return dz > 26 && dz < 2100; });
    items.sort(function (a, b2) { return b2.z - a.z; });

    items.forEach(function (it) {
      if (it.kind === 'tree') {
        var base = cam.project(it.x, 0, it.z);
        var th = (9 + hash(it.seed) * 7) * base.s, tw = th * 0.42;
        var col = fogged(hash(it.seed + 1) > 0.5 ? '#2c5c33' : '#38693a', base.dz);
        sc.poly([[base.x - tw, base.y], [base.x + tw, base.y], [base.x, base.y - th]], col, 1);
        sc.poly([[base.x - tw * 0.7, base.y - th * 0.42], [base.x + tw * 0.7, base.y - th * 0.42], [base.x, base.y - th * 1.18]], shade(col, 1.12), 1);
        if (base.s > 1.6) sc.line([[base.x, base.y], [base.x, base.y - th * 0.16]], '#4a3626', Math.max(1, base.s * 0.5), 1);
      } else if (it.kind === 'house') {
        var hw = 15 + hash(it.seed + 2) * 10, hh = 8 + hash(it.seed + 3) * 6;
        var bl = cam.project(it.x - hw / 2, 0, it.z), br = cam.project(it.x + hw / 2, 0, it.z);
        var tl = cam.project(it.x - hw / 2, hh, it.z), tr = cam.project(it.x + hw / 2, hh, it.z);
        var wall = fogged(['#e8dcc4', '#d9c8a8', '#cfd6dd', '#e5c9b0'][Math.floor(hash(it.seed + 4) * 4)], bl.dz);
        var roof = fogged(['#8a4a3a', '#6e3f4e', '#4e5a6e', '#7a5230'][Math.floor(hash(it.seed + 5) * 4)], bl.dz);
        sc.poly([[bl.x, bl.y], [br.x, br.y], [tr.x, tr.y], [tl.x, tl.y]], wall, 1);
        var peak = cam.project(it.x, hh + hw * 0.34, it.z);
        var eave = (br.x - bl.x) * 0.08;
        sc.poly([[tl.x - eave, tl.y], [tr.x + eave, tr.y], [peak.x, peak.y]], roof, 1);
        sc.line([[tl.x - eave, tl.y], [peak.x, peak.y], [tr.x + eave, tr.y]], shade(roof, 1.25), Math.max(1, bl.s * 0.3), 0.9);
        if (bl.s > 1.1) { // lit windows: dawn in the valley
          for (var wy = 0; wy < 2; wy++) for (var wx = 0; wx < 3; wx++) {
            if (hash(it.seed * 9 + wy * 3 + wx) < 0.45) continue;
            var px = lerp(bl.x, br.x, 0.2 + wx * 0.3), py = lerp(bl.y, tl.y, 0.3 + wy * 0.38);
            var ws = Math.max(1.4, bl.s * 1.1);
            sc.rrect(px - ws / 2, py - ws / 2, ws, ws * 1.25, 1, '#ffd98a', 0.95);
          }
        }
      } else { // cloud
        var cp = cam.project(it.x, it.alt, it.z);
        var cw = (70 + hash(it.seed + 6) * 95) * cp.s * 0.42;
        var warm = mix('#ffffff', '#ffc9a3', 0.35);
        var puffs = [[0, 0, 1], [-0.55, 0.14, 0.66], [0.55, 0.12, 0.72], [-0.25, -0.2, 0.6], [0.3, -0.16, 0.55]];
        puffs.forEach(function (pf) {
          sc.ellipse(cp.x + pf[0] * cw, cp.y + pf[1] * cw * 0.4 + cw * 0.07, cw * pf[2] * 0.6, cw * pf[2] * 0.3, '#7e8fc0', 0.1);
        });
        puffs.forEach(function (pf) {
          sc.ellipse(cp.x + pf[0] * cw, cp.y + pf[1] * cw * 0.4, cw * pf[2] * 0.6, cw * pf[2] * 0.3, warm, 0.2);
        });
      }
    });
  }

  // ---------- rings & runway ----------
  function drawRing(sc, g, cam, ring) {
    var p = cam.project(ring.x, ring.alt, ring.z);
    if (p.dz < 10 || p.dz > 2300) return;
    var r = ring.radius * p.s;
    var isNext = ring.index === g.nextRing && g.mode === 'flying';
    var pulse = isNext ? 0.5 + 0.5 * Math.sin(g.animTime * 4.2) : 0;
    var col = ring.state === 'passed' ? '#3dff8e'
      : ring.state === 'missed' ? '#ff5d5d'
      : isNext ? '#22e6ff' : '#2ba8c4';
    var baseAlpha = ring.state === 'pending' ? (isNext ? 1 : 0.62) : 0.5;
    var wMain = Math.max(2, r * 0.085);
    // beacon of light down to the ground for the active ring
    if (isNext && p.dz > 60) {
      var foot = cam.project(ring.x, 0, ring.z);
      sc.line([[p.x, p.y + r * 0.4], [foot.x, foot.y]], col, Math.max(2, r * 0.05), 0.16 + pulse * 0.12);
      sc.ellipse(foot.x, foot.y, r * 0.55, r * 0.13, col, 0.14 + pulse * 0.1);
    }
    sc.circle(p.x, p.y, r, col, 0.05 + pulse * 0.04);
    sc.circle(p.x, p.y, r, null, baseAlpha * 0.28, col, wMain * 3.1);
    sc.circle(p.x, p.y, r, null, baseAlpha * 0.55, col, wMain * 1.8);
    sc.circle(p.x, p.y, r, null, baseAlpha, col, wMain);
    sc.circle(p.x, p.y, r - wMain * 0.62, null, baseAlpha * 0.85, '#eafcff', Math.max(1, wMain * 0.32));
    // travelling highlight arc so the ring feels alive
    var a0 = g.animTime * 1.6 + ring.index;
    sc.line(arcPts(p.x, p.y, r, a0, a0 + 1.15, 14), '#ffffff', Math.max(1.5, wMain * 0.55), baseAlpha * 0.9);
    // four rim studs
    for (var i = 0; i < 4; i++) {
      var a = i * Math.PI / 2 + Math.PI / 4;
      sc.circle(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, clamp(wMain * 0.62, 2, 7), '#fff7d6', baseAlpha);
    }
    if (isNext && p.dz > 90) {
      var label = 'RING ' + (ring.index + 1) + '  ·  ' + Math.round(p.dz) + ' m';
      sc.glowText(p.x, p.y - r - 16, label, Math.max(13, Math.min(21, r * 0.16)), '#eafcff', '#0e5a74', { spacing: 1 });
    }
  }

  function drawRunway(sc, g, cam) {
    var z0 = COURSE.runwayZ, z1 = z0 + COURSE.runwayLength, hw = COURSE.runwayHalfWidth;
    if (z1 - g.z < 8 || z0 - g.z > 2600) return;
    // approach light gantry line before the threshold
    for (var az = z0 - 260; az < z0; az += 52) {
      var ap = cam.project(0, 0, az);
      if (ap.dz > 20) sc.circle(ap.x, ap.y, Math.max(1.6, ap.s * 0.8), '#ffe9a8', 0.55 + 0.4 * Math.sin(g.animTime * 5 - az * 0.05));
    }
    var c = [
      cam.project(-hw, 0, z0), cam.project(hw, 0, z0),
      cam.project(hw, 0, z1), cam.project(-hw, 0, z1)
    ];
    sc.poly(c.map(function (q) { return [q.x, q.y]; }), fogged('#2f333d', Math.max(0, z0 - g.z)), 1);
    // threshold piano keys
    for (var i = -3; i <= 3; i++) {
      var a = cam.project(i * 7.4 - 2, 0, z0 + 8), b = cam.project(i * 7.4 + 2, 0, z0 + 8);
      var a2 = cam.project(i * 7.4 - 2, 0, z0 + 52), b2 = cam.project(i * 7.4 + 2, 0, z0 + 52);
      if (a.dz > 10) sc.poly([[a.x, a.y], [b.x, b.y], [b2.x, b2.y], [a2.x, a2.y]], '#f2f4f6', 0.92);
    }
    // centreline dashes
    for (var dz = 80; dz < COURSE.runwayLength - 30; dz += 64) {
      var d1 = cam.project(-1.1, 0, z0 + dz), d2 = cam.project(1.1, 0, z0 + dz);
      var d3 = cam.project(1.1, 0, z0 + dz + 34), d4 = cam.project(-1.1, 0, z0 + dz + 34);
      if (d1.dz > 58) sc.poly([[d1.x, d1.y], [d2.x, d2.y], [d3.x, d3.y], [d4.x, d4.y]], '#f7e7b0', 0.9);
    }
    // edge lights + PAPI
    for (var ez = 0; ez <= COURSE.runwayLength; ez += 58) {
      [-hw - 2.5, hw + 2.5].forEach(function (ex) {
        var ep = cam.project(ex, 0, z0 + ez);
        if (ep.dz > 30) {
          sc.circle(ep.x, ep.y, clamp(ep.s * 1.5, 2.4, 11), '#ffd76b', 0.22);
          sc.circle(ep.x, ep.y, clamp(ep.s * 0.75, 1.3, 5.5), '#fff3c4', 0.95);
        }
      });
    }
    for (var pi = 0; pi < 4; pi++) {
      var pp = cam.project(-hw - 9 - pi * 3.4, 1.2, z0 + 120);
      if (pp.dz > 20) sc.circle(pp.x, pp.y, Math.max(1.8, pp.s), pi < 2 ? '#ff6b5e' : '#ffffff', 0.95);
    }
    if (g.nextRing >= g.rings.length && g.mode === 'flying' && z0 - g.z > 120) {
      var tp = cam.project(0, 26, z0);
      sc.glowText(tp.x, tp.y, 'LAND HERE  ·  ' + Math.round(z0 - g.z) + ' m', 19, '#ffe9a8', '#7a4d00', { spacing: 1 });
    }
  }

  // ---------- the aeroplane ----------
  function drawPlane(sc, g, cam) {
    var w = sc.w, h = sc.h, u = w / 1280;
    var px = clamp(w / 2 + (g.x - cam.camX) * 3 * u, w * 0.16, w * 0.84);
    var py = h * 0.615 - g.pitch * 30 * u + Math.sin(g.animTime * 2.1) * 3 * u;
    if (g.mode === 'won' || g.landed) py = h * 0.72;
    if (g.mode === 'title') py = h * 0.70;
    var bank = g.roll * 0.52;
    var S = u * (g.mode === 'title' ? 1.06 : 1);
    function L(x, y) { // local plane coords -> screen, banked
      var c = Math.cos(bank), s = Math.sin(bank);
      return [px + (x * c - y * s) * S, py + (x * s + y * c) * S];
    }
    function P(pts, fill, alpha) { sc.poly(pts.map(function (p) { return L(p[0], p[1]); }), fill, alpha); }
    function LN(pts, col, width, alpha) { sc.line(pts.map(function (p) { return L(p[0], p[1]); }), col, width * S, alpha); }

    // ground shadow
    var sh = cam.project(g.x, 0, g.z + 34);
    var shA = clamp(0.34 - g.alt * 0.00055, 0.04, 0.34);
    if (sh.y < h + 40) sc.ellipse(clamp(sh.x, -80, w + 80), Math.min(sh.y, h - 8), 120 * u * clamp(1 - g.alt / 900, 0.35, 1), 15 * u, '#10182e', shA);

    // wingtip contrails at speed
    if (g.speed > 62 && g.mode === 'flying') {
      [-1, 1].forEach(function (side) {
        var tip = L(side * 168, 14);
        var pts = [];
        for (var i = 0; i <= 8; i++) {
          var f = i / 8;
          pts.push([tip[0] - side * f * 26 * u + Math.sin(g.animTime * 3 + f * 5) * 4 * u,
                    tip[1] + f * (120 + g.speed) * u]);
        }
        sc.line(pts, '#eaf6ff', (5 - 0) * u, 0.16);
        sc.line(pts, '#ffffff', 2 * u, 0.22);
      });
    }

    var body = '#f4f1e8', bodyShade = '#cfd4dc', accent = '#0e7c9c', accent2 = '#7c4dff', tipCol = '#ff7a3c';

    // main wings (behind fuselage), swept with cream tips
    [-1, 1].forEach(function (side) {
      P([[side * 14, -16], [side * 118, 2], [side * 172, 12], [side * 174, 24], [side * 120, 26], [side * 16, 22]], body, 1);
      P([[side * 14, 10], [side * 120, 26], [side * 174, 24], [side * 174, 30], [side * 118, 34], [side * 16, 28]], bodyShade, 1);
      P([[side * 138, 7], [side * 172, 12], [side * 174, 24], [side * 140, 22]], tipCol, 1);
      P([[side * 30, -8], [side * 96, 5], [side * 97, 12], [side * 31, 2]], accent, 0.92);
      LN([[side * 62, 0], [side * 64, 25]], '#9aa3ae', 1.4, 0.8);   // aileron hinge
      LN([[side * 104, 6], [side * 106, 26]], '#9aa3ae', 1.4, 0.7);
    });
    // registration on the right wing
    var reg = L(96, 20);
    sc.text(reg[0], reg[1], 'ARF·19', 13 * S, '#33506b', { alpha: 0.85, spacing: 1 });

    // tailplane
    [-1, 1].forEach(function (side) {
      P([[side * 6, 52], [side * 58, 60], [side * 60, 70], [side * 8, 68]], body, 1);
      P([[side * 44, 57], [side * 58, 60], [side * 60, 70], [side * 45, 67]], tipCol, 1);
      LN([[side * 34, 56], [side * 35, 67]], '#9aa3ae', 1.3, 0.8);
    });

    // fuselage: tapered body, nose away from camera
    P([[-15, 66], [-19, 30], [-17, -6], [-12, -38], [-6, -62], [0, -70], [6, -62], [12, -38], [17, -6], [19, 30], [15, 66], [7, 74], [-7, 74]], body, 1);
    P([[0, -70], [6, -62], [12, -38], [17, -6], [19, 30], [15, 66], [7, 74], [0, 74]], bodyShade, 0.55);
    P([[-16, 18], [16, 18], [18, 34], [-18, 34]], accent, 0.95);       // cheatline band
    P([[-17, 36], [17, 36], [16, 44], [-16, 44]], accent2, 0.9);
    LN([[-13, -30], [-15, 14]], '#aab2bc', 1.4, 0.8);
    LN([[13, -30], [15, 14]], '#aab2bc', 1.4, 0.8);
    // exhaust stubs + cooling slots
    LN([[-11, -44], [-16, -36]], '#5b6470', 3, 0.9);
    LN([[11, -44], [16, -36]], '#5b6470', 3, 0.9);

    // vertical fin rising toward the camera, with rudder + stripe
    P([[-3.5, 72], [-3, 8], [0, -4], [3, 8], [3.5, 72]], accent, 1);
    P([[0, -4], [3, 8], [3.5, 72], [0, 72]], shade(accent, 0.78), 1);
    P([[-3.2, 30], [3.2, 30], [3.4, 42], [-3.4, 42]], tipCol, 1);
    LN([[0, 6], [0, 70]], '#0a5a72', 1.6, 0.9);
    var finTip = L(0, -2);
    var strobe = (g.animTime % 1.1) < 0.09;
    sc.circle(finTip[0], finTip[1], strobe ? 7 * S : 3 * S, '#ffffff', strobe ? 0.9 : 0.55);
    // antenna mast + wire
    LN([[0, -34], [0, -46]], '#39424e', 1.6, 0.9);
    LN([[0, -46], [0, 2]], '#39424e', 0.9, 0.45);

    // canopy glass with a dawn highlight
    var can = L(0, -22);
    sc.poly(ellipsePts(can[0], can[1], 14.5 * S, 27 * S, bank, 28), '#173a52', 1);
    sc.poly(ellipsePts(can[0] - 3 * S, can[1] - 5 * S, 10 * S, 20 * S, bank, 24), '#2e6b8f', 0.95);
    sc.poly(ellipsePts(can[0] - 5 * S, can[1] - 11 * S, 4.6 * S, 11 * S, bank + 0.25, 18), '#cfeeff', 0.75);
    LN([[-14, -22], [14, -22]], '#0f2c40', 2.2, 0.9);
    // pilot silhouette hint
    var head = L(0, -16);
    sc.circle(head[0], head[1], 5.4 * S, '#12222f', 0.85);

    // propeller blur disc + spinner at the nose
    var nose = L(0, -66);
    sc.poly(ellipsePts(nose[0], nose[1], 88 * S, 13 * S, bank, 36), '#dfe9f2', 0.13);
    sc.line(ellipsePts(nose[0], nose[1], 88 * S, 13 * S, bank, 36).concat([ellipsePts(nose[0], nose[1], 88 * S, 13 * S, bank, 36)[0]]), '#eef6fc', 1.6 * S, 0.35);
    var bladeA = g.animTime * 42;
    [-1, 1].forEach(function (side) {
      var bx = Math.cos(bladeA) * side * 80, by = Math.sin(bladeA) * side * 11;
      LN([[0, -66], [bx, -66 + by]], '#2c3540', 5, 0.28);
    });
    P([[-6, -58], [6, -58], [0, -76]], tipCol, 1);
    sc.circle(nose[0], nose[1] - 4 * S, 4 * S, '#fff2df', 0.95);

    // landing gear comes down low or on the strip
    if (g.alt < 70 || g.landed) {
      [-1, 1].forEach(function (side) {
        LN([[side * 26, 30], [side * 34, 58]], '#39424e', 4, 1);
        var wh = L(side * 35, 64);
        sc.ellipse(wh[0], wh[1], 7 * S, 10 * S, '#1c2129', 1);
        sc.ellipse(wh[0], wh[1], 3 * S, 4.6 * S, '#8b95a1', 1);
      });
      LN([[0, -52], [0, -34]], '#39424e', 3.4, 1);
      var nw = L(0, -30);
      sc.ellipse(nw[0], nw[1], 4.6 * S, 7 * S, '#1c2129', 1);
    }

    // navigation lights: red left, green right, both glowing
    var nl = L(-172, 18), nr = L(172, 18);
    sc.circle(nl[0], nl[1], 9 * S, '#ff4d4d', 0.25); sc.circle(nl[0], nl[1], 3.6 * S, '#ff6b6b', 1);
    sc.circle(nr[0], nr[1], 9 * S, '#3dff8e', 0.25); sc.circle(nr[0], nr[1], 3.6 * S, '#5cff9d', 1);
    return { x: px, y: py, u: u };
  }

  function drawParticlesAndPopups(sc, g, cam) {
    (g.particles || []).forEach(function (pt) {
      var p = cam.project(pt.x, pt.alt, pt.z);
      if (p.dz < 8) return;
      var life = 1 - (g.time - pt.born) / pt.life;
      if (life <= 0) return;
      sc.circle(p.x, p.y, clamp(pt.size * p.s * 0.16, 1.2, 9 * (sc.w / 1280)), pt.color, clamp(life, 0, 1) * 0.9);
    });
    (g.popups || []).forEach(function (pp) {
      var age = g.time - pp.born;
      var p = cam.project(pp.x, pp.alt + age * 14, pp.z);
      if (p.dz < 10) return;
      var a = clamp(1.15 - age / 2, 0, 1);
      sc.glowText(p.x, p.y, pp.text, 34 * (sc.w / 1280), pp.kind === 'miss' ? '#ffb3b3' : '#d6ffe2',
        pp.kind === 'miss' ? '#7a1010' : '#0c6b34', { alpha: a, spacing: 1 });
    });
  }

  // ---------- HUD ----------
  function panel(sc, x, y, w, h, alpha) {
    sc.rrect(x, y, w, h, 12, '#0a1626', alpha == null ? 0.58 : alpha, '#37e0ff', 1.2);
    sc.rrect(x + 3, y + 3, w - 6, h - 6, 9, null, 0.35, '#37e0ff', 0.8);
  }
  function fmtTime(sec) {
    var m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function drawGauge(sc, cx, cy, r, label, valueText, frac, tickLabels, danger) {
    sc.circle(cx, cy, r + 7, '#37e0ff', 0.14);
    sc.circle(cx, cy, r, '#0a1626', 0.82, danger ? '#ff6b5e' : '#37e0ff', 1.6);
    sc.circle(cx, cy, r - 6, null, 0.4, '#37e0ff', 0.8);
    var a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
    for (var i = 0; i <= 10; i++) {
      var a = a0 + (a1 - a0) * i / 10;
      var inner = i % 5 === 0 ? r - 15 : r - 10;
      sc.line([[cx + Math.cos(a) * inner, cy + Math.sin(a) * inner],
               [cx + Math.cos(a) * (r - 5), cy + Math.sin(a) * (r - 5)]],
              i >= 9 ? '#ffb36b' : '#bfe9ff', i % 5 === 0 ? 2.2 : 1.2, 0.9);
    }
    tickLabels.forEach(function (tl) {
      var a = a0 + (a1 - a0) * tl[1];
      sc.text(cx + Math.cos(a) * (r - 27), cy + Math.sin(a) * (r - 27) + 4, tl[0], 11, '#9fd8f2', {});
    });
    var na = a0 + (a1 - a0) * clamp(frac, 0, 1);
    sc.line([[cx - Math.cos(na) * 8, cy - Math.sin(na) * 8],
             [cx + Math.cos(na) * (r - 13), cy + Math.sin(na) * (r - 13)]],
            danger ? '#ff8a7a' : '#ffd76b', 3, 1);
    sc.circle(cx, cy, 5, '#eafcff', 1);
    sc.text(cx, cy + r * 0.68, valueText, 15, '#ffffff', { spacing: 0.5 });
    sc.text(cx, cy + r * 0.68 + 12, label, 8.5, '#7fc7e8', { spacing: 2 });
  }

  function drawHUD(sc, g, cam) {
    var w = sc.w, h = sc.h, u = w / 1280;
    var obj = Logic.currentObjective(g);

    // compass tape, top centre
    var cw = 430 * u, cx0 = w / 2 - cw / 2, cy0 = 16 * u;
    panel(sc, cx0, cy0, cw, 46 * u, 0.5);
    var pxPerDeg = cw / 90;
    for (var d = -45; d <= 45; d += 5) {
      var hd = ((Math.round(g.heading / 5) * 5 + d) % 360 + 360) % 360;
      var x = w / 2 + (hd - g.heading > 180 ? hd - g.heading - 360 : hd - g.heading < -180 ? hd - g.heading + 360 : hd - g.heading) * pxPerDeg;
      if (x < cx0 + 8 || x > cx0 + cw - 8) continue;
      var major = hd % 45 === 0;
      if (!major && hd % 30 === 0 && x > cx0 + 20 && x < cx0 + cw - 20) {
        sc.text(x, cy0 + 36 * u, String(hd / 10), 10.5 * u, '#8fc3de', {});
      }
      sc.line([[x, cy0 + 8 * u], [x, cy0 + (major ? 20 : 14) * u]], '#bfe9ff', major ? 2 : 1, 0.85);
      if (major) {
        var names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
        sc.text(x, cy0 + 36 * u, names[hd] || String(hd / 10), 13 * u, hd === 0 ? '#ffd76b' : '#eafcff', {});
      }
    }
    sc.poly([[w / 2 - 7 * u, cy0 + 2], [w / 2 + 7 * u, cy0 + 2], [w / 2, cy0 + 12 * u]], '#ffd76b', 1);
    sc.text(w / 2, cy0 - 2, '', 1, '#ffffff', {});

    // objective card, top left
    panel(sc, 18 * u, 16 * u, 252 * u, 74 * u, 0.55);
    var dist = Math.max(0, Math.round(obj.z - g.z));
    sc.text(34 * u, 42 * u, obj.kind === 'ring' ? 'NEXT RING ' + (obj.ring.index + 1) + ' / ' + COURSE.ringCount : 'LAND ON THE STRIP',
      15 * u, '#eafcff', { align: 'left', spacing: 1 });
    sc.text(34 * u, 68 * u, dist >= 1000 ? (dist / 1000).toFixed(2) + ' km' : dist + ' m',
      21 * u, '#ffd76b', { align: 'left' });
    // steering chevron toward the objective
    var dx = clamp((obj.x - g.x) / 220, -1, 1), da = clamp((obj.alt - g.alt) / 220, -1, 1);
    var chx = 228 * u, chy = 53 * u, ang = Math.atan2(-da, dx || 0.0001);
    if (Math.abs(dx) < 0.08 && Math.abs(da) < 0.08) {
      sc.circle(chx, chy, 9 * u, null, 0.9, '#3dff8e', 2.4 * u);
      sc.circle(chx, chy, 2.6 * u, '#3dff8e', 1);
    } else {
      var tip = [chx + Math.cos(ang) * 15 * u, chy + Math.sin(ang) * 15 * u];
      var l = [chx + Math.cos(ang + 2.5) * 10 * u, chy + Math.sin(ang + 2.5) * 10 * u];
      var r2 = [chx + Math.cos(ang - 2.5) * 10 * u, chy + Math.sin(ang - 2.5) * 10 * u];
      sc.poly([tip, l, r2], '#22e6ff', 0.95);
    }

    // score card, top right
    panel(sc, w - 270 * u, 16 * u, 252 * u, 74 * u, 0.55);
    sc.text(w - 36 * u, 42 * u, 'SCORE', 12 * u, '#7fc7e8', { align: 'right', spacing: 3 });
    sc.text(w - 36 * u, 72 * u, String(g.score), 27 * u, '#ffffff', { align: 'right' });
    sc.text(w - 150 * u, 42 * u, fmtTime(g.time), 15 * u, '#bfe9ff', { align: 'right' });
    sc.text(w - 150 * u, 66 * u, 'BEST ' + Math.max(g.bestScore, g.score), 11.5 * u, '#7fc7e8', { align: 'right', spacing: 1 });

    // gauges, bottom left
    var gy = h - 96 * u;
    drawGauge(sc, 92 * u, gy, 62 * u, 'KM/H', String(Math.round(g.speed * 3.6)),
      (g.speed * 3.6) / 400, [['0', 0], ['100', 0.25], ['200', 0.5], ['300', 0.75], ['400', 1]], g.speed < 30);
    drawGauge(sc, 232 * u, gy, 62 * u, 'ALT · M', String(Math.round(g.alt)),
      g.alt / 650, [['0', 0], ['2', 0.31], ['4', 0.62], ['6', 0.92]], g.alt < 45 && g.nextRing < g.rings.length);
    // artificial horizon mini
    var hx = 342 * u, hy = gy, hr = 40 * u;
    sc.circle(hx, hy, hr + 5, '#37e0ff', 0.12);
    sc.circle(hx, hy, hr, '#123a5e', 0.85, '#37e0ff', 1.4);
    var tilt = -g.roll * 0.52, pitchOff = clamp(g.pitch, -1, 1) * 12 * u;
    var dirx = Math.cos(tilt), diry = Math.sin(tilt);
    var ccx = hx - diry * pitchOff, ccy = hy + dirx * pitchOff;
    var chord = Math.sqrt(Math.max(1, (hr - 3) * (hr - 3) - pitchOff * pitchOff));
    var horizonPts = [[ccx - dirx * chord, ccy - diry * chord], [ccx + dirx * chord, ccy + diry * chord]];
    var aStart = Math.atan2(horizonPts[1][1] - hy, horizonPts[1][0] - hx);
    var aEnd = Math.atan2(horizonPts[0][1] - hy, horizonPts[0][0] - hx);
    if (aEnd < aStart) aEnd += Math.PI * 2;
    horizonPts = horizonPts.concat(arcPts(hx, hy, hr - 3, aStart, aEnd, 20));
    sc.poly(horizonPts, '#7a5a38', 0.92);
    sc.line([horizonPts[0], horizonPts[1]], '#eafcff', 1.6 * u, 0.9);
    sc.line([[hx - 20 * u, hy], [hx - 7 * u, hy], [hx, hy + 5 * u], [hx + 7 * u, hy], [hx + 20 * u, hy]], '#ffd76b', 2.6 * u, 1);
    sc.text(hx, hy + hr + 16 * u, 'ATTITUDE', 9.5 * u, '#7fc7e8', { spacing: 2 });

    // throttle / fuel / rings, bottom right
    var bx = w - 288 * u, by = h - 158 * u;
    panel(sc, bx, by, 270 * u, 140 * u, 0.55);
    function bar(y, label, frac, col, blink) {
      sc.text(bx + 18 * u, y + 4 * u, label, 11 * u, '#7fc7e8', { align: 'left', spacing: 2 });
      sc.rrect(bx + 92 * u, y - 7 * u, 158 * u, 13 * u, 6 * u, '#12283f', 0.9, '#2b5a78', 1);
      if (frac > 0.01) sc.rrect(bx + 94 * u, y - 5 * u, 154 * u * clamp(frac, 0, 1), 9 * u, 4 * u, col, blink ? (0.45 + 0.55 * Math.abs(Math.sin(g.animTime * 6))) : 0.95);
    }
    bar(by + 30 * u, 'THROTTLE', g.throttle, '#22e6ff', false);
    bar(by + 58 * u, 'FUEL', g.fuel / COURSE.fuelCapacity, g.fuel < 22 ? '#ff6b5e' : '#3dff8e', g.fuel < 22);
    sc.text(bx + 18 * u, by + 92 * u, 'RINGS', 11 * u, '#7fc7e8', { align: 'left', spacing: 2 });
    g.rings.forEach(function (ring, i) {
      var px2 = bx + (102 + i * 19) * u, py2 = by + 88 * u;
      var col = ring.state === 'passed' ? '#3dff8e' : ring.state === 'missed' ? '#ff6b5e'
        : i === g.nextRing ? '#22e6ff' : '#33506b';
      sc.circle(px2, py2, 7 * u, col, i === g.nextRing ? 0.55 + 0.45 * Math.sin(g.animTime * 4.2) : 0.95);
      sc.circle(px2, py2, 7 * u, null, 0.8, '#bfe9ff', 1);
    });
    sc.text(bx + 18 * u, by + 122 * u,
      'WIND ' + (Math.sin(g.z * 0.0016 + 1.7) >= 0 ? 'E' : 'W') + ' ' + Math.abs(Math.sin(g.z * 0.0016 + 1.7) * 3.2).toFixed(1) + ' m/s',
      11.5 * u, '#9fd8f2', { align: 'left', spacing: 1 });
    sc.text(bx + 252 * u, by + 122 * u, 'V/S ' + ((g.verticalSpeed || 0) >= 0 ? '+' : '') + (g.verticalSpeed || 0).toFixed(1),
      11.5 * u, '#9fd8f2', { align: 'right' });

    // centre flight-path marker
    var mx = w / 2, my = h * 0.5;
    sc.circle(mx, my, 13 * u, null, 0.55, '#eafcff', 1.6 * u);
    sc.line([[mx - 26 * u, my], [mx - 14 * u, my]], '#eafcff', 1.8 * u, 0.55);
    sc.line([[mx + 14 * u, my], [mx + 26 * u, my]], '#eafcff', 1.8 * u, 0.55);
    sc.circle(mx, my, 1.8 * u, '#ffd76b', 0.9);

    // off-screen objective arrow
    if (obj.z - g.z > 40) {
      var op = cam.project(obj.x, obj.alt, obj.z);
      if (op.x < 60 || op.x > w - 60 || op.y < 90 || op.y > h - 90) {
        var ax = clamp(op.x, 64 * u, w - 64 * u), ay = clamp(op.y, 110 * u, h - 110 * u);
        var aa = Math.atan2(op.y - h / 2, op.x - w / 2);
        var pts = [[ax + Math.cos(aa) * 22 * u, ay + Math.sin(aa) * 22 * u],
                   [ax + Math.cos(aa + 2.6) * 15 * u, ay + Math.sin(aa + 2.6) * 15 * u],
                   [ax + Math.cos(aa - 2.6) * 15 * u, ay + Math.sin(aa - 2.6) * 15 * u]];
        sc.poly(pts, '#ffd76b', 0.9);
      }
    }

    // banner message
    if (g.message && g.time < g.messageUntil) {
      var remain = g.messageUntil - g.time;
      var a2 = clamp(Math.min(remain, 0.4) / 0.4, 0, 1);
      sc.glowText(w / 2, h * 0.21, g.message, 27 * u, '#ffffff', '#0e5a74', { alpha: a2, spacing: 2 });
    }
    if (g.fuel > 0 && g.fuel < 14 && Math.sin(g.animTime * 6) > 0) {
      sc.glowText(w / 2, h * 0.27, 'LOW FUEL', 20 * u, '#ffb3a3', '#7a1a08', { spacing: 4 });
    }

    // controls hint
    sc.text(w / 2, h - 14 * u,
      'W/S pitch · A/D bank · SHIFT/CTRL throttle · SPACE boost · mouse steers · P pause · R restart · M mute',
      12.5 * u, '#cfe6f5', { alpha: 0.62, weight: 500 });
  }

  // ---------- screens ----------
  function controlsBlock(sc, x, y, u, align) {
    var rows = [
      ['W / S', 'climb / descend (arrow keys too)'],
      ['A / D', 'bank left / right (arrow keys too)'],
      ['SHIFT / CTRL', 'throttle up / down'],
      ['SPACE', 'boost (burns fuel)'],
      ['MOUSE', 'steer · wheel = throttle'],
      ['P · R · M', 'pause · restart · mute']
    ];
    rows.forEach(function (row, i) {
      sc.text(x, y + i * 27 * u, row[0], 15 * u, '#ffd76b', { align: align || 'left', spacing: 0.5 });
      sc.text(x + 218 * u, y + i * 27 * u, row[1], 15 * u, '#e6f3fb', { align: 'left', weight: 500 });
    });
  }

  function drawTitle(sc, g) {
    var w = sc.w, h = sc.h, u = w / 1280;
    sc.grad(0, 0, w, h * 0.62, [[0, '#050a1e'], [1, '#050a1e']], 'v');
    sc.list[sc.list.length - 1].alpha = 0.34;
    sc.glowText(w / 2, h * 0.155, 'AURORA', 92 * u, '#ffffff', '#0e7c9c', { spacing: 14 * u });
    sc.glowText(w / 2, h * 0.255, 'RING FLIGHT', 92 * u, '#b8f4ff', '#7c4dff', { spacing: 10 * u });
    sc.line([[w / 2 - 300 * u, h * 0.305], [w / 2 + 300 * u, h * 0.305]], '#37e0ff', 2, 0.7);
    sc.circle(w / 2, h * 0.305, 5 * u, '#ffd76b', 1);
    sc.text(w / 2, h * 0.35, 'Thread eight aurora rings over the valley, then grease the landing before the fuel runs dry.',
      17.5 * u, '#e6f3fb', { weight: 500 });
    var pw = 640 * u, px = w / 2 - pw / 2, py = h * 0.395;
    panel(sc, px, py, pw, 218 * u, 0.62);
    controlsBlock(sc, px + 56 * u, py + 44 * u, u);
    if (Math.sin(g.animTime * 3.4) > -0.25) {
      sc.glowText(w / 2, h * 0.845, 'PRESS ENTER OR CLICK TO FLY', 26 * u, '#ffffff', '#0c6b34', { spacing: 3 });
    }
    if (g.bestScore > 0) sc.text(w / 2, h * 0.89, 'BEST SCORE  ' + g.bestScore, 15 * u, '#ffd76b', { spacing: 2 });
    sc.text(w / 2, h - 18 * u, 'Centre hits pay up to 200 · landing pays 250 · leftover fuel and time convert to bonus',
      13 * u, '#cfe6f5', { alpha: 0.7, weight: 500 });
  }

  function statsRows(sc, g, x, y, u) {
    var rows = [
      ['Rings threaded', g.ringsPassed + ' / ' + COURSE.ringCount],
      ['Flight time', fmtTime(g.time)],
      ['Fuel remaining', Math.round(g.fuel) + ' %'],
      ['Touchdown speed', g.landed ? Math.round(g.touchdownSpeed * 3.6) + ' km/h' : '—']
    ];
    if (g.mode === 'won') {
      rows.push(['Fuel bonus', '+' + (g.fuelBonus || 0)]);
      rows.push(['Time bonus', '+' + (g.timeBonus || 0)]);
    }
    rows.forEach(function (row, i) {
      sc.text(x, y + i * 34 * u, row[0], 16 * u, '#9fd8f2', { align: 'left', weight: 500 });
      sc.text(x + 300 * u, y + i * 34 * u, row[1], 17 * u, '#ffffff', { align: 'right' });
    });
    return rows.length;
  }

  function drawEnd(sc, g) {
    var w = sc.w, h = sc.h, u = w / 1280;
    var won = g.mode === 'won';
    sc.rrect(0, 0, w, h, 0, '#050a1e', won ? 0.18 : 0.42);
    if (won) { // deterministic confetti over the strip
      for (var i = 0; i < 90; i++) {
        var fx = hash(i * 3 + 1) * w;
        var fy = ((hash(i * 7 + 2) * h + g.animTime * (26 + hash(i) * 40)) % (h * 0.72));
        var cols = ['#22e6ff', '#3dff8e', '#ffd76b', '#a78bfa', '#ff7a3c'];
        var s = (4 + hash(i * 11) * 6) * u, rot = g.animTime * 2 + i;
        var pts = [[-s, -s * 0.4], [s, -s * 0.4], [s, s * 0.4], [-s, s * 0.4]];
        sc.poly(rotPts(pts.map(function (p) { return [p[0] + fx, p[1] + fy]; }), fx, fy, rot), cols[i % cols.length], 0.85);
      }
    }
    var pw = 560 * u, px = w / 2 - pw / 2, py = h * 0.105;
    panel(sc, px, py, pw, (won ? 430 : 378) * u, 0.78);
    sc.glowText(px + 56 * u, py + 66 * u, won ? 'FLIGHT COMPLETE' : 'FLIGHT OVER', 42 * u,
      '#ffffff', won ? '#0c6b34' : '#7a1a08', { spacing: 2, align: 'left' });
    sc.text(px + 58 * u, py + 102 * u, g.endReason, 16 * u, '#e6f3fb', { weight: 500, align: 'left' });
    var n = statsRows(sc, g, px + 84 * u, py + 152 * u, u);
    var sy = py + (152 + n * 34 + 26) * u;
    sc.line([[px + 60 * u, sy - 26 * u], [px + pw - 60 * u, sy - 26 * u]], '#37e0ff', 1.2, 0.6);
    sc.text(px + 84 * u, sy + 12 * u, 'FINAL SCORE', 15 * u, '#7fc7e8', { align: 'left', spacing: 3 });
    sc.text(px + pw - 84 * u, sy + 16 * u, String(g.score), 36 * u, '#ffd76b', { align: 'right' });
    if (won) {
      sc.circle(px + pw - 72 * u, py + 58 * u, 29 * u, '#ffd76b', 0.14);
      sc.circle(px + pw - 72 * u, py + 58 * u, 29 * u, null, 0.95, '#ffd76b', 2.4 * u);
      sc.glowText(px + pw - 72 * u, py + 72 * u, g.grade, 38 * u, '#ffd76b', '#7a4d00', {});
    }
    if (Math.sin(g.animTime * 3.4) > -0.25) {
      sc.glowText(w / 2, h - 30 * u, 'PRESS ENTER TO FLY AGAIN', 22 * u, '#ffffff', '#0e5a74', { spacing: 3 });
    }
  }

  function drawPaused(sc, g) {
    var w = sc.w, h = sc.h, u = w / 1280;
    sc.rrect(0, 0, w, h, 0, '#050a1e', 0.55);
    sc.glowText(w / 2, h * 0.3, 'PAUSED', 58 * u, '#ffffff', '#0e5a74', { spacing: 10 * u });
    var pw = 640 * u, px = w / 2 - pw / 2, py = h * 0.38;
    panel(sc, px, py, pw, 218 * u, 0.7);
    controlsBlock(sc, px + 56 * u, py + 44 * u, u);
    sc.text(w / 2, py + 262 * u, 'P or ESC to resume', 17 * u, '#e6f3fb', { weight: 500 });
  }

  // ---------- assemble ----------
  function buildScene(g, w, h) {
    var sc = new Scene(w, h);
    var cam = makeCamera(g, w, h);
    drawSky(sc, g, cam);
    drawMountains(sc, g, cam);
    drawTerrain(sc, g, cam);
    drawRunway(sc, g, cam);
    drawScenery(sc, g, cam);
    // rings far-to-near so the closest ring wins overlaps
    g.rings.slice().sort(function (a, b) { return b.z - a.z; })
      .forEach(function (ring) { drawRing(sc, g, cam, ring); });
    drawPlane(sc, g, cam);
    drawParticlesAndPopups(sc, g, cam);
    // gentle vignette
    sc.rrect(0, 0, w, h, 0, null, 0.1, '#050a1e', Math.max(14, h * 0.035));
    if (g.mode === 'title') drawTitle(sc, g);
    else if (g.mode === 'won' || g.mode === 'lost') drawEnd(sc, g);
    else {
      drawHUD(sc, g, cam);
      if (g.mode === 'paused') drawPaused(sc, g);
    }
    return sc.list;
  }

  var api = { buildScene: buildScene };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ARFScene = api;
})(typeof window !== 'undefined' ? window : globalThis);
