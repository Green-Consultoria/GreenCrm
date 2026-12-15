/** Tema claro ou escuro. A escolha fica neste aparelho; sem escolha vale o tema do sistema (ver public/tema.js). */
import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
const KEY = "green-theme";
const listeners = new Set<() => void>();

export const currentTheme = (): Theme => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

export function setTheme(theme: Theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.bsTheme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* sem armazenamento: vale só nesta visita */
  }
  document.getElementById("metaTheme")?.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg").trim());
  listeners.forEach((listener) => listener());
}

/** Troca o tema; onde o navegador sabe, a cor nova se abre em círculo a partir do botão. */
export function toggleTheme(origin?: HTMLElement | null) {
  const next: Theme = currentTheme() === "dark" ? "light" : "dark";
  const start = (document as any).startViewTransition?.bind(document);
  if (!start || !origin || matchMedia("(prefers-reduced-motion: reduce)").matches) return setTheme(next);
  const box = origin.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  start(() => setTheme(next)).ready.then(() => {
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 520, easing: "cubic-bezier(.65,0,.25,1)", pseudoElement: "::view-transition-new(root)" },
    );
  }).catch(() => undefined);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useTheme = () => useSyncExternalStore(subscribe, currentTheme);
