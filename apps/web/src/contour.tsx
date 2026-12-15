/** Fundo do Green: curvas de nível em movimento lento. Só enfeite: não recebe clique nem leitor de tela. */
import { useEffect, useRef } from "react";
import { useTheme } from "./theme-mode";

export function ContourBackground() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useTheme();

  useEffect(() => {
    const element = canvas.current!;
    const context = element.getContext("2d");
    if (!context) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const style = getComputedStyle(document.documentElement);
    const color = style.getPropertyValue("--contour").trim();
    const alpha = parseFloat(style.getPropertyValue("--contour-a"));
    let width = 0;
    let height = 0;
    let last = 0;
    let frame = 0;

    const draw = (time: number) => {
      if (!width) return;
      context.clearRect(0, 0, width, height);
      const lines = Math.ceil((height * 0.8) / 22) + 2;
      const step = width < 700 ? 18 : 14;
      const hillX = width * (width < 700 ? 0.85 : 0.74);
      const hillW = Math.max(160, width * 0.17);
      for (let i = 0; i < lines; i++) {
        const base = -30 + i * 22;
        const major = i % 5 === 0;
        context.beginPath();
        for (let x = -20; x <= width + 20; x += step) {
          const hill = Math.exp(-((x - hillX) ** 2) / (2 * hillW * hillW)) * (64 - i * 1.6) * Math.sin(0.32 * i + time * 0.00009);
          const y = base + 22 * Math.sin(x * 0.0037 + time * 0.0001 + i * 0.5) + 11 * Math.sin(x * 0.0094 - time * 0.00014 + i * 1.27)
            + 5 * Math.sin(x * 0.021 + time * 0.00006 + i * 2.3) - hill;
          if (x === -20) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.strokeStyle = `rgba(${color},${major ? alpha * 1.9 : alpha})`;
        context.lineWidth = major ? 1.25 : 0.9;
        context.stroke();
      }
    };
    const resize = () => {
      const ratio = Math.min(devicePixelRatio || 1, 2);
      width = innerWidth;
      height = innerHeight;
      element.width = width * ratio;
      element.height = height * ratio;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw(performance.now());
    };
    const loop = (time: number) => {
      if (time - last > 40) {
        draw(time);
        last = time;
      }
      frame = requestAnimationFrame(loop);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (!document.hidden && !reduce.matches) frame = requestAnimationFrame(loop);
    };
    resize();
    run();
    addEventListener("resize", resize);
    document.addEventListener("visibilitychange", run);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", run);
    };
  }, [theme]);

  return <canvas ref={canvas} className="green-contour" aria-hidden="true" />;
}
