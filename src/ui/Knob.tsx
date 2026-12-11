import { createMemo } from 'solid-js';
import { formatValue, fromNorm, toNorm } from './scale';

type Spec = { min: number; max: number; scale: 'lin' | 'log'; step?: number; unit?: string; label: string };

const START = -135;
const SWEEP = 270;
const R = 17;

function arc(fromDeg: number, toDeg: number) {
  const p = (d: number) => {
    const r = ((d - 90) * Math.PI) / 180;
    return `${(22 + R * Math.cos(r)).toFixed(2)} ${(22 + R * Math.sin(r)).toFixed(2)}`;
  };
  const large = toDeg - fromDeg > 180 ? 1 : 0;
  return `M ${p(fromDeg)} A ${R} ${R} 0 ${large} 1 ${p(toDeg)}`;
}

export function Knob(props: {
  spec: Spec;
  value: number;
  defaultValue: number;
  /** LLM が動かしたパラメータ */
  touched: boolean;
  onChange: (v: number) => void;
}) {
  const norm = createMemo(() => Math.min(1, Math.max(0, toNorm(props.spec, props.value))));
  const angle = () => START + norm() * SWEEP;
  const bipolar = () => props.spec.min < 0;

  let startY = 0;
  let startNorm = 0;

  const onPointerDown = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    el.focus();
    startY = e.clientY;
    startNorm = norm();
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) return;
    const sens = e.shiftKey ? 0.0015 : 0.006;
    props.onChange(fromNorm(props.spec, startNorm + (startY - e.clientY) * sens));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const delta = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step }[e.key];
    if (delta === undefined) return;
    e.preventDefault();
    const s = props.spec.step === 1 ? 1 / (props.spec.max - props.spec.min) : delta;
    props.onChange(fromNorm(props.spec, norm() + Math.sign(delta) * Math.max(Math.abs(delta), s)));
  };

  return (
    <div class="knob" classList={{ touched: props.touched }}>
      <div
        class="knob-dial"
        role="slider"
        tabIndex={0}
        aria-label={props.spec.label}
        aria-valuemin={props.spec.min}
        aria-valuemax={props.spec.max}
        aria-valuenow={props.value}
        aria-valuetext={formatValue(props.spec, props.value)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onKeyDown={onKeyDown}
        onDblClick={() => props.onChange(props.defaultValue)}
      >
        <svg viewBox="0 0 44 44" aria-hidden="true">
          <path class="track" d={arc(START, START + SWEEP)} />
          <path
            class="fill"
            d={bipolar() ? arc(Math.min(0, angle()), Math.max(0, angle()) + 0.01) : arc(START, angle() + 0.01)}
          />
          <circle class="cap" cx="22" cy="22" r="11" />
          <line class="pointer" x1="22" y1="22" x2="22" y2="13" transform={`rotate(${angle()} 22 22)`} />
        </svg>
      </div>
      <span class="knob-value">{formatValue(props.spec, props.value)}</span>
      <span class="knob-label">{props.spec.label}</span>
    </div>
  );
}

export function Choice<T extends string>(props: {
  label: string;
  options: readonly T[];
  value: T;
  touched: boolean;
  onChange: (v: T) => void;
  display?: Partial<Record<T, string>>;
}) {
  return (
    <div class="choice" classList={{ touched: props.touched }} role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          type="button"
          role="radio"
          aria-checked={props.value === o}
          classList={{ on: props.value === o }}
          onClick={() => props.onChange(o)}
        >
          {props.display?.[o] ?? o}
        </button>
      ))}
    </div>
  );
}
