import { defineHandler } from 'void';
import { ai } from 'void/ai';
import { kv } from 'void/kv';
import { UsageLimit } from 'void/limits';
import { DEFAULT_PATCH } from '../../src/patch';
import { hit } from '../../src/ratelimit';
import { ModelOutputError, responseJsonSchema, tune, tuneRequestSchema } from '../../src/tune';

const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

export const POST = defineHandler.withValidator({ body: tuneRequestSchema })(async (c, { body }) => {
  // cf-connecting-ip は Cloudflare が付ける値。x-forwarded-for はクライアントが偽装できるので使わない
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const limit = await hit(
    {
      get: (k) => kv.get<number>(k),
      put: (k, v, o) => kv.put(k, v, o),
    },
    ip,
  );
  if (!limit.ok) {
    c.header('Retry-After', String(limit.retryAfterSec));
    return c.json(
      { error: limit.window === 'minute' ? '少し間をあけてからもう一度どうぞ。' : '今日の上限に達しました。また明日。' },
      429,
    );
  }

  try {
    return await tune(
      body,
      (messages) =>
        ai.run(MODEL, {
          messages,
          response_format: { type: 'json_schema', json_schema: responseJsonSchema },
          max_tokens: 1200,
          temperature: 0.5,
        }),
      DEFAULT_PATCH,
    );
  } catch (error) {
    if (error instanceof UsageLimit) {
      return error.response({ message: 'AI の利用枠に達しました。時間をおいて試してください。' });
    }
    if (error instanceof ModelOutputError) {
      return c.json({ error: 'うまく解釈できませんでした。言い方を変えてみてください。' }, 502);
    }
    console.error('tune failed', error);
    return c.json({ error: 'AI に接続できませんでした。時間をおいて試してください。' }, 502);
  }
});
