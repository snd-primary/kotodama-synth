import { describe, expect, it } from 'vitest';
import { DEFAULT_PATCH, SPEC, sanitizePatch } from '../src/patch';
import { formatValue, fromNorm, lerpPatch, toNorm } from '../src/ui/scale';

describe('scale', () => {
  it('log スケールの往復', () => {
    const s = SPEC.filter.cutoff;
    expect(fromNorm(s, toNorm(s, 1000))).toBeCloseTo(1000);
    expect(fromNorm(s, 0)).toBe(40);
    expect(fromNorm(s, 1)).toBeCloseTo(16000);
  });

  it('整数パラメータは丸める', () => {
    expect(fromNorm(SPEC.osc2.semitone, 0.52)).toBe(0);
  });

  it('表示の整形', () => {
    expect(formatValue(SPEC.filter.cutoff, 2200)).toBe('2.20k');
    expect(formatValue(SPEC.ampEnv.attack, 0.01)).toBe('10ms');
    expect(formatValue(SPEC.osc2.detune, 7)).toBe('+7');
  });
});

describe('lerpPatch', () => {
  const b = sanitizePatch({ filter: { cutoff: 400 }, osc1: { wave: 'sine' } }, DEFAULT_PATCH).patch;

  it('端点で一致する', () => {
    expect(lerpPatch(DEFAULT_PATCH, b, 0)).toEqual(DEFAULT_PATCH);
    expect(lerpPatch(DEFAULT_PATCH, b, 1)).toEqual(b);
  });

  it('途中は両端の間にあり、enum は中間で切り替わる', () => {
    const mid = lerpPatch(DEFAULT_PATCH, b, 0.1);
    expect(mid.filter.cutoff).toBeLessThan(2200);
    expect(mid.filter.cutoff).toBeGreaterThan(400);
    expect(mid.osc1.wave).toBe('sawtooth');
    expect(lerpPatch(DEFAULT_PATCH, b, 0.7).osc1.wave).toBe('sine');
  });
});
