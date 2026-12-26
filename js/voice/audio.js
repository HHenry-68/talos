// The shared AudioContext and level meters.
let context;
export function audioContext() {
  context ??= new AudioContext({ latencyHint: 'interactive' });
  if (context.state === 'suspended') context.resume().catch(() => {});
  return context;
}

export function meter(analyser, gain = 3) {
  const wave = new Uint8Array(analyser.fftSize);
  return {
    level() {
      analyser.getByteTimeDomainData(wave);
      let sum = 0;
      for (const v of wave) sum += ((v - 128) / 128) ** 2;
      return Math.min(1, Math.sqrt(sum / wave.length) * gain);
    },
    fill: (bins) => analyser.getByteFrequencyData(bins),
  };
}

export function makeAnalyser() {
  const analyser = audioContext().createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.75;
  return analyser;
}

export function chime() {
  const ctx = audioContext();
  for (let i = 0; i < 6; i++) {
    const start = ctx.currentTime + i * 0.28 + (i > 2 ? 0.4 : 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = [660, 880, 1100][i % 3];
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.5);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.55);
  }
}
