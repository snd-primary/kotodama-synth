import { getParam, type Patch, PARAMS, setParam } from '../patch';

type NumSpec = { min: number; max: number; scale: 'lin' | 'log'; step?: number; unit?: string };

export const toNorm = (s: NumSpec, v: number) =>
  s.scale === 'log' ? Math.log(v / s.min) / Math.log(s.max / s.min) : (v - s.min) / (s.max - s.min);

export const fromNorm = (s: NumSpec, n: number) => {
  const c = Math.min(1, Math.max(0, n));
  const v = s.scale === 'log' ? s.min * (s.max / s.min) ** c : s.min + c * (s.max - s.min);
  return s.step === 1 ? Math.round(v) : v;
};

export function formatValue(s: NumSpec, v: number): string {
  switch (s.unit) {
    case 'Hz':
      return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)}k` : v >= 100 ? v.toFixed(0) : v.toFixed(1);
    case 's':
      return v < 1 ? `${Math.round(v * 1000)}ms` : `${v.toFixed(2)}s`;
    case 'ct':
      return `${v > 0 ? '+' : ''}${v.toFixed(0)}`;
    default:
      if (s.step === 1) return `${v > 0 ? '+' : ''}${v}`;
      return s.min < 0 ? `${v > 0 ? '+' : ''}${v.toFixed(2)}` : v.toFixed(2);
  }
}

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/** a → b の途中のパッチ。log スケールは対数空間で補間し、enum は中間で切り替える */
export function lerpPatch(a: Patch, b: Patch, t: number): Patch {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const e = easeOutCubic(t);
  let out = a;
  for (const { path, spec } of PARAMS) {
    const va = getParam(a, path);
    const vb = getParam(b, path);
    if (va === vb) continue;
    if (spec.kind === 'enum') {
      out = setParam(out, path, e >= 0.5 ? vb : va);
      continue;
    }
    const v = fromNorm(spec, toNorm(spec, va as number) + (toNorm(spec, vb as number) - toNorm(spec, va as number)) * e);
    out = setParam(out, path, v);
  }
  return out;
}
