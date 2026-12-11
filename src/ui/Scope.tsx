import { onCleanup, onMount } from 'solid-js';

/** 出力波形。音が鳴っていないときは細い線だけ */
export function Scope(props: { analyser: () => AnalyserNode | undefined }) {
  let canvas!: HTMLCanvasElement;

  onMount(() => {
    const ctx = canvas.getContext('2d')!;
    let raf = 0;
    let data = new Float32Array(2048);

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const style = getComputedStyle(canvas);
      ctx.strokeStyle = style.getPropertyValue('--scope-line').trim() || '#222';
      ctx.lineWidth = 1.5;
      ctx.beginPath();

      const a = props.analyser();
      if (!a) {
        ctx.moveTo(0, h / 2);
        ctx.lineTo(w, h / 2);
        ctx.stroke();
        return;
      }
      if (data.length !== a.fftSize) data = new Float32Array(a.fftSize);
      a.getFloatTimeDomainData(data);

      // 立ち上がりのゼロ交差で揃えて、波形を止めて見せる
      let start = 0;
      for (let i = 1; i < data.length / 2; i++) {
        if (data[i - 1] < 0 && data[i] >= 0) {
          start = i;
          break;
        }
      }
      const n = Math.floor(data.length / 2);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * w;
        const y = h / 2 - data[start + i] * (h / 2) * 0.9;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    draw();
    onCleanup(() => cancelAnimationFrame(raf));
  });

  return <canvas ref={canvas} class="scope" aria-hidden="true" />;
}
