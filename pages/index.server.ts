import { defineHandler, defineHead } from 'void';

// Web Audio を使うのでブラウザで描画する
export const ssr = false;

export const loader = defineHandler(() => ({}));

export const head = defineHead(() => ({
  title: 'ことばで音色をつくる',
  meta: [{ name: 'description', content: 'ことばで音色をつくるシンセサイザー。解釈は LLM、値はコードが守る。' }],
}));
