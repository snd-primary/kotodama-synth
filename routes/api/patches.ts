import { patches } from '@schema';
import { defineHandler } from 'void';
import { db } from 'void/db';
import { z } from 'zod';
import { DEFAULT_PATCH, sanitizePatch } from '../../src/patch';
import { MAX_INSTRUCTION } from '../../src/tune';

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

function newId(length = 10) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

/** 共有用に保存する。保存前にもう一度補正する（クライアントの値は信用しない） */
export const POST = defineHandler.withValidator({
  body: z.object({
    patch: z.unknown(),
    prompts: z.array(z.string().trim().min(1).max(MAX_INSTRUCTION)).max(30),
  }),
})(async (_c, { body }) => {
  const { patch } = sanitizePatch(body.patch, DEFAULT_PATCH);
  const id = newId();
  await db.insert(patches).values({ id, patch: JSON.stringify(patch), prompts: JSON.stringify(body.prompts) });
  return { id };
});
