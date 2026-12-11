import { batch, createSignal, For, onCleanup, Show } from 'solid-js';
import { fetch, FetchError } from 'void/client';
import { SynthEngine } from '../engine';
import {
  type Correction,
  DEFAULT_PATCH,
  diffPatch,
  getParam,
  type GroupKey,
  type ParamPath,
  type Patch,
  PARAMS,
  setParam,
} from '../patch';
import { MAX_INSTRUCTION } from '../tune';
import { Keyboard } from './Keyboard';
import { Choice, Knob } from './Knob';
import { lerpPatch } from './scale';
import { Scope } from './Scope';

type Step = { instruction: string; comment: string; patch: Patch; corrections: Correction[] };

const MODULES: { title: string; group: GroupKey }[] = [
  { title: 'OSC 1', group: 'osc1' },
  { title: 'OSC 2', group: 'osc2' },
  { title: 'NOISE', group: 'noise' },
  { title: 'FILTER', group: 'filter' },
  { title: 'FILTER ENV', group: 'filterEnv' },
  { title: 'AMP ENV', group: 'ampEnv' },
  { title: 'LFO', group: 'lfo' },
  { title: 'DRIVE', group: 'drive' },
  { title: 'DELAY', group: 'delay' },
  { title: 'REVERB', group: 'reverb' },
  { title: 'MASTER', group: 'master' },
];

const ENUM_LABELS: Record<string, string> = {
  sine: 'SIN', triangle: 'TRI', sawtooth: 'SAW', square: 'SQR',
  lowpass: 'LP', highpass: 'HP', bandpass: 'BP',
  off: 'OFF', pitch: 'PITCH', filter: 'FILT', amp: 'AMP',
};

const EXAMPLES = ['冬の夕方の防災無線', '水の中で鳴るオルゴール', '古いゲーム機の勇者', '霧の朝の汽笛', 'もっと暗く', '少しだけ遠くに'];

const REASONS: Record<Correction['reason'], string> = {
  clamped: '範囲外を端に寄せた',
  coerced: '型を直した',
  invalid: '解釈できず元に戻した',
  rounded: '整数に丸めた',
  silent: '無音になるので戻した',
};

const fmt = (v: unknown) => (typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : JSON.stringify(v));

export function SynthApp(props: { initial?: { patch: Patch; prompts: string[] } }) {
  const startPatch = props.initial?.patch ?? DEFAULT_PATCH;
  const [patch, setPatchSignal] = createSignal<Patch>(startPatch);
  const [touched, setTouched] = createSignal<Set<ParamPath>>(new Set());
  const [history, setHistory] = createSignal<Step[]>([
    {
      instruction: props.initial ? props.initial.prompts.join(' → ') || '共有されたパッチ' : '初期パッチ',
      comment: '',
      patch: startPatch,
      corrections: [],
    },
  ]);
  const [cursor, setCursor] = createSignal(0);
  const [text, setText] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal('');
  const [autoPreview, setAutoPreview] = createSignal(true);
  const [shareUrl, setShareUrl] = createSignal('');
  const [analyser, setAnalyser] = createSignal<AnalyserNode>();
  const prompts = () => props.initial?.prompts ?? [];

  let engine: SynthEngine | undefined;
  let raf = 0;

  const ensureEngine = () => {
    if (!engine) {
      engine = new SynthEngine(patch());
      setAnalyser(engine.analyser);
    }
    void engine.resume();
    return engine;
  };
  onCleanup(() => {
    cancelAnimationFrame(raf);
    void engine?.close();
  });

  const apply = (p: Patch) => {
    setPatchSignal(p);
    engine?.setPatch(p);
  };

  /** ノブが目的の値へ動いていく様子を見せる */
  const animateTo = (target: Patch, ms = 750) => {
    cancelAnimationFrame(raf);
    const from = patch();
    const t0 = performance.now();
    const frame = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      apply(lerpPatch(from, target, t));
      if (t < 1) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  };

  const instructionsSoFar = () =>
    history()
      .slice(1, cursor() + 1)
      .map((s) => s.instruction);

  const submit = async (instruction: string) => {
    const value = instruction.trim();
    if (!value || busy()) return;
    const e = ensureEngine(); // ユーザー操作の中で AudioContext を起こしておく
    setBusy(true);
    setError('');
    setShareUrl('');
    try {
      const result = await fetch('/api/tune', {
        method: 'POST',
        body: {
          instruction: value,
          previous: [...prompts(), ...instructionsSoFar()].slice(-3),
          patch: patch(),
        },
      });
      const next = result.patch as Patch;
      const changed = diffPatch(patch(), next);
      batch(() => {
        const step: Step = { instruction: value, comment: result.comment, patch: next, corrections: result.corrections as Correction[] };
        setHistory((h) => [...h.slice(0, cursor() + 1), step]);
        setCursor((c) => c + 1);
        setTouched(new Set(changed));
        setText('');
      });
      animateTo(next);
      if (autoPreview()) setTimeout(() => e.playPhrase(), 350);
    } catch (err) {
      const data = err instanceof FetchError ? (err.data as { error?: string; message?: string } | undefined) : undefined;
      setError(data?.error ?? data?.message ?? '通信に失敗しました。もう一度試してください。');
    } finally {
      setBusy(false);
    }
  };

  const goTo = (i: number) => {
    setCursor(i);
    setTouched(new Set(diffPatch(patch(), history()[i].patch)));
    animateTo(history()[i].patch, 400);
  };

  const manual = (path: ParamPath, v: number | string) => {
    cancelAnimationFrame(raf);
    setTouched((s) => {
      if (!s.has(path)) return s;
      const n = new Set(s);
      n.delete(path);
      return n;
    });
    apply(setParam(patch(), path, v));
  };

  const share = async () => {
    setError('');
    try {
      const { id } = await fetch('/api/patches', {
        method: 'POST',
        body: { patch: patch(), prompts: [...prompts(), ...instructionsSoFar()].slice(-30) },
      });
      const url = `${location.origin}/p/${id}`;
      setShareUrl(url);
      await navigator.clipboard?.writeText(url).catch(() => {});
    } catch {
      setError('保存に失敗しました。');
    }
  };

  const current = () => history()[cursor()];

  return (
    <main class="app">
      <header class="masthead">
        <div class="brand">
          <span class="brand-ja">言霊</span>
          <span class="brand-en">KOTODAMA&nbsp;SYNTH</span>
        </div>
        <p class="lead">
          ことばで音色をつくるシンセサイザー。ことばを解釈するのは LLM、値を守るのはコード。
        </p>
      </header>

      <section class="prompt" aria-label="音色の指示">
        <form
          class="prompt-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(text());
          }}
        >
          <input
            class="prompt-input"
            value={text()}
            onInput={(e) => setText(e.currentTarget.value)}
            placeholder="どんな音？ たとえば「霧の朝の汽笛」"
            maxLength={MAX_INSTRUCTION}
            aria-label="どんな音にしたいか"
            disabled={busy()}
          />
          <button class="prompt-submit" type="submit" disabled={busy() || !text().trim()}>
            {busy() ? '調律中…' : '鳴らす'}
          </button>
        </form>
        <div class="examples">
          <For each={EXAMPLES}>
            {(ex) => (
              <button type="button" class="chip" disabled={busy()} onClick={() => void submit(ex)}>
                {ex}
              </button>
            )}
          </For>
        </div>

        <div class="readout" aria-live="polite">
          <Show when={error()}>
            <p class="error">{error()}</p>
          </Show>
          <Show when={!error() && current().comment}>
            <p class="comment">
              <span class="quote">「{current().instruction}」</span>
              {current().comment}
            </p>
          </Show>
          <Show when={!error() && current().corrections.length > 0}>
            <details class="corrections">
              <summary>LLM の出力を {current().corrections.length} 件補正</summary>
              <ul>
                <For each={current().corrections}>
                  {(c) => (
                    <li>
                      <code>{c.path}</code> {fmt(c.from)} → {fmt(c.to)}（{REASONS[c.reason]}）
                    </li>
                  )}
                </For>
              </ul>
            </details>
          </Show>
        </div>
      </section>

      <section class="instrument" aria-label="シンセサイザー">
        <div class="scope-row">
          <Scope analyser={analyser} />
          <div class="transport">
            <button type="button" onClick={() => ensureEngine().playPhrase()}>
              試聴
            </button>
            <button type="button" onClick={() => engine?.allNotesOff()}>
              止める
            </button>
            <label class="toggle">
              <input type="checkbox" checked={autoPreview()} onChange={(e) => setAutoPreview(e.currentTarget.checked)} />
              変えたら試聴
            </label>
          </div>
        </div>

        <div class="panel">
          <For each={MODULES}>
            {(m) => (
              <fieldset class="module" classList={{ wide: m.group === 'filter' || m.group.endsWith('Env') }}>
                <legend>{m.title}</legend>
                <div class="controls">
                  <For each={PARAMS.filter((p) => p.group === m.group)}>
                    {(p) =>
                      p.spec.kind === 'enum' ? (
                        <Choice
                          label={`${m.title} ${p.spec.label}`}
                          options={p.spec.options}
                          value={getParam(patch(), p.path) as string}
                          touched={touched().has(p.path)}
                          display={ENUM_LABELS}
                          onChange={(v) => manual(p.path, v)}
                        />
                      ) : (
                        <Knob
                          spec={p.spec}
                          value={getParam(patch(), p.path) as number}
                          defaultValue={getParam(DEFAULT_PATCH, p.path) as number}
                          touched={touched().has(p.path)}
                          onChange={(v) => manual(p.path, v)}
                        />
                      )
                    }
                  </For>
                </div>
              </fieldset>
            )}
          </For>
        </div>

        <Keyboard onNoteOn={(m) => ensureEngine().noteOn(m)} onNoteOff={(m) => engine?.noteOff(m)} />
      </section>

      <section class="history" aria-label="履歴">
        <div class="history-head">
          <h2>ことばの履歴</h2>
          <button type="button" class="share" onClick={() => void share()}>
            この音を共有
          </button>
        </div>
        <Show when={shareUrl()}>
          <p class="share-url">
            リンクをコピーしました：<a href={shareUrl()}>{shareUrl()}</a>
          </p>
        </Show>
        <ol>
          <For each={history()}>
            {(s, i) => (
              <li classList={{ active: i() === cursor() }}>
                <button type="button" onClick={() => goTo(i())}>
                  <span class="step-no">{String(i()).padStart(2, '0')}</span>
                  <span class="step-text">{s.instruction}</span>
                </button>
              </li>
            )}
          </For>
        </ol>
      </section>

      <footer class="colophon">
        Void + Solid + Workers AI（Llama 3.3 70B）／ LLM は JSON スキーマに沿ってパラメータを返し、範囲外の値はコード側で補正しています。
      </footer>
    </main>
  );
}
