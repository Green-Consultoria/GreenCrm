import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { ChartColumn, ClipboardCheck, ClipboardList, DollarSign, FileText, Inbox, Lock, Megaphone, RefreshCw, Settings, Share2, UserCog, ShoppingCart, SlidersHorizontal, SquareCheck, SquareKanban, TriangleAlert, Users } from "lucide-react";
import { useSession } from "./session";
import { CommandPalette, Dock, Header, MenuSheet, type NavItem } from "./shell";
import { AdsPage, RoiPage } from "./pages/ads";
import { ClosingPage } from "./pages/closing";
import { CommissionsPage } from "./pages/commissions";
import { DashboardPage } from "./pages/dashboard";
import { DataQualityPage } from "./pages/data-quality";
import { TriagePage } from "./pages/triage";
import { GradePage, GradesPage, VersionPage } from "./pages/grades";
import { KanbanPage } from "./pages/kanban";
import { LeadRecordPage } from "./pages/lead-record";
import { LeadsPage } from "./pages/leads";
import { MetaLeadsPage, MetaSettingsPage } from "./pages/meta";
import { MyDayPage } from "./pages/my-day";
import { ImportReportPage } from "./pages/import-modal";
import { UsersPage } from "./pages/users";
import { PasswordsPage } from "./pages/passwords";
import { QuotePage, QuotesPage } from "./pages/quotes";
import { RenewalsPage } from "./pages/renewals";
import { SaleRecordPage } from "./pages/sale-record";
import { SalesPage } from "./pages/sales";
import { SettingsPage } from "./pages/settings";
import { TasksPage } from "./pages/tasks";

type Item = NavItem & { show?: boolean };

/** Atalhos do rodapé: os quatro primeiros desta lista que a pessoa abre. O resto fica no menu. */
const DOCK = ["/green_crm/my_day", "/green_crm/leads", "/green_crm/kanban", "/green_crm/sales", "/green_crm/commissions", "/green_meta_leads", "/usuarios"];

const watchConnection = (changed: () => void) => {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
};

const NoAccess = () => <div className="alert alert-warning" role="alert">Seu usuário não tem permissão para acessar esta área. Fale com um administrador.</div>;

export function App() {
  const { me, entered, logout } = useSession();
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState(false);
  const online = useSyncExternalStore(watchConnection, () => navigator.onLine);
  const toggle = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLElement>(null);
  const closeMenu = () => {
    setMenu(false);
    toggle.current?.focus();
  };
  const location = useLocation();
  // Mudou de página: menu e busca saem da frente.
  useEffect(() => {
    setMenu(false);
    setSearch(false);
  }, [location.pathname]);

  // Agrupado por rotina; um grupo sem nada que a pessoa abra não aparece.
  const groups: { title: string; items: Item[] }[] = [
    { title: "Rotina", items: [
      { to: "/green_crm/my_day", label: "Meu dia", icon: ClipboardList, show: me.abilities.viewCrm },
      { to: "/green_crm/triage", label: "Triagem", icon: Inbox, show: me.abilities.viewCrm && me.abilities.transferLeads },
      { to: "/green_crm", label: "Dashboard", icon: ChartColumn, show: me.abilities.viewCrm },
      { to: "/green_crm/leads", label: "Leads", icon: Users, show: me.abilities.viewCrm },
      { to: "/green_crm/kanban", label: "Funil / Kanban", icon: SquareKanban, show: me.abilities.viewCrm },
      { to: "/green_crm/tasks", label: "Tarefas e lembretes", icon: SquareCheck, show: me.abilities.viewCrm },
    ] },
    { title: "Negócios", items: [
      { to: "/green_crm/quotes", label: "Cotações", icon: FileText, show: me.abilities.viewCrm },
      { to: "/green_crm/sales", label: "Vendas", icon: ShoppingCart, show: me.abilities.viewCrm },
      { to: "/green_crm/renewals", label: "Reajustes", icon: RefreshCw, show: me.abilities.viewCrm },
    ] },
    { title: "Financeiro", items: [
      { to: "/green_crm/commissions", label: "Comissões", icon: DollarSign, show: me.abilities.viewCommissions },
      { to: "/green_crm/closing", label: "Fechamento mensal", icon: ClipboardCheck, show: me.abilities.viewCommissions },
      { to: "/green_crm/commission_grades", label: "Grades de comissão", icon: SlidersHorizontal, show: me.abilities.viewCommissions },
    ] },
    { title: "Marketing", items: [
      { to: "/green_crm/ad_campaigns", label: "Gerenciador de anúncios", icon: Megaphone, show: me.abilities.viewMarketing },
      { to: "/green_meta_leads", label: "Leads Meta Ads", icon: Share2, show: me.abilities.metaView },
    ] },
    { title: "Gestão e sistema", items: [
      { to: "/green_crm/data_quality", label: "Dados Pendentes", icon: TriangleAlert, show: me.abilities.viewCrm },
      { to: "/green_crm/passwords", label: "Banco de senhas", icon: Lock, show: me.abilities.viewPasswords },
      { to: "/green_crm/settings/statuses", label: "Configurações", icon: Settings, show: me.abilities.viewCrm },
      { to: "/usuarios", label: "Usuários e permissões", icon: UserCog, show: me.abilities.admin },
    ] },
  ].map((group) => ({ ...group, items: group.items.filter((item) => item.show !== false) })).filter((group) => group.items.length);
  const home = me.abilities.viewCrm ? "/green_crm/my_day" : me.abilities.metaView ? "/green_meta_leads" : me.abilities.admin ? "/usuarios" : "/sem-acesso";
  const blocked = (location.pathname.startsWith("/green_crm") && !me.abilities.viewCrm) || (location.pathname.startsWith("/green_meta_leads") && !me.abilities.metaView)
    || (location.pathname === "/usuarios" && !me.abilities.admin)
    // O menu só mostra o que a pessoa abre; o endereço digitado à mão recebe o mesmo aviso.
    || (location.pathname === "/green_crm/triage" && !me.abilities.transferLeads)
    || (/^\/green_crm\/(commission|closing)/.test(location.pathname) && !me.abilities.viewCommissions)
    || (location.pathname === "/green_crm/passwords" && !me.abilities.viewPasswords)
    || (/^\/green_crm\/(ad|roi)/.test(location.pathname) && !me.abilities.viewMarketing);
  const active = (to: string) =>
    (to === "/green_crm" ? location.pathname === to : location.pathname.startsWith(to.replace("/settings/statuses", "/settings"))) ||
    (to.endsWith("/ad_campaigns") && /^\/green_crm\/(ad|roi)/.test(location.pathname)) ||
    (to.endsWith("/leads") && location.pathname.startsWith("/green_crm/lead/")) ||
    (to.endsWith("/quotes") && location.pathname.startsWith("/green_crm/quote/")) ||
    (to.endsWith("/commission_grades") && location.pathname.startsWith("/green_crm/commission_grade"));

  const visible = groups.flatMap((group) => group.items);
  const dock = DOCK.map((to) => visible.find((item) => item.to === to)).filter((item): item is NavItem => !!item).slice(0, 4);
  const menuActive = visible.some((item) => active(item.to)) && !dock.some((item) => active(item.to));

  // Ctrl K (ou "/" fora de um campo) abre a busca rápida.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test((document.activeElement as HTMLElement | null)?.tagName ?? "") || (document.activeElement as HTMLElement | null)?.isContentEditable;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMenu(false);
        setSearch((value) => !value);
      } else if (event.key === "/" && !typing && ![...document.querySelectorAll("[role=dialog]")].some((layer) => layer.getClientRects().length)) {
        event.preventDefault();
        setSearch(true);
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  return (
    <div className="green-app">
      <a className="green-skip" href="#conteudo" onClick={(e) => { e.preventDefault(); content.current?.focus(); }}>Ir para o conteúdo</a>
      <Header home={home} canSearch onSearch={() => setSearch(true)} onLogout={logout} />
      {!online && <div className="alert alert-warning green-offline" role="status">Sem conexão. O que está na tela pode estar desatualizado; nada é gravado até a conexão voltar.</div>}
      <main id="conteudo" ref={content} tabIndex={-1} className="green-crm-page green-content">
          {/* Quem acabou de entrar num endereço que não é seu vai para o próprio início. */}
          {blocked && home !== "/sem-acesso" && location.pathname !== home && (entered || location.pathname === "/green_crm") ? <Navigate to={home} replace /> : blocked ? <NoAccess /> : (
          <Routes>
            <Route path="/" element={<Navigate to={home} replace />} />
            <Route path="/sem-acesso" element={<NoAccess />} />
            <Route path="/green_crm" element={<DashboardPage />} />
            <Route path="/green_crm/my_day" element={<MyDayPage />} />
            <Route path="/green_crm/triage" element={<TriagePage />} />
            <Route path="/green_crm/index" element={<Navigate to="/green_crm" replace />} />
            <Route path="/green_crm/import_report/:id" element={<ImportReportPage />} />
            <Route path="/usuarios" element={<UsersPage />} />
            <Route path="/green_crm/renewals" element={<RenewalsPage />} />
            <Route path="/green_crm/data_quality" element={<DataQualityPage />} />
            <Route path="/green_crm/ad_campaigns" element={<AdsPage key="campaign" kind="campaign" />} />
            <Route path="/green_crm/ad_sets" element={<AdsPage key="adset" kind="adset" />} />
            <Route path="/green_crm/ads" element={<AdsPage key="ad" kind="ad" />} />
            <Route path="/green_crm/roi" element={<RoiPage />} />
            <Route path="/green_crm/passwords" element={<PasswordsPage />} />
            <Route path="/green_meta_leads" element={<MetaLeadsPage />} />
            <Route path="/green_meta_leads/index" element={<Navigate to="/green_meta_leads" replace />} />
            <Route path="/green_meta_leads/settings" element={<MetaSettingsPage />} />
            <Route path="/green_crm/leads" element={<LeadsPage />} />
            <Route path="/green_crm/lead/:id" element={<LeadRecordPage />} />
            <Route path="/green_crm/kanban" element={<KanbanPage />} />
            <Route path="/green_crm/tasks" element={<TasksPage />} />
            <Route path="/green_crm/quotes" element={<QuotesPage />} />
            <Route path="/green_crm/quote/:id" element={<QuotePage />} />
            <Route path="/green_crm/sales" element={<SalesPage />} />
            <Route path="/green_crm/sales/:id" element={<SaleRecordPage />} />
            <Route path="/green_crm/commissions" element={<CommissionsPage />} />
            <Route path="/green_crm/closing" element={<ClosingPage />} />
            <Route path="/green_crm/commission_grades" element={<GradesPage />} />
            <Route path="/green_crm/commission_grade/:id" element={<GradePage />} />
            <Route path="/green_crm/commission_grade_version/:id" element={<VersionPage />} />
            <Route path="/green_crm/settings/:tab" element={<SettingsPage />} />
            <Route path="*" element={<div className="alert alert-warning">Página não encontrada.</div>} />
          </Routes>
          )}
      </main>
      <Dock items={dock} isActive={active} menuOpen={menu} menuActive={menuActive} toggle={toggle} onMenu={() => { setSearch(false); setMenu(true); }} />
      <MenuSheet groups={groups} isActive={active} open={menu} onClose={closeMenu} />
      {search && <CommandPalette groups={groups} canSearch={me.abilities.viewCrm} onClose={() => setSearch(false)} onLogout={logout} />}
    </div>
  );
}
