/** "Ir para cliente", no topo: a mesma busca da lista, já limitada ao alcance de quem procura. */
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { api, qs } from "./api";
import { rememberedLeadFilters } from "./memory";
import { useSession } from "./session";

interface Hit { id: number; client_name: string; client_code: string | null; lead_code: string | null; owner_name: string | null }

export function ClientSearch() {
  const { me } = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<{ data: Hit[]; total: number } | null>(null);
  const clear = () => {
    setTerm("");
    setFound(null);
  };

  useEffect(() => {
    if (term.trim().length < 2) return setFound(null);
    let active = true;
    const timer = setTimeout(async () => {
      const result = await api<{ data: Hit[]; total: number }>(`/leads${qs({ search: term.trim(), limit: 8 })}`).catch(() => null);
      if (active) setFound(result);
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [term]);

  const all = () => {
    rememberedLeadFilters.set(me.user.id, { search: term.trim() });
    clear();
    // A lista lê a busca ao montar: se já estiver aberta, passa por uma rota vazia.
    if (pathname === "/green_crm/leads") void navigate("/green_crm", { replace: true });
    setTimeout(() => void navigate("/green_crm/leads"));
  };

  return (
    <div className="green-client-search position-relative" onKeyDown={(e) => e.key === "Escape" && clear()}>
      <input className="form-control form-control-sm" type="search" aria-label="Ir para cliente" placeholder="Ir para cliente…" value={term} onChange={(e) => setTerm(e.target.value)} />
      {found && (
        <ul className="green-search-results" aria-label="Clientes encontrados">
          {found.data.map((hit) => (
            <li key={hit.id}>
              <button type="button" onClick={() => { clear(); void navigate(`/green_crm/lead/${hit.id}`); }}>
                <strong>{hit.client_name}</strong>
                {/* O mesmo código da coluna "Cod Cliente"; o da oportunidade distingue duas do mesmo cliente. */}
                <span className="d-block small text-off">{[hit.client_code, hit.lead_code, hit.owner_name ?? "sem responsável"].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          ))}
          {!found.data.length && <li className="text-off px-2 py-1">Nenhum cliente no seu alcance.</li>}
          {found.total > found.data.length && <li><button type="button" onClick={all}>Ver os {found.total} na lista</button></li>}
        </ul>
      )}
    </div>
  );
}
