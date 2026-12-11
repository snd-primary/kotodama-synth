/**
 * 「言葉 → パッチ」の中核。モデル呼び出しは注入するので、ここは純粋なロジックとしてテストできる。
 * LLM に任せるのは「解釈」だけ。値の安全性は sanitizePatch が保証する。
 */
import { z } from 'zod';
import { type Correction, type Patch, PARAMS, patchSchema, sanitizePatch } from './patch';

export const MAX_INSTRUCTION = 200;
export const MAX_COMMENT = 140;

export const tuneRequestSchema = z.object({
  instruction: z.string().trim().min(1).max(MAX_INSTRUCTION),
  /** 直前までの指示（「もっと」「さっきより」を解釈するための文脈） */
  previous: z.array(z.string().max(MAX_INSTRUCTION)).max(3).default([]),
  /** クライアントが今鳴らしているパッチ。これも外部入力なので後段で再補正する */
  patch: z.unknown().optional(),
});
export type TuneRequest = z.infer<typeof tuneRequestSchema>;

/** LLM に強制する応答の形（Workers AI の JSON Schema モードに渡す） */
export const responseJsonSchema = z.toJSONSchema(
  z.object({
    comment: z.string().describe('one short sentence in Japanese explaining what you changed and why'),
    patch: patchSchema,
  }),
);

function paramDocs(): string {
  return PARAMS.map(({ path, spec }) =>
    spec.kind === 'enum'
      ? `- ${path}: one of ${spec.options.join(' | ')}. ${spec.hint}`
      : `- ${path}: ${spec.min}..${spec.max}${spec.unit ? ` ${spec.unit}` : ''}${spec.scale === 'log' ? ' (perceived logarithmically)' : ''}. ${spec.hint}`,
  ).join('\n');
}

const SYSTEM = `You are a sound designer operating a small subtractive synthesizer.
The user describes a sound in Japanese (often with images, places, moods, or relative edits like "もっと", "少し").
Return the COMPLETE new patch as JSON, starting from the current patch.

Rules:
- Relative instructions ("darker", "もう少し短く") mean: adjust from the current patch, keep everything else.
- Descriptive instructions ("夜の海", "古いゲーム機") mean: design a fitting sound, you may change many parameters.
- Stay inside the documented ranges. Use exact enum strings.
- "comment" is ONE short Japanese sentence (under 60 characters) naming the main knobs you moved and why.
- Output JSON only.

Parameters:
${paramDocs()}`;

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export function buildMessages(base: Patch, instruction: string, previous: string[] = []): ChatMessage[] {
  const context = previous.length ? `Earlier instructions (oldest first): ${previous.map((p) => `「${p}」`).join(' → ')}\n` : '';
  return [
    { role: 'system', content: SYSTEM },
    {
      role: 'user',
      content: `${context}Current patch:\n${JSON.stringify(base)}\n\nInstruction: 「${instruction}」`,
    },
  ];
}

export class ModelOutputError extends Error {}

/** モデル出力（オブジェクト or 文字列、コードフェンス付きもありうる）を取り出す */
export function parseModelOutput(response: unknown): { comment: unknown; patch: unknown } {
  let value: unknown = response;
  if (typeof value === 'object' && value !== null && 'response' in value) {
    value = (value as { response: unknown }).response;
  }
  if (typeof value === 'string') {
    const start = value.indexOf('{');
    const end = value.lastIndexOf('}');
    if (start === -1 || end <= start) throw new ModelOutputError('JSON が見つからない');
    try {
      value = JSON.parse(value.slice(start, end + 1));
    } catch {
      throw new ModelOutputError('JSON として読めない');
    }
  }
  if (typeof value !== 'object' || value === null) throw new ModelOutputError('オブジェクトではない');
  const obj = value as Record<string, unknown>;
  // 包み忘れ（パッチの中身がトップレベルに来る）にも対応する
  if (!('patch' in obj) && PARAMS.some((p) => p.group in obj)) return { comment: obj.comment, patch: obj };
  return { comment: obj.comment, patch: obj.patch };
}

export function cleanComment(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // 制御文字を落とし、長さを切る。表示はテキストノードのみ（innerHTML は使わない）
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > MAX_COMMENT ? `${text.slice(0, MAX_COMMENT)}…` : text;
}

export type TuneResult = {
  patch: Patch;
  comment: string;
  corrections: Correction[];
  attempts: number;
};

export type ModelRunner = (messages: ChatMessage[]) => Promise<unknown>;

/**
 * 1 回目で読めない出力だった場合のみ、エラー内容を添えて 1 回だけ再試行する。
 * 範囲外などの「読めるが不正」な値は再試行せず、補正して返す（補正内容は UI に見せる）。
 */
export async function tune(req: TuneRequest, run: ModelRunner, fallbackBase: Patch): Promise<TuneResult> {
  // クライアントから来た現在パッチも信用しない
  const { patch: base } = sanitizePatch(req.patch, fallbackBase);
  const messages = buildMessages(base, req.instruction, req.previous);

  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const output = await run(messages);
    try {
      const { comment, patch } = parseModelOutput(output);
      const sanitized = sanitizePatch(patch, base);
      return { ...sanitized, comment: cleanComment(comment), attempts: attempt };
    } catch (error) {
      if (!(error instanceof ModelOutputError)) throw error;
      lastError = error;
      messages.push(
        { role: 'assistant', content: typeof output === 'string' ? output.slice(0, 500) : JSON.stringify(output).slice(0, 500) },
        { role: 'user', content: `That was not valid JSON (${error.message}). Reply with the JSON object only.` },
      );
    }
  }
  throw lastError;
}
