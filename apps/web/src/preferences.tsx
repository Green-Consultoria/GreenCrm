/**
 * Preferências de tela (colunas escondidas e itens por página), separadas por usuário neste navegador.
 * Não guardam filtro, busca nem qualquer dado de cliente.
 */
import { useState } from "react";
import { Columns3 } from "lucide-react";
import { useSession } from "./session";

export function usePreference<T>(name: string | undefined, initial: T): [T, (next: T) => void] {
  const { me } = useSession();
  const key = name ? `green.pref.${me.user.id}.${name}` : null;
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = key ? localStorage.getItem(key) : null;
      return saved === null ? initial : (JSON.parse(saved) as T);
    } catch {
      return initial; // preferência corrompida ou navegador sem armazenamento: vale o padrão
    }
  });
  return [value, (next: T) => {
    setValue(next);
    try {
      if (key) localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* sem armazenamento, a escolha vale só enquanto a tela estiver aberta */
    }
  }];
}

/** Lista de colunas com caixas de marcar; a de identificação e as ações ficam sempre visíveis. */
export function ColumnChooser({ titles, hidden, onChange }: { titles: string[]; hidden: string[]; onChange: (hidden: string[]) => void }) {
  return (
    <details
      className="green-columns"
      onKeyDown={(e) => { if (e.key === "Escape") { e.currentTarget.open = false; e.currentTarget.querySelector("summary")!.focus(); } }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
    >
      <summary className="btn btn-default"><Columns3 size={16} /> Colunas{hidden.length ? ` (${titles.filter((t) => !hidden.includes(t)).length}/${titles.length})` : ""}</summary>
      <div className="green-columns-list" role="group" aria-label="Colunas visíveis" tabIndex={-1}>
        {titles.map((title) => (
          <label key={title}>
            <input type="checkbox" checked={!hidden.includes(title)} onChange={(e) => onChange(e.target.checked ? hidden.filter((t) => t !== title) : [...hidden, title])} /> {title}
          </label>
        ))}
        {!!hidden.length && <button type="button" className="btn btn-default btn-sm" onClick={() => onChange([])}>Mostrar todas</button>}
      </div>
    </details>
  );
}
