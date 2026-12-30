/** Fundo do Green: brilhos verdes que derivam devagar e curvas de nível em movimento lento por cima.
 * Só enfeite: não recebe clique nem leitor de tela. */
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
    // Traço mais forte perto dos morros, que somem nas bordas da tela.
    let minor: CanvasGradient | string = "";
    let major: CanvasGradient | string = "";

    const shade = (strength: number) => {
      const gradient = context.createLinearGradient(0, 0, width, 0);
      gradient.addColorStop(0, `rgba(${color},${strength * 0.35})`);
      gradient.addColorStop(0.3, `rgba(${color},${strength * 0.8})`);
      gradient.addColorStop(0.72, `rgba(${color},${strength * 1.15})`);
      gradient.addColorStop(1, `rgba(${color},${strength * 0.55})`);
      return gradient;
    };

    // Dois morros: um grande à direita e um menor à esquerda, que respiram em tempos diferentes.
    const hill = (x: number, at: number, spread: number, lift: number) => Math.exp(-((x - at) ** 2) / (2 * spread * spread)) * lift;

    const draw = (time: number) => {
      if (!width) return;
      context.clearRect(0, 0, width, height);
      const gap = width < 700 ? 20 : 24;
      const lines = Math.ceil((height * 0.9) / gap) + 3;
      const step = width < 700 ? 18 : 14;
      const bigX = width * (width < 700 ? 0.82 : 0.72);
      const bigW = Math.max(170, width * 0.16);
      const smallX = width * 0.2;
      const smallW = Math.max(120, width * 0.1);
      for (let i = 0; i < lines; i++) {
        const base = -40 + i * gap;
        const strong = i % 5 === 0;
        context.beginPath();
        for (let x = -20; x <= width + 20; x += step) {
          const rise = hill(x, bigX, bigW, (70 - i * 1.7) * Math.sin(0.3 * i + time * 0.00008))
            + hill(x, smallX, smallW, (38 - i * 1.1) * Math.sin(0.42 * i - time * 0.00011 + 1.4));
          const y = base + 20 * Math.sin(x * 0.0034 + time * 0.00009 + i * 0.5) + 10 * Math.sin(x * 0.0091 - time * 0.00013 + i * 1.27)
            + 4 * Math.sin(x * 0.02 + time * 0.00005 + i * 2.3) - rise;
          if (x === -20) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.strokeStyle = strong ? major : minor;
        context.lineWidth = strong ? 1.3 : 0.85;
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
      minor = shade(alpha);
      major = shade(alpha * 2);
      draw(performance.now());
    };
    const loop = (time: number) => {
      // Com uma janela aberta o fundo fica desfocado atrás dela: parar o desenho poupa repintar a tela toda a cada quadro.
      if (time - last > 40 && !document.querySelector("[aria-modal='true']")) {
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

  return (
    <>
      <div className="green-aurora" aria-hidden="true"><i /><i /><i /></div>
      <canvas ref={canvas} className="green-contour" aria-hidden="true" />
    </>
  );
}
