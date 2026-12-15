/** Casca do Green: topo, atalhos no rodapé, menu completo em folha lateral e busca rápida (Ctrl K). */
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { LayoutGrid, LogOut, Moon, Search, Sun, X, type LucideIcon } from "lucide-react";
import { api, qs } from "./api";
import { Logo } from "./logo";
import { rememberedLeadFilters } from "./memory";
import { useSession } from "./session";
import { ThemeButton } from "./theme-button";
import { toggleTheme, useTheme } from "./theme-mode";

export interface NavItem { to: string; label: string; icon: LucideIcon }
export interface NavGroup { title: string; items: NavItem[] }

const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join("").toUpperCase();

export function Header({ home, canSearch, onSearch, onLogout }: { home: string; canSearch: boolean; onSearch: () => void; onLogout: () => void }) {
  const { me } = useSession();
  return (
    <header className="green-top">
      <Link className="green-brand" to={home} aria-label="Green, início"><Logo />green</Link>
      <div className="green-top-actions">
        {canSearch && (
          <button type="button" className="green-search-btn" aria-label="Buscar cliente ou página" aria-keyshortcuts="Control+K" onClick={onSearch}>
            <Search size={18} aria-hidden /><span>Buscar cliente</span><kbd>Ctrl K</kbd>
          </button>
        )}
        <ThemeButton />
        <span className="green-me" title={me.user.name}>
          <span className="green-av" data-t={me.user.id % 4} aria-hidden="true">{initials(me.user.name)}</span>
          <span className="green-user-name">{me.user.name}</span>
        </span>
        <button type="button" className="green-icon-btn green-logout" aria-label="Sair" title="Sair" onClick={onLogout}><LogOut size={19} aria-hidden /></button>
      </div>
    </header>
  );
}

export function Dock({ items, isActive, menuOpen, menuActive, onMenu, toggle }: {
  items: NavItem[];
  isActive: (to: string) => boolean;
  menuOpen: boolean;
  menuActive: boolean;
  onMenu: () => void;
  toggle: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <nav className="green-dock" aria-label="Atalhos">
      {items.map((item) => (
        <Link key={item.to} to={item.to} aria-label={item.label} title={item.label} aria-current={isActive(item.to) ? "page" : undefined}>
          <item.icon size={22} aria-hidden /><span>{item.label}</span>
        </Link>
      ))}
      <button ref={toggle} type="button" aria-label="Abrir menu" title="Menu" aria-expanded={menuOpen} aria-haspopup="dialog" aria-current={menuActive ? "page" : undefined} onClick={onMenu}>
        <LayoutGrid size={22} aria-hidden /><span>Menu</span>
      </button>
    </nav>
  );
}

/** Prende o Tab dentro da camada e fecha com Esc. */
function useLayer(layer: RefObject<HTMLElement | null>, onClose: () => void, first: string, open = true) {
  useEffect(() => {
    if (!open) return;
    const node = layer.current!;
    node.querySelector<HTMLElement>(first)?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") return onClose();
      if (event.key !== "Tab") return;
      const items = [...node.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input:not(:disabled)")].filter((item) => item.offsetParent !== null);
      const edge = event.shiftKey ? items[0] : items.at(-1);
      if (document.activeElement !== edge && node.contains(document.activeElement)) return;
      event.preventDefault();
      (event.shiftKey ? items.at(-1) : items[0])?.focus();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [layer, onClose, first, open]);
}

/** Fica sempre na página (oculto quando fechado): quem lê a página vê os itens que a pessoa pode abrir. */
export function MenuSheet({ groups, isActive, open, onClose }: { groups: NavGroup[]; isActive: (to: string) => boolean; open: boolean; onClose: () => void }) {
  const panel = useRef<HTMLElement>(null);
  useLayer(panel, onClose, "nav a", open);
  return (
    <div className="green-layer" hidden={!open}>
      <div className="green-scrim" aria-hidden="true" onClick={onClose} />
      <aside ref={panel} className="green-sheet" role="dialog" aria-modal="true" aria-label="Menu">
        <div className="green-handle" aria-hidden="true" />
        <div className="green-sheet-head">
          <span className="green-sheet-title">Menu</span>
          <button type="button" className="green-icon-btn" aria-label="Fechar menu" onClick={onClose}><X size={20} aria-hidden /></button>
        </div>
        <nav aria-label="Menu principal">
          {groups.map((group) => (
            <section key={group.title} className="green-nav-group">
              <h2 className="green-nav-title" id={`menu-${group.title}`}>{group.title}</h2>
              <ul aria-labelledby={`menu-${group.title}`}>
                {group.items.map((item) => (
                  <li key={item.to}>
                    <NavLink to={item.to} end={item.to === "/green_crm"} className={isActive(item.to) ? "active" : ""} onClick={onClose}>
                      <item.icon size={18} aria-hidden /><span>{item.label}</span>
                    </NavLink>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </nav>
      </aside>
    </div>
  );
}

interface Hit { id: number; client_name: string; client_code: string | null; lead_code: string | null; owner_name: string | null }
interface Entry { key: string; run: () => void }

/** Busca rápida: clientes (no alcance de quem procura), páginas e ações. Abre com Ctrl K ou "/". */
export function CommandPalette({ groups, canSearch, onClose, onLogout }: { groups: NavGroup[]; canSearch: boolean; onClose: () => void; onLogout: () => void }) {
  const { me } = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const theme = useTheme();
  const layer = useRef<HTMLDivElement>(null);
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<{ data: Hit[]; total: number } | null>(null);
  const [selected, setSelected] = useState(0);
  useLayer(layer, onClose, "input");

  useEffect(() => {
    if (!canSearch || term.trim().length < 2) {
      setFound(null);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      const result = await api<{ data: Hit[]; total: number }>(`/leads${qs({ search: term.trim(), limit: 8 })}`).catch(() => null);
      if (active) setFound(result);
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [term, canSearch]);

  const go = (path: string) => () => { onClose(); void navigate(path); };
  const all = () => {
    rememberedLeadFilters.set(me.user.id, { search: term.trim() });
    onClose();
    // A lista lê a busca ao montar: se já estiver aberta, passa por uma rota vazia.
    if (pathname === "/green_crm/leads") void navigate("/green_crm", { replace: true });
    setTimeout(() => void navigate("/green_crm/leads"));
  };

  const needle = plain(term.trim());
  const clients = found?.data ?? [];
  const pages = useMemo(() => groups.flatMap((group) => group.items).filter((item) => !needle || plain(item.label).includes(needle)), [groups, needle]);
  const actions = [
    { key: "tema", label: theme === "dark" ? "Usar tema claro" : "Usar tema escuro", icon: theme === "dark" ? Sun : Moon, run: () => { onClose(); toggleTheme(); } },
    { key: "sair", label: "Sair", icon: LogOut, run: () => { onClose(); onLogout(); } },
  ].filter((action) => !needle || plain(action.label).includes(needle));

  // Uma só ordem para o teclado: clientes, "ver todos", páginas, ações.
  const entries: Entry[] = [
    ...clients.map((hit) => ({ key: `c${hit.id}`, run: go(`/green_crm/lead/${hit.id}`) })),
    ...(found && found.total > clients.length ? [{ key: "todos", run: all }] : []),
    ...pages.map((item) => ({ key: item.to, run: go(item.to) })),
    ...actions.map((action) => ({ key: action.key, run: action.run })),
  ];
  const at = Math.min(selected, Math.max(entries.length - 1, 0));
  const current = entries[at]?.key;
  useEffect(() => {
    setSelected(0);
  }, [term]);
  useEffect(() => {
    layer.current?.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const keys = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") { setSelected(Math.min(at + 1, entries.length - 1)); event.preventDefault(); }
    if (event.key === "ArrowUp") { setSelected(Math.max(at - 1, 0)); event.preventDefault(); }
    if (event.key === "Enter" && entries[at]) { event.preventDefault(); entries[at].run(); }
  };
  const mark = (key: string) => ({ "aria-current": current === key ? ("true" as const) : undefined, onMouseMove: () => setSelected(entries.findIndex((entry) => entry.key === key)) });

  return (
    <div className="green-layer green-layer-cmd">
      <div className="green-scrim" aria-hidden="true" onClick={onClose} />
      <div ref={layer} className="green-cmd" role="dialog" aria-modal="true" aria-label="Busca rápida">
        <div className="green-cmd-in">
          <Search size={20} aria-hidden />
          <input type="search" aria-label="Ir para cliente ou página" placeholder={canSearch ? "Cliente, página ou ação" : "Página ou ação"} autoComplete="off" value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={keys} />
          <kbd>Esc</kbd>
        </div>
        <div className="green-cmd-list">
          {canSearch && found && (
            <section>
              <div className="green-cmd-group">Clientes</div>
              <ul aria-label="Clientes encontrados">
                {clients.map((hit) => (
                  <li key={hit.id}>
                    <button type="button" onClick={go(`/green_crm/lead/${hit.id}`)} {...mark(`c${hit.id}`)}>
                      <span className="green-av" data-t={hit.id % 4} aria-hidden="true">{initials(hit.client_name)}</span>
                      <span className="green-cmd-text">
                        <strong>{hit.client_name}</strong>
                        {/* O mesmo código da coluna "Cod Cliente"; o da oportunidade distingue duas do mesmo cliente. */}
                        <small>{[hit.client_code, hit.lead_code, hit.owner_name ?? "sem responsável"].filter(Boolean).join(" · ")}</small>
                      </span>
                    </button>
                  </li>
                ))}
                {!clients.length && <li className="green-cmd-none">Nenhum cliente no seu alcance.</li>}
                {found.total > clients.length && <li><button type="button" onClick={all} {...mark("todos")}><span className="green-cmd-text"><strong>Ver os {found.total} na lista</strong></span></button></li>}
              </ul>
            </section>
          )}
          {!!pages.length && (
            <section>
              <div className="green-cmd-group">Ir para</div>
              <ul aria-label="Páginas">
                {pages.map((item) => (
                  <li key={item.to}><button type="button" onClick={go(item.to)} {...mark(item.to)}><span className="green-cmd-ic"><item.icon size={18} aria-hidden /></span><span className="green-cmd-text"><strong>{item.label}</strong></span></button></li>
                ))}
              </ul>
            </section>
          )}
          {!!actions.length && (
            <section>
              <div className="green-cmd-group">Ações</div>
              <ul aria-label="Ações">
                {actions.map((action) => (
                  <li key={action.key}><button type="button" onClick={action.run} {...mark(action.key)}><span className="green-cmd-ic"><action.icon size={18} aria-hidden /></span><span className="green-cmd-text"><strong>{action.label}</strong></span></button></li>
                ))}
              </ul>
            </section>
          )}
          {!entries.length && !found && <div className="green-cmd-none">Nada encontrado. Tente outro nome.</div>}
        </div>
      </div>
    </div>
  );
}
