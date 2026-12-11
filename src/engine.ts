/**
 * パッチを受けて鳴らす Web Audio のシンセエンジン（ブラウザ専用）。
 *
 * voice(osc1 + osc2 + noise → filter → vca) ×N → tremolo → drive → (dry / delay / reverb) → volume → limiter → analyser
 *
 * パッチは毎フレーム更新されうる（LLM の結果をノブが動いて追いかけるため）。
 * 重い処理（drive のカーブ、リバーブの IR）は変化が大きいときだけ作り直す。
 */
import type { Patch } from './patch';

const MAX_VOICES = 8;
const VOICE_GAIN = 0.28;
const SMOOTH = 0.03;

const mtof = (m: number) => 440 * 2 ** ((m - 69) / 12);
const clampHz = (f: number) => Math.min(20000, Math.max(20, f));

type Voice = {
  midi: number;
  osc1: OscillatorNode;
  osc2: OscillatorNode;
  noise: AudioBufferSourceNode;
  g1: GainNode;
  g2: GainNode;
  gn: GainNode;
  filter: BiquadFilterNode;
  vca: GainNode;
  releasing: boolean;
};

export class SynthEngine {
  readonly ctx: AudioContext;
  readonly analyser: AnalyserNode;

  private patch: Patch;
  private voices: Voice[] = [];
  private noiseBuffer: AudioBuffer;

  private voiceBus: GainNode;
  private tremolo: GainNode;
  private shaper: WaveShaperNode;
  private driveMakeup: GainNode;
  private dry: GainNode;
  private delay: DelayNode;
  private delayFeedback: GainNode;
  private delayTone: BiquadFilterNode;
  private delayWet: GainNode;
  private convolver: ConvolverNode;
  private reverbWet: GainNode;
  private volume: GainNode;

  private lfo: OscillatorNode;
  private lfoPitch: GainNode;
  private lfoFilter: GainNode;
  private lfoAmp: GainNode;

  private lastDrive = -1;
  private lastReverbDecay = -1;
  private reverbTimer: ReturnType<typeof setTimeout> | undefined;
  private phraseTimers: ReturnType<typeof setTimeout>[] = [];

  constructor(patch: Patch) {
    this.patch = patch;
    const ctx = (this.ctx = new AudioContext({ latencyHint: 'interactive' }));

    this.noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    this.voiceBus = ctx.createGain();
    this.tremolo = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = '2x';
    this.driveMakeup = ctx.createGain();
    this.dry = ctx.createGain();
    this.delay = ctx.createDelay(2);
    this.delayFeedback = ctx.createGain();
    this.delayTone = ctx.createBiquadFilter();
    this.delayTone.type = 'lowpass';
    this.delayTone.frequency.value = 4500;
    this.delayWet = ctx.createGain();
    this.convolver = ctx.createConvolver();
    this.reverbWet = ctx.createGain();
    this.volume = ctx.createGain();

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 4;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.15;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.8;

    // LFO: 1 本の発振器を 3 つの深さに分岐し、ターゲット以外は 0 にする
    this.lfo = ctx.createOscillator();
    this.lfo.type = 'sine';
    this.lfoPitch = ctx.createGain();
    this.lfoFilter = ctx.createGain();
    this.lfoAmp = ctx.createGain();
    this.lfo.connect(this.lfoPitch);
    this.lfo.connect(this.lfoFilter);
    this.lfo.connect(this.lfoAmp);
    this.lfoAmp.connect(this.tremolo.gain);
    this.lfo.start();

    this.voiceBus.connect(this.tremolo);
    this.tremolo.connect(this.shaper);
    this.shaper.connect(this.driveMakeup);
    this.driveMakeup.connect(this.dry);
    this.driveMakeup.connect(this.delay);
    this.driveMakeup.connect(this.convolver);
    this.delay.connect(this.delayTone);
    this.delayTone.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delay);
    this.delayTone.connect(this.delayWet);
    this.convolver.connect(this.reverbWet);
    this.dry.connect(this.volume);
    this.delayWet.connect(this.volume);
    this.reverbWet.connect(this.volume);
    this.volume.connect(limiter);
    limiter.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    this.applyGlobal(true);
  }

  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  setPatch(patch: Patch) {
    this.patch = patch;
    this.applyGlobal(false);
    for (const v of this.voices) this.applyVoice(v);
  }

  noteOn(midi: number) {
    const existing = this.voices.find((v) => v.midi === midi && !v.releasing);
    if (existing) return;
    if (this.voices.length >= MAX_VOICES) this.kill(this.voices[0]);

    const { ctx, patch: p } = this;
    const t = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.loop = true;
    noise.loopStart = Math.random();
    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    const gn = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const vca = ctx.createGain();

    osc1.connect(g1);
    osc2.connect(g2);
    noise.connect(gn);
    g1.connect(filter);
    g2.connect(filter);
    gn.connect(filter);
    filter.connect(vca);
    vca.connect(this.voiceBus);
    this.lfoPitch.connect(osc1.detune);
    this.lfoPitch.connect(osc2.detune);
    this.lfoFilter.connect(filter.detune);

    const voice: Voice = { midi, osc1, osc2, noise, g1, g2, gn, filter, vca, releasing: false };
    this.applyVoice(voice, true);

    // 振幅エンベロープ
    const a = p.ampEnv;
    vca.gain.setValueAtTime(0, t);
    vca.gain.linearRampToValueAtTime(VOICE_GAIN, t + a.attack);
    vca.gain.setTargetAtTime(VOICE_GAIN * a.sustain, t + a.attack, a.decay / 4);

    // フィルターエンベロープ
    const f = p.filterEnv;
    const { base, peak, sustain } = this.filterTargets();
    filter.frequency.setValueAtTime(base, t);
    filter.frequency.exponentialRampToValueAtTime(peak, t + f.attack);
    filter.frequency.setTargetAtTime(sustain, t + f.attack, f.decay / 4);

    osc1.start(t);
    osc2.start(t);
    noise.start(t, noise.loopStart);
    this.voices.push(voice);
  }

  noteOff(midi: number) {
    const t = this.ctx.currentTime;
    for (const v of this.voices) {
      if (v.midi !== midi || v.releasing) continue;
      v.releasing = true;
      const r = this.patch.ampEnv.release;
      hold(v.vca.gain, t);
      v.vca.gain.setTargetAtTime(0, t, r / 4);
      hold(v.filter.frequency, t);
      v.filter.frequency.setTargetAtTime(this.filterTargets().base, t, this.patch.filterEnv.release / 4);
      const end = t + r * 1.6 + 0.05;
      v.osc1.stop(end);
      v.osc2.stop(end);
      v.noise.stop(end);
      v.osc1.onended = () => this.dispose(v);
    }
  }

  allNotesOff() {
    this.stopPhrase();
    for (const v of [...this.voices]) this.noteOff(v.midi);
  }

  /** 音色の変化をすぐ聴き比べるための短いフレーズ */
  playPhrase() {
    this.stopPhrase();
    const seq: [number, number, number][] = [
      [48, 0, 1.3],
      [60, 0, 0.28],
      [63, 0.3, 0.28],
      [67, 0.6, 0.28],
      [70, 0.9, 0.5],
      [72, 1.5, 0.9],
    ];
    for (const [m, at, dur] of seq) {
      this.phraseTimers.push(setTimeout(() => this.noteOn(m), at * 1000));
      this.phraseTimers.push(setTimeout(() => this.noteOff(m), (at + dur) * 1000));
    }
  }

  stopPhrase() {
    for (const id of this.phraseTimers) clearTimeout(id);
    this.phraseTimers = [];
  }

  async close() {
    this.stopPhrase();
    clearTimeout(this.reverbTimer);
    await this.ctx.close();
  }

  // ---- 内部 ----

  private filterTargets() {
    const { cutoff, envAmount } = this.patch.filter;
    const s = this.patch.filterEnv.sustain;
    const octaves = envAmount * 4;
    return {
      base: clampHz(cutoff),
      peak: clampHz(cutoff * 2 ** octaves),
      sustain: clampHz(cutoff * 2 ** (octaves * s)),
    };
  }

  private applyVoice(v: Voice, initial = false) {
    const p = this.patch;
    const t = this.ctx.currentTime;
    const set = (param: AudioParam, value: number) =>
      initial ? param.setValueAtTime(value, t) : param.setTargetAtTime(value, t, SMOOTH);

    v.osc1.type = p.osc1.wave;
    v.osc2.type = p.osc2.wave;
    set(v.osc1.frequency, mtof(v.midi + p.osc1.octave * 12));
    set(v.osc2.frequency, mtof(v.midi + p.osc2.octave * 12 + p.osc2.semitone));
    set(v.osc1.detune, p.osc1.detune);
    set(v.osc2.detune, p.osc2.detune);
    set(v.g1.gain, p.osc1.level);
    set(v.g2.gain, p.osc2.level);
    set(v.gn.gain, p.noise.level * 0.6);
    v.filter.type = p.filter.type;
    set(v.filter.Q, p.filter.resonance);
    if (!initial && !v.releasing) {
      // 鳴っている音はエンベロープのサステイン位置へ寄せる（ノブの動きが聴こえるように）
      v.filter.frequency.setTargetAtTime(this.filterTargets().sustain, t, SMOOTH);
      v.vca.gain.setTargetAtTime(VOICE_GAIN * p.ampEnv.sustain, t, SMOOTH * 3);
    }
  }

  private applyGlobal(initial: boolean) {
    const p = this.patch;
    const t = this.ctx.currentTime;
    const set = (param: AudioParam, value: number) =>
      initial ? param.setValueAtTime(value, t) : param.setTargetAtTime(value, t, SMOOTH);

    // LFO
    set(this.lfo.frequency, p.lfo.rate);
    const d = p.lfo.depth;
    set(this.lfoPitch.gain, p.lfo.target === 'pitch' ? d * 60 : 0);
    set(this.lfoFilter.gain, p.lfo.target === 'filter' ? d * 2400 : 0);
    const trem = p.lfo.target === 'amp' ? d * 0.5 : 0;
    set(this.lfoAmp.gain, trem);
    set(this.tremolo.gain, 1 - trem);

    // drive（カーブの作り直しは変化が大きいときだけ）
    if (Math.abs(p.drive.amount - this.lastDrive) > 0.02) {
      this.lastDrive = p.drive.amount;
      this.shaper.curve = driveCurve(p.drive.amount);
    }
    set(this.driveMakeup.gain, 1 / (1 + p.drive.amount * 1.5));

    // delay
    set(this.delay.delayTime, p.delay.time);
    set(this.delayFeedback.gain, Math.min(p.delay.feedback, 0.85));
    set(this.delayWet.gain, p.delay.mix * 0.8);

    // reverb（IR の生成は重いので間引く）
    const rd = p.reverb.decay;
    if (this.lastReverbDecay < 0 || Math.abs(rd - this.lastReverbDecay) / this.lastReverbDecay > 0.08) {
      clearTimeout(this.reverbTimer);
      const build = () => {
        this.lastReverbDecay = rd;
        this.convolver.buffer = impulse(this.ctx, rd);
      };
      if (initial) build();
      else this.reverbTimer = setTimeout(build, 120);
    }
    set(this.reverbWet.gain, p.reverb.mix * 1.2);
    set(this.dry.gain, 1 - p.reverb.mix * 0.5);

    set(this.volume.gain, p.master.volume);
  }

  private kill(v: Voice) {
    const t = this.ctx.currentTime;
    hold(v.vca.gain, t);
    v.vca.gain.setTargetAtTime(0, t, 0.005);
    v.osc1.stop(t + 0.03);
    v.osc2.stop(t + 0.03);
    v.noise.stop(t + 0.03);
    v.osc1.onended = () => this.dispose(v);
    v.releasing = true;
    this.voices = this.voices.filter((x) => x !== v);
  }

  private dispose(v: Voice) {
    for (const n of [v.osc1, v.osc2, v.noise, v.g1, v.g2, v.gn, v.filter, v.vca]) n.disconnect();
    this.voices = this.voices.filter((x) => x !== v);
  }
}

/** 予約済みの変化を、今の値で止める（cancelAndHoldAtTime がないブラウザ向けの代替つき） */
function hold(param: AudioParam, t: number) {
  if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(t);
  else {
    const v = param.value;
    param.cancelScheduledValues(t);
    param.setValueAtTime(v, t);
  }
}

function driveCurve(amount: number) {
  const n = 2048;
  const curve = new Float32Array(n);
  const k = 1 + amount * 40;
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * x) / norm;
  }
  return curve;
}

function impulse(ctx: BaseAudioContext, decay: number) {
  const len = Math.floor(ctx.sampleRate * Math.min(decay * 1.2, 9));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) {
      const tt = i / ctx.sampleRate;
      // -60dB で decay 秒になる指数減衰
      d[i] = (Math.random() * 2 - 1) * 10 ** ((-3 * tt) / decay);
    }
  }
  return buf;
}
