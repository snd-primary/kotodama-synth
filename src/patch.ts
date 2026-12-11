/**
 * パッチ定義。スキーマ・補正・プロンプト・UIのノブはすべてこの SPEC から導出する。
 * LLM は「範囲を守ってくれる」前提にしない。守らなかった分は sanitizePatch が直し、直した内容を返す。
 */
import { z } from 'zod';

type NumSpec = {
  kind: 'num';
  min: number;
  max: number;
  scale: 'lin' | 'log';
  step?: number;
  unit?: string;
  label: string;
  /** LLM 向けの説明（英語の方がモデルの解釈が安定する） */
  hint: string;
};
type EnumSpec<O extends readonly string[] = readonly string[]> = {
  kind: 'enum';
  options: O;
  label: string;
  hint: string;
};
type ParamSpec = NumSpec | EnumSpec;

const num = (
  min: number,
  max: number,
  label: string,
  hint: string,
  opts: Partial<Pick<NumSpec, 'scale' | 'step' | 'unit'>> = {},
): NumSpec => ({ kind: 'num', min, max, scale: 'lin', label, hint, ...opts });

const en = <const O extends readonly string[]>(options: O, label: string, hint: string): EnumSpec<O> => ({
  kind: 'enum',
  options,
  label,
  hint,
});

const WAVES = ['sine', 'triangle', 'sawtooth', 'square'] as const;

const env = (who: string) => ({
  attack: num(0.001, 4, 'Attack', `${who} attack time`, { scale: 'log', unit: 's' }),
  decay: num(0.005, 4, 'Decay', `${who} decay time`, { scale: 'log', unit: 's' }),
  sustain: num(0, 1, 'Sustain', `${who} sustain level`),
  release: num(0.01, 8, 'Release', `${who} release time after key up`, { scale: 'log', unit: 's' }),
});

export const SPEC = {
  osc1: {
    wave: en(WAVES, '波形', 'oscillator 1 waveform. sine=pure/round, triangle=soft, sawtooth=bright/buzzy, square=hollow/retro'),
    octave: num(-2, 2, 'Oct', 'octave shift', { step: 1 }),
    detune: num(-50, 50, 'Detune', 'fine detune in cents', { unit: 'ct' }),
    level: num(0, 1, 'Level', 'mix level'),
  },
  osc2: {
    wave: en(WAVES, '波形', 'oscillator 2 waveform'),
    octave: num(-2, 2, 'Oct', 'octave shift', { step: 1 }),
    semitone: num(-12, 12, 'Semi', 'interval from osc1 in semitones (7=fifth, 12=octave)', { step: 1 }),
    detune: num(-50, 50, 'Detune', 'fine detune in cents. small offset vs osc1 (5-15) = thick chorus-like sound', {
      unit: 'ct',
    }),
    level: num(0, 1, 'Level', 'mix level, 0 disables it'),
  },
  noise: {
    level: num(0, 1, 'Noise', 'white noise level. breath, wind, air, percussion'),
  },
  filter: {
    type: en(['lowpass', 'highpass', 'bandpass'] as const, 'Type', 'filter type. lowpass is the usual choice'),
    cutoff: num(40, 16000, 'Cutoff', 'cutoff frequency. lower = darker/muffled, higher = brighter', {
      scale: 'log',
      unit: 'Hz',
    }),
    resonance: num(0.1, 18, 'Reso', 'resonance (Q). high = whistling, squelchy peak'),
    envAmount: num(-1, 1, 'Env', 'how much the filter envelope moves the cutoff (+1 = up to 4 octaves up)'),
  },
  filterEnv: env('filter envelope'),
  ampEnv: env('amplitude envelope'),
  lfo: {
    target: en(['off', 'pitch', 'filter', 'amp'] as const, 'Target', 'what the LFO modulates. pitch=vibrato, amp=tremolo, filter=wah'),
    rate: num(0.05, 20, 'Rate', 'LFO speed', { scale: 'log', unit: 'Hz' }),
    depth: num(0, 1, 'Depth', 'LFO depth'),
  },
  drive: {
    amount: num(0, 1, 'Drive', 'distortion / saturation amount'),
  },
  delay: {
    time: num(0.02, 1.5, 'Time', 'echo delay time', { scale: 'log', unit: 's' }),
    feedback: num(0, 0.85, 'Fdbk', 'echo repeats'),
    mix: num(0, 1, 'Mix', 'echo wet level'),
  },
  reverb: {
    decay: num(0.2, 8, 'Decay', 'reverb tail length / room size', { scale: 'log', unit: 's' }),
    mix: num(0, 1, 'Mix', 'reverb wet level. high = distant, spacious'),
  },
  master: {
    volume: num(0.05, 1, 'Vol', 'output volume'),
  },
} as const satisfies Record<string, Record<string, ParamSpec>>;

type Spec = typeof SPEC;
type ValueOf<P> = P extends EnumSpec<infer O> ? O[number] : number;
export type Patch = { -readonly [G in keyof Spec]: { -readonly [K in keyof Spec[G]]: ValueOf<Spec[G][K]> } };
export type GroupKey = keyof Spec;
export type ParamPath = { [G in GroupKey]: `${G}.${Extract<keyof Spec[G], string>}` }[GroupKey];

export const DEFAULT_PATCH: Patch = {
  osc1: { wave: 'sawtooth', octave: 0, detune: 0, level: 0.7 },
  osc2: { wave: 'square', octave: 0, semitone: 0, detune: 7, level: 0.35 },
  noise: { level: 0 },
  filter: { type: 'lowpass', cutoff: 2200, resonance: 1.5, envAmount: 0.3 },
  filterEnv: { attack: 0.01, decay: 0.4, sustain: 0.3, release: 0.4 },
  ampEnv: { attack: 0.01, decay: 0.3, sustain: 0.7, release: 0.4 },
  lfo: { target: 'off', rate: 5, depth: 0.2 },
  drive: { amount: 0 },
  delay: { time: 0.3, feedback: 0.3, mix: 0 },
  reverb: { decay: 2, mix: 0.15 },
  master: { volume: 0.7 },
};

/** UI・補正ループ用に SPEC を平坦化したもの */
export const PARAMS: { path: ParamPath; group: GroupKey; key: string; spec: ParamSpec }[] = Object.entries(SPEC).flatMap(
  ([group, params]) =>
    Object.entries(params as Record<string, ParamSpec>).map(([key, spec]) => ({
      path: `${group}.${key}` as ParamPath,
      group: group as GroupKey,
      key,
      spec,
    })),
);

export function getParam(patch: Patch, path: ParamPath): number | string {
  const [g, k] = path.split('.') as [GroupKey, string];
  return (patch[g] as Record<string, number | string>)[k];
}

export function setParam(patch: Patch, path: ParamPath, value: number | string): Patch {
  const [g, k] = path.split('.') as [GroupKey, string];
  return { ...patch, [g]: { ...patch[g], [k]: value } };
}

// ---- Zod スキーマ（API 入力と LLM 応答の JSON Schema の両方に使う） ----

const zParam = (s: ParamSpec) =>
  s.kind === 'enum'
    ? z.enum(s.options as unknown as [string, ...string[]]).describe(s.hint)
    : (s.step === 1 ? z.number().int() : z.number()).min(s.min).max(s.max).describe(s.hint);

export const patchSchema = z.object(
  Object.fromEntries(
    Object.entries(SPEC).map(([g, params]) => [
      g,
      z.object(Object.fromEntries(Object.entries(params as Record<string, ParamSpec>).map(([k, s]) => [k, zParam(s)]))),
    ]),
  ),
) as unknown as z.ZodType<Patch>;

// ---- 補正 ----

export type Correction = {
  path: string;
  from: unknown;
  to: number | string;
  reason: 'clamped' | 'coerced' | 'invalid' | 'rounded' | 'silent';
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * LLM の出力（信頼できない値）を、base を土台に安全なパッチへ変換する。
 * - 欠けている値は base のまま（部分更新を許す。補正としては報告しない）
 * - 範囲外は端に寄せる / 数字の文字列は数値に直す / 解釈不能は base に戻す
 * - 音が出ないパッチは osc1 を戻す
 */
export function sanitizePatch(raw: unknown, base: Patch): { patch: Patch; corrections: Correction[] } {
  const corrections: Correction[] = [];
  let patch = structuredClone(base);
  const src = isRecord(raw) ? raw : {};

  for (const { path, group, key, spec } of PARAMS) {
    const g = src[group];
    if (!isRecord(g) || !(key in g)) continue;
    const v = g[key];
    const fallback = getParam(base, path);

    if (spec.kind === 'enum') {
      const s = typeof v === 'string' ? v.trim().toLowerCase() : v;
      if (typeof s === 'string' && (spec.options as readonly string[]).includes(s)) {
        if (s !== v) corrections.push({ path, from: v, to: s, reason: 'coerced' });
        patch = setParam(patch, path, s);
      } else {
        corrections.push({ path, from: v, to: fallback, reason: 'invalid' });
      }
      continue;
    }

    let n: number;
    if (typeof v === 'number') n = v;
    else if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) {
      n = Number(v);
      corrections.push({ path, from: v, to: n, reason: 'coerced' });
    } else {
      corrections.push({ path, from: v, to: fallback, reason: 'invalid' });
      continue;
    }
    if (!Number.isFinite(n)) {
      corrections.push({ path, from: v, to: fallback, reason: 'invalid' });
      continue;
    }
    if (n < spec.min || n > spec.max) {
      const c = Math.min(spec.max, Math.max(spec.min, n));
      corrections.push({ path, from: n, to: c, reason: 'clamped' });
      n = c;
    }
    if (spec.step === 1 && !Number.isInteger(n)) {
      const r = Math.round(n);
      corrections.push({ path, from: n, to: r, reason: 'rounded' });
      n = r;
    }
    patch = setParam(patch, path, n);
  }

  const sourceLevel = patch.osc1.level + patch.osc2.level + patch.noise.level;
  if (sourceLevel < 0.05) {
    const to = base.osc1.level >= 0.05 ? base.osc1.level : DEFAULT_PATCH.osc1.level;
    corrections.push({ path: 'osc1.level', from: patch.osc1.level, to, reason: 'silent' });
    patch = setParam(patch, 'osc1.level', to);
  }

  return { patch, corrections };
}

/** 変化したパラメータの一覧（UI のハイライト用） */
export function diffPatch(a: Patch, b: Patch): ParamPath[] {
  return PARAMS.filter(({ path }) => getParam(a, path) !== getParam(b, path)).map((p) => p.path);
}
