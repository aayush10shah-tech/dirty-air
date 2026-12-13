// All sound is synthesised with Web Audio: wind, water, a flogging sail, horns and bumps. No files.
import type { Sound } from './race';

export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private waterGain!: GainNode;
  private flapGain!: GainNode;
  private noise!: AudioBuffer;
  muted = false;

  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(ctx.destination);
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04; d[i] = last * 3.2; }

    const loop = () => { const s = ctx.createBufferSource(); s.buffer = this.noise; s.loop = true; s.loopStart = Math.random(); s.start(0, Math.random()); return s; };
    this.windFilter = ctx.createBiquadFilter(); this.windFilter.type = 'lowpass'; this.windFilter.frequency.value = 500;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
    loop().connect(this.windFilter).connect(this.windGain).connect(this.master);

    const wf = ctx.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 900; wf.Q.value = 0.7;
    this.waterGain = ctx.createGain(); this.waterGain.gain.value = 0;
    loop().connect(wf).connect(this.waterGain).connect(this.master);

    const ff = ctx.createBiquadFilter(); ff.type = 'highpass'; ff.frequency.value = 700;
    const flutter = ctx.createGain(); flutter.gain.value = 0.5;
    const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 13;
    const depth = ctx.createGain(); depth.gain.value = 0.5;
    lfo.connect(depth).connect(flutter.gain); lfo.start();
    this.flapGain = ctx.createGain(); this.flapGain.gain.value = 0;
    loop().connect(ff).connect(flutter).connect(this.flapGain).connect(this.master);
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }

  /** Called every frame with 0–1 levels. */
  ambience(wind: number, speed: number, flap: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(0.05 + 0.16 * wind, t, 0.3);
    this.windFilter.frequency.setTargetAtTime(300 + 900 * wind, t, 0.3);
    this.waterGain.gain.setTargetAtTime(0.18 * speed, t, 0.2);
    this.flapGain.gain.setTargetAtTime(0.09 * flap, t, 0.08);
  }

  quiet() { this.ambience(0, 0, 0); if (this.ctx) this.windGain.gain.setTargetAtTime(0.03, this.ctx.currentTime, 0.5); }

  play(s: Sound) {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime;
    const env = (g: GainNode, peak: number, attack: number, hold: number, release: number) => {
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + attack);
      g.gain.setValueAtTime(peak, t + attack + hold);
      g.gain.linearRampToValueAtTime(0, t + attack + hold + release);
    };
    if (s === 'horn' || s === 'hornLong' || s === 'gun' || s === 'finish') {
      const dur = s === 'hornLong' ? 1.3 : s === 'gun' ? 0.9 : 0.45;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100;
      const g = ctx.createGain(); env(g, 0.22, 0.03, dur, 0.15);
      for (const f of [196, 197.5, 98.5]) {
        const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = s === 'finish' ? f * 1.26 : f;
        o.connect(lp); o.start(t); o.stop(t + dur + 0.3);
      }
      lp.connect(g).connect(this.master);
    } else if (s === 'bump') {
      const src = ctx.createBufferSource(); src.buffer = this.noise;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220;
      const g = ctx.createGain(); env(g, 0.9, 0.005, 0.03, 0.25);
      src.connect(lp).connect(g).connect(this.master); src.start(t); src.stop(t + 0.4);
    } else if (s === 'mark') {
      for (const [f, a] of [[880, 0.12], [1320, 0.06]] as const) {
        const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
        const g = ctx.createGain(); g.gain.setValueAtTime(a, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
        o.connect(g).connect(this.master); o.start(t); o.stop(t + 1.3);
      }
    } else if (s === 'tack') {
      const src = ctx.createBufferSource(); src.buffer = this.noise;
      const hp = ctx.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 1400; hp.Q.value = 2;
      const g = ctx.createGain(); env(g, 0.35, 0.01, 0.05, 0.18);
      src.connect(hp).connect(g).connect(this.master); src.start(t); src.stop(t + 0.3);
    }
  }
}
