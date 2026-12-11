import { patches } from '@schema';
import { defineHandler, defineHead, type InferProps } from 'void';
import { db, eq } from 'void/db';
import type { PageParams } from 'void/routes';
import { DEFAULT_PATCH, sanitizePatch } from '../../src/patch';

export const ssr = false;

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const { id } = c.req.param() as PageParams<'/p/[id]'>;
  if (!/^[a-z0-9]{10}$/.test(id)) return c.notFound();
  const [row] = await db.select().from(patches).where(eq(patches.id, id)).limit(1);
  if (!row) return c.notFound();
  const prompts = JSON.parse(row.prompts) as unknown;
  return {
    // 保存時にも補正しているが、スキーマ変更に備えて読み出し時にも通す
    patch: sanitizePatch(JSON.parse(row.patch), DEFAULT_PATCH).patch,
    prompts: Array.isArray(prompts) ? prompts.filter((p): p is string => typeof p === 'string') : [],
  };
});

export const head = defineHead<Props>((_c, props) => ({
  title: props.prompts.at(-1) ? `「${props.prompts.at(-1)}」の音` : '共有された音',
}));
