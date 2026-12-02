// Suspense sound for the shared screen. Everything is synthesized with the
// Web Audio API: no audio files, nothing to license.
window.ItanSound = (() => {
  let ctx = null;
  let master = null;
  let echo = null;
  let enabled = false;

  function setup() {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 0.8;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 8;
    master.connect(limiter).connect(ctx.destination);

    // A short feedback echo gives stings some room to ring out.
    echo = ctx.createDelay(1);
    echo.delayTime.value = 0.23;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.32;
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 2200;
    echo.connect(tone).connect(feedback).connect(echo);
    tone.connect(master);
  }

  function now() { return ctx.currentTime; }

  function envelope(param, start, peak, attack, decay, floor = 0.0001) {
    param.cancelScheduledValues(start);
    param.setValueAtTime(floor, start);
    param.exponentialRampToValueAtTime(peak, start + attack);
    param.exponentialRampToValueAtTime(floor, start + attack + decay);
  }

  function voice({ type = "sine", freq = 440, to = null, at = 0, attack = 0.005, decay = 0.3, gain = 0.3,
                   filter = null, wet = 0 }) {
    const t = now() + at;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, t + attack + decay);
    const amp = ctx.createGain();
    envelope(amp.gain, t, gain, attack, decay);
    let node = osc;
    if (filter) {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = filter;
      node = node.connect(f);
    }
    node.connect(amp).connect(master);
    if (wet) {
      const send = ctx.createGain();
      send.gain.value = wet;
      amp.connect(send).connect(echo);
    }
    osc.start(t);
    osc.stop(t + attack + decay + 0.05);
  }

  let noiseBuffer = null;
  function noise({ at = 0, attack = 0.002, decay = 0.2, gain = 0.3, type = "bandpass", freq = 1200, q = 0.8, sweepTo = null, wet = 0 }) {
    if (!noiseBuffer) {
      noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    const t = now() + at;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + attack + decay);
    const amp = ctx.createGain();
    envelope(amp.gain, t, gain, attack, decay);
    src.connect(f).connect(amp).connect(master);
    if (wet) {
      const send = ctx.createGain();
      send.gain.value = wet;
      amp.connect(send).connect(echo);
    }
    src.start(t, Math.random());
    src.stop(t + attack + decay + 0.05);
  }

  const play = fn => (...args) => { if (enabled && ctx) fn(...args); };

  return {
    get enabled() { return enabled; },
    async enable() {
      setup();
      if (ctx.state === "suspended") await ctx.resume();
      enabled = true;
    },
    disable() { enabled = false; },

    // Lub-dub. Intensity 0..1 makes it louder and adds a high tick near zero.
    heartbeat: play(intensity => {
      const g = 0.35 + intensity * 0.5;
      voice({ type: "sine", freq: 70, to: 38, decay: 0.16, gain: g });
      voice({ type: "sine", freq: 58, to: 34, at: 0.2, decay: 0.2, gain: g * 0.7 });
      if (intensity > 0.6) noise({ type: "highpass", freq: 5000, decay: 0.03, gain: 0.08 + intensity * 0.08 });
    }),

    // A new round: low boom with a rising whoosh.
    roundStart: play(() => {
      noise({ type: "bandpass", freq: 300, sweepTo: 4000, attack: 0.6, decay: 0.15, gain: 0.18 });
      voice({ type: "sine", freq: 90, to: 30, at: 0.7, decay: 1.2, gain: 0.7 });
      voice({ type: "triangle", freq: 220, at: 0.7, decay: 0.9, gain: 0.12, wet: 0.4 });
    }),

    // Voting opens: two gavel knocks.
    voteStart: play(() => {
      [0, 0.28].forEach(at => {
        noise({ at, type: "bandpass", freq: 900, q: 3, decay: 0.09, gain: 0.5 });
        voice({ at, type: "sine", freq: 160, to: 80, decay: 0.12, gain: 0.5 });
      });
    }),

    // Rumor events.
    sting: play(kind => {
      if (kind === "Yellow") {
        // Two rising stabs: "ooh".
        voice({ type: "square", freq: 330, decay: 0.18, gain: 0.12, filter: 1800, wet: 0.5 });
        voice({ type: "square", freq: 494, at: 0.14, decay: 0.35, gain: 0.12, filter: 2200, wet: 0.5 });
        noise({ type: "highpass", freq: 6000, decay: 0.25, gain: 0.06 });
      } else if (kind === "Red") {
        // Heavy minor brass hit.
        [110, 130.8, 164.8, 220].forEach((f, i) => {
          voice({ type: "sawtooth", freq: f * (1 + (i % 2 ? 0.004 : -0.004)), attack: 0.02, decay: 1.4, gain: 0.12, filter: 1200, wet: 0.5 });
        });
        voice({ type: "sine", freq: 80, to: 32, decay: 0.9, gain: 0.8 });
        noise({ type: "lowpass", freq: 900, decay: 0.5, gain: 0.25 });
      } else if (kind === "Debunked") {
        // Bright "case closed" chime.
        [784, 988, 1319].forEach((f, i) => voice({ freq: f, at: i * 0.09, decay: 0.7, gain: 0.16, wet: 0.5 }));
      } else if (kind === "Sourced") {
        // "Busted": a descending sad slide, then a thud.
        voice({ type: "sawtooth", freq: 392, to: 180, attack: 0.02, decay: 0.75, gain: 0.14, filter: 1500, wet: 0.3 });
        voice({ type: "sawtooth", freq: 294, to: 120, at: 0.05, attack: 0.02, decay: 0.75, gain: 0.1, filter: 1300 });
        voice({ type: "sine", freq: 70, to: 35, at: 0.8, decay: 0.4, gain: 0.7 });
      } else if (kind === "Snake") {
        // A long hiss with a low rattle under it.
        noise({ type: "highpass", freq: 4200, attack: 0.25, decay: 1.1, gain: 0.18 });
        voice({ type: "sawtooth", freq: 98, to: 82, decay: 0.9, gain: 0.08, filter: 600 });
      } else if (kind === "Saint") {
        // A soft major chord, like a choir clearing its throat.
        [523, 659, 784, 1047].forEach((f, i) => voice({ freq: f, at: i * 0.05, attack: 0.08, decay: 1.4, gain: 0.1, wet: 0.6 }));
      }
    }),

    // Before the final standings: a snare roll that builds, then a crash.
    drumroll: play((seconds = 2.6) => {
      let t = 0;
      let gap = 0.11;
      while (t < seconds) {
        noise({ at: t, type: "bandpass", freq: 2500, q: 0.7, decay: 0.07, gain: 0.08 + (t / seconds) * 0.25 });
        t += gap;
        gap = Math.max(0.035, gap * 0.95);
      }
      noise({ at: seconds, type: "highpass", freq: 3000, decay: 1.8, gain: 0.35, wet: 0.4 });
      voice({ at: seconds, type: "sine", freq: 65, to: 40, decay: 1, gain: 0.8 });
      [261.6, 329.6, 392, 523.3].forEach(f => voice({ at: seconds, type: "triangle", freq: f, attack: 0.01, decay: 2, gain: 0.1, wet: 0.5 }));
    }),

    // A tiny blip for each emoji reaction.
    pop: play(() => voice({ freq: 600 + Math.random() * 500, to: 1400, decay: 0.08, gain: 0.08 })),
  };
})();
