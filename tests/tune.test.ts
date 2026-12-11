import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PATCH } from '../src/patch';
import { buildMessages, cleanComment, ModelOutputError, parseModelOutput, responseJsonSchema, tune } from '../src/tune';

const req = (patch: unknown = DEFAULT_PATCH) => ({ instruction: 'もっと暗く', previous: [], patch });

describe('parseModelOutput', () => {
  it('JSON モードのオブジェクト応答をそのまま読む', () => {
    const out = parseModelOutput({ response: { comment: 'x', patch: { filter: { cutoff: 1 } } } });
    expect(out.patch).toEqual({ filter: { cutoff: 1 } });
  });

  it('文字列応答・コードフェンス付きも読む', () => {
    const out = parseModelOutput({ response: '```json\n{"comment":"c","patch":{"reverb":{"mix":0.5}}}\n```' });
    expect(out.comment).toBe('c');
  });

  it('patch で包み忘れた応答も読む', () => {
    const out = parseModelOutput({ response: { comment: 'c', filter: { cutoff: 500 } } });
    expect(out.patch).toMatchObject({ filter: { cutoff: 500 } });
  });

  it('JSON がなければ ModelOutputError', () => {
    expect(() => parseModelOutput({ response: 'すみません、できません' })).toThrow(ModelOutputError);
    expect(() => parseModelOutput({ response: '{ broken' })).toThrow(ModelOutputError);
  });
});

describe('cleanComment', () => {
  it('制御文字を落とし、長さを切る', () => {
    expect(cleanComment('a\u0000b\n\nc')).toBe('a b c');
    expect(cleanComment('あ'.repeat(300)).length).toBe(141);
    expect(cleanComment(42)).toBe('');
  });
});

describe('buildMessages', () => {
  it('現在のパッチと指示、文脈を含める', () => {
    const [system, user] = buildMessages(DEFAULT_PATCH, '夜の海', ['暗く']);
    expect(system.content).toContain('filter.cutoff: 40..16000 Hz');
    expect(user.content).toContain('「夜の海」');
    expect(user.content).toContain('「暗く」');
    expect(user.content).toContain('"cutoff":2200');
  });

  it('応答スキーマに範囲が入っている', () => {
    const s = JSON.stringify(responseJsonSchema);
    expect(s).toContain('"maximum":16000');
  });
});

describe('tune', () => {
  it('モデルの出力を補正して返す', async () => {
    const run = vi.fn().mockResolvedValue({
      response: { comment: 'カットオフを下げました', patch: { filter: { cutoff: 10 } } },
    });
    const result = await tune(req(), run, DEFAULT_PATCH);
    expect(result.patch.filter.cutoff).toBe(40);
    expect(result.corrections[0]).toMatchObject({ path: 'filter.cutoff', reason: 'clamped' });
    expect(result.comment).toBe('カットオフを下げました');
    expect(result.attempts).toBe(1);
  });

  it('読めない出力のときだけ 1 回再試行する', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce({ response: 'Sure! Here is a dark sound.' })
      .mockResolvedValueOnce({ response: { comment: 'ok', patch: { reverb: { mix: 0.4 } } } });
    const result = await tune(req(), run, DEFAULT_PATCH);
    expect(run).toHaveBeenCalledTimes(2);
    expect(result.attempts).toBe(2);
    expect(result.patch.reverb.mix).toBe(0.4);
    const retryMessages = run.mock.calls[1][0];
    expect(retryMessages.at(-1).content).toContain('not valid JSON');
  });

  it('2 回とも読めなければ ModelOutputError', async () => {
    const run = vi.fn().mockResolvedValue({ response: 'no' });
    await expect(tune(req(), run, DEFAULT_PATCH)).rejects.toThrow(ModelOutputError);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('クライアントが送ってきた現在パッチも補正してからモデルに渡す', async () => {
    const run = vi.fn().mockResolvedValue({ response: { comment: '', patch: {} } });
    const evil = { ...DEFAULT_PATCH, delay: { time: 0.3, feedback: 5, mix: 1 } };
    const result = await tune(req(evil), run, DEFAULT_PATCH);
    expect(result.patch.delay.feedback).toBe(0.85);
    expect(run.mock.calls[0][0][1].content).toContain('"feedback":0.85');
  });

  it('モデル呼び出し自体の失敗（上限など）は再試行せずそのまま投げる', async () => {
    const run = vi.fn().mockRejectedValue(new Error('limit'));
    await expect(tune(req(), run, DEFAULT_PATCH)).rejects.toThrow('limit');
    expect(run).toHaveBeenCalledTimes(1);
  });
});
