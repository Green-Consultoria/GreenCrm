/** Botão de trocar entre tema claro e escuro (no topo e na tela de entrada). */
import { useRef } from "react";
import { Moon, Sun } from "lucide-react";
import { toggleTheme, useTheme } from "./theme-mode";

export function ThemeButton() {
  const theme = useTheme();
  const button = useRef<HTMLButtonElement>(null);
  return (
    <button ref={button} type="button" className="green-icon-btn" aria-label={theme === "dark" ? "Usar tema claro" : "Usar tema escuro"} onClick={() => toggleTheme(button.current)}>
      {theme === "dark" ? <Sun size={20} aria-hidden /> : <Moon size={20} aria-hidden />}
    </button>
  );
}
