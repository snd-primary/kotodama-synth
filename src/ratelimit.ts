/**
 * IP ごとの固定窓レート制限。KV は結果整合なので厳密ではないが、
 * 公開デモで Workers AI の無料枠を一人に使い切られないための歯止めとしては十分。
 */
export type CounterStore = {
  get(key: string): Promise<number | null>;
  put(key: string, value: number, opts: { ttl: number }): Promise<void>;
};

export const LIMITS = [
  { name: 'minute', windowSec: 60, max: 8 },
  { name: 'day', windowSec: 86_400, max: 80 },
] as const;

export type LimitResult = { ok: true } | { ok: false; retryAfterSec: number; window: string };

export async function hit(store: CounterStore, ip: string, nowMs = Date.now()): Promise<LimitResult> {
  const nowSec = Math.floor(nowMs / 1000);
  const entries = LIMITS.map((l) => {
    const slot = Math.floor(nowSec / l.windowSec);
    return { ...l, key: `rl:${l.name}:${ip}:${slot}`, resetAt: (slot + 1) * l.windowSec };
  });
  const counts = await Promise.all(entries.map((e) => store.get(e.key)));

  for (const [i, e] of entries.entries()) {
    if ((counts[i] ?? 0) >= e.max) return { ok: false, retryAfterSec: e.resetAt - nowSec, window: e.name };
  }
  // KV の TTL は 60 秒以上が必要
  await Promise.all(entries.map((e, i) => store.put(e.key, (counts[i] ?? 0) + 1, { ttl: Math.max(60, e.windowSec + 60) })));
  return { ok: true };
}
