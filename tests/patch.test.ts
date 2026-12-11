import { describe, expect, it } from 'vitest';
import { DEFAULT_PATCH, diffPatch, patchSchema, sanitizePatch } from '../src/patch';

const base = DEFAULT_PATCH;

describe('sanitizePatch', () => {
  it('正しい値はそのまま採用し、補正を報告しない', () => {
    const { patch, corrections } = sanitizePatch({ filter: { cutoff: 800 }, osc1: { wave: 'sine' } }, base);
    expect(patch.filter.cutoff).toBe(800);
    expect(patch.osc1.wave).toBe('sine');
    expect(corrections).toEqual([]);
  });

  it('欠けている値は base のまま（部分更新）', () => {
    const { patch } = sanitizePatch({ reverb: { mix: 0.6 } }, base);
    expect(patch.reverb.mix).toBe(0.6);
    expect(patch.filter).toEqual(base.filter);
  });

  it('範囲外は端に寄せて報告する', () => {
    const { patch, corrections } = sanitizePatch({ filter: { cutoff: 50000, resonance: -3 } }, base);
    expect(patch.filter.cutoff).toBe(16000);
    expect(patch.filter.resonance).toBe(0.1);
    expect(corrections).toContainEqual({ path: 'filter.cutoff', from: 50000, to: 16000, reason: 'clamped' });
  });

  it('delay の feedback は 0.85 を超えない（発振防止）', () => {
    const { patch } = sanitizePatch({ delay: { feedback: 1.2 } }, base);
    expect(patch.delay.feedback).toBe(0.85);
  });

  it('数字の文字列は数値に直す', () => {
    const { patch, corrections } = sanitizePatch({ filter: { cutoff: '1200' } }, base);
    expect(patch.filter.cutoff).toBe(1200);
    expect(corrections[0].reason).toBe('coerced');
  });

  it('解釈できない値は base に戻す', () => {
    const { patch, corrections } = sanitizePatch(
      { filter: { cutoff: 'dark', type: 'notch' }, osc1: { level: Number.NaN } },
      base,
    );
    expect(patch.filter.cutoff).toBe(base.filter.cutoff);
    expect(patch.filter.type).toBe(base.filter.type);
    expect(patch.osc1.level).toBe(base.osc1.level);
    expect(corrections.map((c) => c.reason)).toEqual(['invalid', 'invalid', 'invalid']);
  });

  it('enum の大文字・空白ゆれは直す', () => {
    const { patch } = sanitizePatch({ osc2: { wave: ' Triangle ' } }, base);
    expect(patch.osc2.wave).toBe('triangle');
  });

  it('整数パラメータは丸める', () => {
    const { patch } = sanitizePatch({ osc2: { semitone: 6.6, octave: -1.2 } }, base);
    expect(patch.osc2.semitone).toBe(7);
    expect(patch.osc2.octave).toBe(-1);
  });

  it('音が出ないパッチは osc1 を戻す', () => {
    const { patch, corrections } = sanitizePatch({ osc1: { level: 0 }, osc2: { level: 0 }, noise: { level: 0 } }, base);
    expect(patch.osc1.level).toBe(base.osc1.level);
    expect(corrections.at(-1)?.reason).toBe('silent');
  });

  it('オブジェクト以外や未知のキーは無視する', () => {
    expect(sanitizePatch('nope', base).patch).toEqual(base);
    expect(sanitizePatch({ evil: { x: 1 }, filter: 3 }, base).patch).toEqual(base);
  });

  it('base を破壊しない', () => {
    const copy = structuredClone(base);
    sanitizePatch({ filter: { cutoff: 100 } }, base);
    expect(base).toEqual(copy);
  });

  it('既定パッチ自体がスキーマを満たす', () => {
    expect(patchSchema.safeParse(DEFAULT_PATCH).success).toBe(true);
  });
});

describe('diffPatch', () => {
  it('変わったパラメータだけを返す', () => {
    const next = sanitizePatch({ filter: { cutoff: 300 }, lfo: { target: 'pitch' } }, base).patch;
    expect(diffPatch(base, next)).toEqual(['filter.cutoff', 'lfo.target']);
  });
});
