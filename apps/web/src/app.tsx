import { useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation } from "react-router";
import { DollarSign, FileText, LogOut, Menu, Settings, ShoppingCart, SlidersHorizontal, SquareCheck, SquareKanban, Users, type LucideIcon } from "lucide-react";
import { useSession } from "./session";
import { CommissionsPage } from "./pages/commissions";
import { GradePage, GradesPage, VersionPage } from "./pages/grades";
import { KanbanPage } from "./pages/kanban";
import { LeadRecordPage } from "./pages/lead-record";
import { LeadsPage } from "./pages/leads";
import { QuotePage, QuotesPage } from "./pages/quotes";
import { SalesPage } from "./pages/sales";
import { SettingsPage } from "./pages/settings";
import { TasksPage } from "./pages/tasks";

interface Item {
  to: string;
  label: string;
  icon: LucideIcon;
  show?: boolean;
}

export function App() {
  const { me, logout } = useSession();
  const [open, setOpen] = useState(false);
  const location = useLocation();

  // Mesma ordem do menu do plugin.
  const menu: Item[] = [
    { to: "/green_crm/leads", label: "Leads", icon: Users },
    { to: "/green_crm/kanban", label: "Funil / Kanban", icon: SquareKanban },
    { to: "/green_crm/tasks", label: "Tarefas e lembretes", icon: SquareCheck, show: me.abilities.viewCrm },
    { to: "/green_crm/quotes", label: "Cotações", icon: FileText },
    { to: "/green_crm/sales", label: "Vendas", icon: ShoppingCart },
    { to: "/green_crm/commissions", label: "Comissões", icon: DollarSign },
    { to: "/green_crm/commission_grades", label: "Grades de comissão", icon: SlidersHorizontal },
    { to: "/green_crm/settings/statuses", label: "Configurações", icon: Settings },
  ];
  const active = (to: string) =>
    location.pathname.startsWith(to.replace("/settings/statuses", "/settings")) ||
    (to.endsWith("/leads") && location.pathname.startsWith("/green_crm/lead/")) ||
    (to.endsWith("/quotes") && location.pathname.startsWith("/green_crm/quote/")) ||
    (to.endsWith("/commission_grades") && location.pathname.startsWith("/green_crm/commission_grade"));

  return (
    <div className="green-layout">
      <nav className={`green-sidebar ${open ? "is-open" : ""}`} aria-label="Menu principal">
        <div className="green-brand">Green CRM</div>
        <ul>
          {menu.filter((item) => item.show !== false).map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} className={active(item.to) ? "active" : ""} onClick={() => setOpen(false)}>
                <item.icon size={17} aria-hidden /> {item.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="green-main">
        <header className="green-topbar">
          <button type="button" className="btn btn-default green-menu-toggle" aria-label="Abrir menu" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Menu size={18} />
          </button>
          <span className="ms-auto">{me.user.name}</span>
          <button type="button" className="btn btn-default btn-sm" onClick={logout}><LogOut size={15} /> Sair</button>
        </header>
        <main className="green-crm-page green-content">
          <Routes>
            <Route path="/" element={<Navigate to="/green_crm/leads" replace />} />
            <Route path="/green_crm" element={<Navigate to="/green_crm/leads" replace />} />
            <Route path="/green_crm/leads" element={<LeadsPage />} />
            <Route path="/green_crm/lead/:id" element={<LeadRecordPage />} />
            <Route path="/green_crm/kanban" element={<KanbanPage />} />
            <Route path="/green_crm/tasks" element={<TasksPage />} />
            <Route path="/green_crm/quotes" element={<QuotesPage />} />
            <Route path="/green_crm/quote/:id" element={<QuotePage />} />
            <Route path="/green_crm/sales" element={<SalesPage />} />
            <Route path="/green_crm/commissions" element={<CommissionsPage />} />
            <Route path="/green_crm/commission_grades" element={<GradesPage />} />
            <Route path="/green_crm/commission_grade/:id" element={<GradePage />} />
            <Route path="/green_crm/commission_grade_version/:id" element={<VersionPage />} />
            <Route path="/green_crm/settings/:tab" element={<SettingsPage />} />
            <Route path="*" element={<div className="alert alert-warning">Página não encontrada.</div>} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
