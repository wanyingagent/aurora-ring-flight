// Aurora Ring Flight - all sound is synthesized with WebAudio.
// No audio files, no network: engine hum, wind, chimes and thuds.
(function (global) {
  'use strict';

  function createAudio() {
    var ctx = null, master = null, engineOsc = null, engineOsc2 = null,
      engineGain = null, windGain = null, muted = false, started = false;

    function ensure() {
      if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return true; }
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.9;
      master.connect(ctx.destination);
      return true;
    }

    function startEngine() {
      if (!ensure() || started) return;
      started = true;
      // Two detuned saws through a lowpass read as a small prop engine.
      var filter = ctx.createBiquadFilter();
      filter.type = 'lowpass'; filter.frequency.value = 420; filter.Q.value = 2;
      engineGain = ctx.createGain(); engineGain.gain.value = 0.0;
      engineOsc = ctx.createOscillator(); engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 62;
      engineOsc2 = ctx.createOscillator(); engineOsc2.type = 'square'; engineOsc2.frequency.value = 31;
      var g2 = ctx.createGain(); g2.gain.value = 0.5;
      engineOsc.connect(filter); engineOsc2.connect(g2); g2.connect(filter);
      filter.connect(engineGain); engineGain.connect(master);
      engineOsc.start(); engineOsc2.start();
      // Looping filtered noise for slipstream wind.
      var len = ctx.sampleRate * 2;
      var buffer = ctx.createBuffer(1, len, ctx.sampleRate);
      var data = buffer.getChannelData(0);
      for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      var noise = ctx.createBufferSource(); noise.buffer = buffer; noise.loop = true;
      var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.6;
      windGain = ctx.createGain(); windGain.gain.value = 0.0;
      noise.connect(bp); bp.connect(windGain); windGain.connect(master);
      noise.start();
    }

    function updateEngine(throttle, speed, flying) {
      if (!ctx || !started) return;
      var t = ctx.currentTime;
      var rpm = flying ? 52 + throttle * 58 : 40;
      engineOsc.frequency.setTargetAtTime(rpm, t, 0.12);
      engineOsc2.frequency.setTargetAtTime(rpm / 2, t, 0.12);
      engineGain.gain.setTargetAtTime(flying ? 0.035 + throttle * 0.05 : 0.012, t, 0.2);
      windGain.gain.setTargetAtTime(flying ? Math.min(0.09, speed / 1400) : 0.008, t, 0.25);
    }

    function tone(freq, dur, type, vol, when, slideTo) {
      if (!ensure()) return;
      var t = ctx.currentTime + (when || 0);
      var osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = type || 'sine'; osc.frequency.setValueAtTime(freq, t);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(vol || 0.16, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain); gain.connect(master);
      osc.start(t); osc.stop(t + dur + 0.05);
    }

    function noiseBurst(dur, vol, freq) {
      if (!ensure()) return;
      var t = ctx.currentTime;
      var len = Math.floor(ctx.sampleRate * dur);
      var buffer = ctx.createBuffer(1, len, ctx.sampleRate);
      var data = buffer.getChannelData(0);
      for (var i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      var src = ctx.createBufferSource(); src.buffer = buffer;
      var lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = freq || 500;
      var gain = ctx.createGain(); gain.gain.value = vol || 0.3;
      src.connect(lp); lp.connect(gain); gain.connect(master);
      src.start(t);
    }

    return {
      unlock: function () { ensure(); startEngine(); },
      update: updateEngine,
      toggleMute: function () {
        muted = !muted;
        if (master) master.gain.value = muted ? 0 : 0.9;
        return muted;
      },
      isMuted: function () { return muted; },
      ring: function (accuracy) {
        var base = 660 + accuracy * 440;
        tone(base, 0.34, 'sine', 0.18);
        tone(base * 1.5, 0.42, 'sine', 0.12, 0.07);
        if (accuracy > 0.82) tone(base * 2, 0.5, 'triangle', 0.12, 0.14);
      },
      ringMissed: function () { tone(220, 0.3, 'triangle', 0.12, 0, 165); },
      fuelEmpty: function () { tone(880, 0.16, 'square', 0.06); tone(880, 0.16, 'square', 0.06, 0.22); },
      touchdown: function () { noiseBurst(0.28, 0.22, 700); tone(196, 0.4, 'sine', 0.14, 0.05); },
      crash: function () { noiseBurst(0.7, 0.42, 380); tone(90, 0.7, 'sine', 0.3, 0, 42); },
      win: function () {
        [523, 659, 784, 1046].forEach(function (f, i) { tone(f, 0.55, 'triangle', 0.16, i * 0.13); });
      },
      lose: function () {
        [392, 330, 262].forEach(function (f, i) { tone(f, 0.5, 'triangle', 0.13, i * 0.16); });
      },
      click: function () { tone(740, 0.08, 'sine', 0.08); }
    };
  }

  global.ARFAudio = { createAudio: createAudio };
})(typeof window !== 'undefined' ? window : globalThis);
