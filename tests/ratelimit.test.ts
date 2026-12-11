import { describe, expect, it } from 'vitest';
import { type CounterStore, hit } from '../src/ratelimit';

const memory = (): CounterStore => {
  const m = new Map<string, number>();
  return { get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
};

describe('hit', () => {
  it('1 分 8 回までは通し、9 回目で止める', async () => {
    const store = memory();
    const t = Date.UTC(2026, 11, 11, 10, 0, 5);
    for (let i = 0; i < 8; i++) expect((await hit(store, '1.2.3.4', t)).ok).toBe(true);
    const r = await hit(store, '1.2.3.4', t);
    expect(r).toEqual({ ok: false, retryAfterSec: 55, window: 'minute' });
  });

  it('IP ごとに独立している', async () => {
    const store = memory();
    const t = Date.UTC(2026, 11, 11, 10, 0, 5);
    for (let i = 0; i < 8; i++) await hit(store, 'a', t);
    expect((await hit(store, 'b', t)).ok).toBe(true);
  });

  it('次の分になれば通る', async () => {
    const store = memory();
    const t = Date.UTC(2026, 11, 11, 10, 0, 5);
    for (let i = 0; i < 8; i++) await hit(store, 'a', t);
    expect((await hit(store, 'a', t + 60_000)).ok).toBe(true);
  });
});
