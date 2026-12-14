/** Escolha por busca: os resultados vêm do servidor, a lista inteira nunca vai para a tela. */
import { useEffect, useState } from "react";
import { CircleX } from "lucide-react";

export interface SearchItem { id: number; text: string }

export function SearchBox<T extends SearchItem>({ label, find, selected, onSelect }: { label: string; find: (term: string) => Promise<T[]>; selected: T | null; onSelect: (item: T | null) => void }) {
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<T[] | null>(null);
  useEffect(() => {
    if (!term.trim()) return setResults(null);
    let active = true;
    const timer = setTimeout(async () => {
      const found = await find(term.trim()).catch(() => [] as T[]);
      if (active) setResults(found);
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [term, find]); // "find" é declarada fora do componente, então só o termo repete a busca

  if (selected) {
    return (
      <div className="d-flex gap-2 align-items-center green-search-selected">
        <span className="flex-grow-1">{selected.text}</span>
        <button type="button" className="btn btn-default btn-sm" aria-label={`Limpar ${label}`} onClick={() => onSelect(null)}><CircleX size={14} /></button>
      </div>
    );
  }
  return (
    <div className="position-relative">
      <input className="form-control" type="search" aria-label={label} placeholder="Digite para buscar…" value={term} onChange={(e) => setTerm(e.target.value)} />
      {results && (
        <ul className="green-search-results">
          {results.map((item) => (
            <li key={item.id}><button type="button" onClick={() => { onSelect(item); setTerm(""); setResults(null); }}>{item.text}</button></li>
          ))}
          {!results.length && <li className="text-off px-2 py-1">Nenhum resultado</li>}
          {results.length >= 30 && <li className="text-off px-2 py-1 small">Mostrando os 30 primeiros. Digite mais para refinar.</li>}
        </ul>
      )}
    </div>
  );
}
