/** The score and instruments are local. The player only opens on a user gesture. */
export interface Music {
  setEnabled(on: boolean): void;
  setVolume(value: number): void;
  setEra(id: string): void;
}

type Score = { chords: number[][]; beat: number; sparse?: boolean };
const SCORES: Record<string, Score> = {
  landscape: { chords: [[50, 57, 62, 64], [48, 55, 60, 62], [46, 53, 58, 65], [50, 57, 62, 69]], beat: 1.15, sparse: true },
  medieval: { chords: [[50, 57, 62, 65], [51, 58, 63, 67], [48, 55, 60, 64], [50, 57, 62, 65]], beat: 1.02 },
  guitar: { chords: [[45, 52, 57, 60], [41, 48, 53, 57], [48, 55, 60, 64], [43, 50, 55, 59]], beat: .92 },
  reflective: { chords: [[50, 57, 62, 65], [46, 53, 58, 62], [43, 50, 57, 62], [50, 57, 60, 65]], beat: 1.3, sparse: true },
};
const chapterScore = (id: string) => {
  if (["prehistory", "iberian", "roman", "visigoth"].includes(id)) return SCORES.landscape;
  if (["andalus", "taifa", "frontier"].includes(id)) return SCORES.medieval;
  if (id === "war") return SCORES.reflective;
  return SCORES.guitar;
};

/** Karplus–Strong string: a short excitation circulates through a damped delay line. */
export function stringSamples(midi: number, sampleRate: number): Float32Array<ArrayBuffer> {
  const frequency = 440 * 2 ** ((midi - 69) / 12);
  const period = Math.max(2, Math.round(sampleRate / frequency - .5));
  const line = new Float32Array(period);
  let seed = midi * 7919 + 1;
  const noise = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2147483648 - 1; };
  let mean = 0;
  for (let i = 0; i < period; i++) { line[i] = noise(); mean += line[i]; }
  for (let i = 0; i < period; i++) line[i] -= mean / period;
  const data = new Float32Array(sampleRate * 3);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    const at = i % period;
    const value = line[at];
    line[at] = .996 * .5 * (value + line[(at + 1) % period]);
    // Soften the attack and remove bright pick noise.
    last += .32 * (value - last);
    const envelope = Math.min(i / (sampleRate * .006), 1, (data.length - i) / (sampleRate * .15));
    data[i] = last * envelope;
  }
  return data;
}

// Balance the attack and early sustain of the existing samples. Keep the
// accents in the score and leave space for the longer, louder bass tails.
function levelTrim(samples: Float32Array, sampleRate: number) {
  const n = Math.round(sampleRate * .35);
  let energy = 0;
  for (let i = 0; i < n; i++) energy += samples[i] * samples[i];
  return Math.max(.78, Math.min(1.43, .13 / Math.sqrt(energy / n)));
}

function fade(param: AudioParam, target: number, now: number, duration: number) {
  if (typeof param.cancelAndHoldAtTime === "function") param.cancelAndHoldAtTime(now);
  else {
    const current = param.value;
    param.cancelScheduledValues(now);
    param.setValueAtTime(current, now);
  }
  param.linearRampToValueAtTime(target, now + duration);
}

export function createMusic(onError: () => void): Music {
  let context: AudioContext | undefined;
  let master: GainNode;
  let dry: GainNode;
  let reverb: ConvolverNode;
  let volume = .35;
  let enabled = false;
  let away = false;
  let request = 0;
  let score = SCORES.landscape;
  let step = 0;
  let next = 0;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let interval: ReturnType<typeof setInterval> | undefined;
  const buffers = new Map<number, { buffer: AudioBuffer; trim: number }>();
  const voices = new Set<{ source: AudioBufferSourceNode; gain: GainNode; time: number }>();
  const wanted = () => enabled && !away && !document.hidden;

  const init = () => {
    context = new AudioContext();
    master = context.createGain();
    master.gain.value = 0;
    // Keep the pluck clear on small speakers and remove the resonant edge
    // of the old low-pass. Both the dry signal and room return use this EQ.
    const highpass = context.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 60;
    highpass.Q.value = -3;
    const lowpass = context.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = 2550;
    lowpass.Q.value = -3;
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -19;
    compressor.knee.value = 14;
    compressor.ratio.value = 2.5;
    compressor.attack.value = .009;
    compressor.release.value = .24;
    dry = context.createGain();
    dry.gain.value = .8;
    dry.connect(highpass);
    reverb = context.createConvolver();
    const impulse = context.createBuffer(2, context.sampleRate * 1.6, context.sampleRate);
    for (let c = 0; c < 2; c++) {
      const samples = impulse.getChannelData(c);
      for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 3;
    }
    reverb.buffer = impulse;
    const wet = context.createGain();
    wet.gain.value = .19;
    reverb.connect(wet).connect(highpass);
    highpass.connect(lowpass).connect(compressor).connect(master).connect(context.destination);
    context.addEventListener("statechange", () => {
      if (context?.state === "running") {
        if (wanted()) startScheduler();
        else if (!idleTimer) suspend();
      } else {
        stopScheduler();
        if (context?.state === "closed") {
          context = undefined;
          buffers.clear();
          voices.clear();
          if (enabled) fail();
        }
      }
    });
  };
  const stopScheduler = () => { clearInterval(interval); interval = undefined; };
  const fadeVoices = (duration: number) => {
    if (!context) return;
    const now = context.currentTime;
    for (const voice of voices) {
      if (voice.time > now) voice.source.stop(now);
      else {
        fade(voice.gain.gain, 0, now, duration);
        voice.source.stop(now + duration + .01);
      }
    }
    // Scrubbing again must not extend a fade or reschedule a stopped source.
    voices.clear();
  };
  const pluck = (note: number, time: number, level: number) => {
    if (!context) return;
    let sample = buffers.get(note);
    if (!sample) {
      const samples = stringSamples(note, context.sampleRate);
      const buffer = context.createBuffer(1, samples.length, context.sampleRate);
      buffer.copyToChannel(samples, 0);
      sample = { buffer, trim: levelTrim(samples, context.sampleRate) };
      buffers.set(note, sample);
    }
    const source = context.createBufferSource();
    source.buffer = sample.buffer;
    const gain = context.createGain();
    gain.gain.value = level * sample.trim;
    const pan = context.createStereoPanner();
    pan.pan.value = note < 55 ? -.12 : .12;
    source.connect(gain).connect(pan);
    pan.connect(dry);
    pan.connect(reverb);
    const voice = { source, gain, time };
    voices.add(voice);
    source.onended = () => { voices.delete(voice); source.disconnect(); gain.disconnect(); pan.disconnect(); };
    source.start(time);
  };
  const schedule = () => {
    if (!context || !wanted() || context.state !== "running") return;
    // A long texture upload or a system interruption must never cause a
    // burst of overdue starts. Continue the phrase on the audio clock.
    if (next < context.currentTime) next = context.currentTime + .025;
    const pattern = [0, 2, 1, 3, 2, 1, 3, 2];
    while (next < context.currentTime + .28) {
      const chord = score.chords[Math.floor(step / 8) % score.chords.length];
      if (!score.sparse || step % 2 === 0) pluck(chord[pattern[step % 8]], next, step % 8 === 0 ? .65 : .42);
      // A small upper answer every other phrase, with no drums or abrupt accents.
      if (!score.sparse && step % 16 === 14) pluck(chord[3] + 12, next + .06, .17);
      next += score.beat / 2;
      step++;
    }
  };
  const startScheduler = () => {
    if (!context || interval !== undefined) return;
    fade(master.gain, volume, context.currentTime, .32);
    next = Math.max(next, context.currentTime + .06);
    interval = setInterval(schedule, 100);
    schedule();
  };
  const suspend = () => {
    request++;
    stopScheduler();
    if (context && context.state !== "closed") void context.suspend().catch(() => {});
  };
  const fail = () => {
    enabled = false;
    suspend();
    onError();
  };
  const start = async () => {
    if (!wanted() || interval !== undefined) return;
    const current = ++request;
    try {
      if (!context) init();
      if (context!.state !== "running") await context!.resume();
      if (current === request && wanted() && context?.state === "running") startScheduler();
    } catch {
      if (current === request && wanted()) fail();
    }
  };
  const visibility = () => {
    if (!context) return;
    if (!wanted()) suspend();
    else void start();
  };
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("pagehide", () => { away = true; visibility(); });
  window.addEventListener("pageshow", () => { away = false; visibility(); });

  return {
    setEnabled(on) {
      enabled = on;
      clearTimeout(idleTimer);
      idleTimer = undefined;
      if (on) void start();
      else if (context) {
        request++;
        stopScheduler();
        fade(master.gain, 0, context.currentTime, .09);
        fadeVoices(.09);
        next = 0;
        idleTimer = setTimeout(() => { idleTimer = undefined; if (!enabled) suspend(); }, 160);
      }
    },
    setVolume(value) {
      volume = Math.max(0, Math.min(1, value));
      if (context && wanted()) fade(master.gain, volume, context.currentTime, .07);
    },
    setEra(id) {
      const nextScore = chapterScore(id);
      if (nextScore === score) return;
      score = nextScore;
      step = 0;
      // Let the new chapter enter over the tail of the last one. Its
      // delayed start also coalesces dates crossed in a single drag.
      fadeVoices(.8);
      if (context) next = context.currentTime + .18;
    },
  };
}
