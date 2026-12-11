import { createSignal, For, onCleanup, onMount } from 'solid-js';

/** PC キーボードの配列（A 行が白鍵、Q 行が黒鍵） */
const KEYMAP: Record<string, number> = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7,
  KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16,
};
const BLACK = new Set([1, 3, 6, 8, 10]);
const SPAN = 25;

export function Keyboard(props: { onNoteOn: (m: number) => void; onNoteOff: (m: number) => void }) {
  const [base, setBase] = createSignal(48);
  const [held, setHeld] = createSignal<Set<number>>(new Set());
  const keyHeld = new Map<string, number>();
  let pointerNote: number | undefined;

  const on = (m: number) => {
    setHeld((s) => new Set(s).add(m));
    props.onNoteOn(m);
  };
  const off = (m: number) => {
    setHeld((s) => {
      const n = new Set(s);
      n.delete(m);
      return n;
    });
    props.onNoteOff(m);
  };

  const isTyping = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || t.getAttribute('role') === 'slider');
  };

  onMount(() => {
    const down = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return;
      if (e.code === 'KeyZ') return setBase((b) => Math.max(24, b - 12));
      if (e.code === 'KeyX') return setBase((b) => Math.min(84, b + 12));
      const off = KEYMAP[e.code];
      if (off === undefined || keyHeld.has(e.code)) return;
      const m = base() + off;
      keyHeld.set(e.code, m);
      on(m);
    };
    const up = (e: KeyboardEvent) => {
      const m = keyHeld.get(e.code);
      if (m === undefined) return;
      keyHeld.delete(e.code);
      off(m);
    };
    const blur = () => {
      for (const m of keyHeld.values()) off(m);
      keyHeld.clear();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    onCleanup(() => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    });
  });

  const keys = () => Array.from({ length: SPAN }, (_, i) => base() + i);
  const whites = () => keys().filter((m) => !BLACK.has(m % 12));
  const blackLeft = (m: number) => {
    const whiteIndex = keys().filter((k) => k < m && !BLACK.has(k % 12)).length;
    return `calc(${(whiteIndex / whites().length) * 100}% - var(--black-w) / 2)`;
  };

  const press = (m: number) => (e: PointerEvent) => {
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    pointerNote = m;
    on(m);
  };
  const enter = (m: number) => (e: PointerEvent) => {
    if (pointerNote === undefined || e.buttons === 0 || pointerNote === m) return;
    off(pointerNote);
    pointerNote = m;
    on(m);
  };
  const release = () => {
    if (pointerNote === undefined) return;
    off(pointerNote);
    pointerNote = undefined;
  };

  return (
    <div class="keyboard-wrap">
      <div class="octave">
        <button type="button" onClick={() => setBase((b) => Math.max(24, b - 12))} aria-label="オクターブを下げる">
          −
        </button>
        <span>C{base() / 12 - 1}</span>
        <button type="button" onClick={() => setBase((b) => Math.min(84, b + 12))} aria-label="オクターブを上げる">
          +
        </button>
      </div>
      <div class="keyboard" onPointerUp={release} onPointerLeave={release} onPointerCancel={release}>
        <For each={whites()}>
          {(m) => (
            <div
              class="key white"
              classList={{ held: held().has(m) }}
              onPointerDown={press(m)}
              onPointerEnter={enter(m)}
            />
          )}
        </For>
        <For each={keys().filter((m) => BLACK.has(m % 12))}>
          {(m) => (
            <div
              class="key black"
              classList={{ held: held().has(m) }}
              style={{ left: blackLeft(m) }}
              onPointerDown={press(m)}
              onPointerEnter={enter(m)}
            />
          )}
        </For>
      </div>
      <p class="hint">PC キーボード：A〜; で演奏、W E T Y U O P が黒鍵、Z / X でオクターブ</p>
    </div>
  );
}
