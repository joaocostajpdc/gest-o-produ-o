import { ReactNode, SVGProps, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { canManageConfig, canManageUsers, useAuth } from "../contexts/AuthContext";
import { useFeature } from "../contexts/FeaturesContext";
import { IconCadeado, useAccessRequests } from "./AccessRequests";
import { ScanOrderHost } from "./ScanOrderPopup";
import { api } from "../api/client";
import { FeatureTestBanner } from "./FeatureTestBanner";
import { TabsProvider } from "../contexts/TabsContext";
import { TabPanes, TabStrip } from "./TabStrip";
import { Breadcrumb } from "./Breadcrumb";
import logoMark from "../assets/logo-mark.png";
import {
  IconBox,
  IconClipboard,
  IconClose,
  IconDroplet,
  IconLayers,
  IconLogout,
  IconMenu,
  IconPrinter,
  IconRoute,
  IconShoppingCart,
  IconTruck,
  IconUsers,
} from "./icons";

// Ícone do "Ler Código" definido aqui em vez de em icons.tsx, para não ser
// preciso mexer em mais um ficheiro só para um ícone novo.
function IconScan(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M4 8V5a1 1 0 0 1 1-1h3M20 8V5a1 1 0 0 0-1-1h-3M4 16v3a1 1 0 0 0 1 1h3M20 16v3a1 1 0 0 1-1 1h-3" />
      <path d="M7 12h10" />
    </svg>
  );
}

// Ícone do "Pó em Stock" (lata/balde de tinta) — também aqui, pelo mesmo
// motivo do ícone acima.
function IconPaintBucket(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M5 7h14l-1.5 12.5a1.5 1.5 0 0 1-1.5 1.5H8a1.5 1.5 0 0 1-1.5-1.5L5 7Z" />
      <ellipse cx="12" cy="7" rx="7" ry="2.5" />
      <path d="M9 12h6" />
    </svg>
  );
}

// Ícone dos "Pedidos de Vidros" (vidro duplo com caixa de ar).
function IconGlass(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <rect x="4" y="3" width="16" height="18" rx="1" />
      <path d="M9 3v18M15 3v18" />
      <path d="M17.5 7l-1.5 1.5" />
    </svg>
  );
}

// Ícone do "Resumo de Compras" (saco de compras).
function IconCart(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M6 7h12l-1 13H7z" />
      <path d="M9 7a3 3 0 0 1 6 0" />
    </svg>
  );
}

// Ícone dos "Orçamentos" (folha com linhas e €).
function IconFileText(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6M9 17h4" />
    </svg>
  );
}

// Ícone da "Otimização de Corte" (chapa com linhas de corte).
function IconCut(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <rect x="3" y="5" width="18" height="14" rx="1" />
      <path d="M3 12h18M10 5v7M15 12v7" strokeDasharray="2.5 2" />
    </svg>
  );
}

// Ícone dos "Avisos Telegram" (avião de papel).
function IconKey(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <circle cx="8" cy="15" r="4" />
      <path d="M10.8 12.2 20 3M16 7l3 3M14 9l2 2" />
    </svg>
  );
}

function IconSend(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M21 3 3 10.5l7 2.5 2.5 7L21 3Z" />
      <path d="m10 13 4.5-4.5" />
    </svg>
  );
}

// Dashboard de Gestão (2026-11-26).
function IconChartBar(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="3" y="12" width="4" height="9" rx="1" />
      <rect x="10" y="7" width="4" height="14" rx="1" />
      <rect x="17" y="3" width="4" height="18" rx="1" />
    </svg>
  );
}

// Objetivos (2026-10-30).
function IconTarget(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.2" />
    </svg>
  );
}

// Ícones da "Equipa e Frota" (relógio e carrinha).
function IconCalendar(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4M7.5 14h3M13.5 14h3M7.5 17h3" />
    </svg>
  );
}

function IconClock(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}
function IconVan(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M2 17V7a1 1 0 0 1 1-1h11v11" />
      <path d="M14 9h4l4 4v4h-2" />
      <circle cx="7" cy="17.5" r="2" />
      <circle cx="17" cy="17.5" r="2" />
      <path d="M9 17.5h6" />
    </svg>
  );
}

function IconWallet(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="2.5" y="6" width="19" height="13" rx="2" />
      <path d="M2.5 10h19M6.5 15h4" />
    </svg>
  );
}

// Ícone do "Chat" (balão de conversa).
function IconChart(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M3 3v18h18" />
      <path d="M7 15v2M11 11v6M15 8v9M19 5v12" />
    </svg>
  );
}

function IconChat(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M21 12a8 8 0 0 1-11.7 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
    </svg>
  );
}

// Ícone dos "Documentos" (pasta aberta).
function IconFolder(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </svg>
  );
}

// Ícone do "Início" (casa).
function IconHome(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M3 11 12 4l9 7" />
      <path d="M5 10v10h14V10M10 20v-6h4v6" />
    </svg>
  );
}

// Marca "Teste" ao lado de uma aba ainda não aprovada pelo administrador.
function TestBadge() {
  return (
    <span
      className="badge"
      style={{ background: "#d97706", marginLeft: "auto", fontSize: 10, padding: "1px 6px" }}
      title="Só visível para administradores até ser aprovado"
    >
      Teste
    </span>
  );
}

// Ícone dos "Clientes" (pasta de trabalho), para não se confundir com
// "Utilizadores e Permissões".
function IconBriefcase(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18" />
    </svg>
  );
}

// Ícone da "Prospeção" (pessoa com +).
function IconUserPlus(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="10" cy="8" r="4" />
      <path d="M3 20a7 7 0 0 1 14 0M19 8v6M16 11h6" />
    </svg>
  );
}

// Ícone dos "Avisos Semanais" (envelope), diferente do Telegram.
function IconMail(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3.5 6.5 8.5 6 8.5-6" />
    </svg>
  );
}

// Grupo do menu lateral que se pode recolher (2026-12-11). O estado fica
// guardado neste computador. Se a página aberta estiver dentro do grupo,
// ele aparece sempre aberto.
const NAV_GROUPS_KEY = "central_nav_groups";
function readGroups(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(NAV_GROUPS_KEY) || "{}");
  } catch {
    return {};
  }
}
function NavGroup({ id, label, defaultOpen = true, children }: { id: string; label: string; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState<boolean>(() => readGroups()[id] ?? defaultOpen);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(NAV_GROUPS_KEY, JSON.stringify({ ...readGroups(), [id]: next }));
    } catch {
      /* sem armazenamento: não faz mal */
    }
  };
  return (
    <div className={`nav-group${open ? "" : " closed"}`}>
      <button type="button" className="section-label nav-group-toggle" onClick={toggle} aria-expanded={open}>
        <span>{label}</span>
        <svg className="nav-group-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <div className="nav-group-items">{children}</div>
    </div>
  );
}

function initials(name?: string) {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase();
}

export function Layout() {
  const { user, logout } = useAuth();
  const pedidosAcesso = useAccessRequests().pending.length;
  // "Teste" só enquanto ninguém além do administrador tem acesso: dar uma
  // parte a algumas pessoas (Acessos, 2026-12-23) já não é estar em teste.
  const emTeste = (f: { released: boolean; testerUserIds: string[] }) =>
    canManageUsers(user?.role) && !f.released && f.testerUserIds.length === 0;
  // Pó em Stock: enquanto não for aprovado pelo administrador, só aparece
  // no menu dos administradores, com a marca "Teste" (ver FeaturesContext).
  const powderStock = useFeature("powderStock");
  const glassOrders = useFeature("glassOrders");
  const cutPlans = useFeature("cutPlans");
  const planeamento = useFeature("planeamento");
  const ordensServico = useFeature("ordensServico");
  const lerCodigo = useFeature("lerCodigo");
  const materialLacagem = useFeature("materialLacagem");
  const listagens = useFeature("listagens");
  const materialPedir = useFeature("materialPedir");
  const objetivos = useFeature("objetivos");
  // Orçamentos: acesso restrito (João Costa e David Costa), nunca para todos.
  const orcamentos = useFeature("orcamentos");
  const compras = useFeature("compras");
  // Ecrã inicial "Central Minho Ferragens" (em teste só para o administrador):
  // quem o tem vê o novo nome e uma entrada "Início"; as OS passam para
  // /ordens-servico. Os restantes continuam exatamente como estavam.
  const inicio = useFeature("inicio");
  const horas = useFeature("horas");
  const kmViaturas = useFeature("kmViaturas");
  const financeiro = useFeature("financeiro");
  const relatorios = useFeature("relatorios");
  const documentos = useFeature("documentos");
  const clientesFt = useFeature("clientes");
  const prospecao = useFeature("prospecao");
  // Chat interno (2026-10-24): contador de mensagens por ler no menu.
  const chat = useFeature("chat");
  const [chatUnread, setChatUnread] = useState(0);
  useEffect(() => {
    if (!chat.available) return;
    const load = () => api.get<{ total: number }>("/chat/unread").then((r) => setChatUnread(r.total)).catch(() => undefined);
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [chat.available]);
  // Menu lateral recolhido (só ícones) que abre ao passar o rato — pedido do
  // utilizador de 2026-10-20 ("esta barra só quero que apareça quando passo
  // o rato"). Em teste só para o administrador; só em ecrã de computador.
  const menuHover = useFeature("menuHover");
  // Abas como no browser + Início só com os ícones das áreas (2026-10-25).
  // Em teste só para o administrador até ser aprovado.
  const abas = useFeature("abas");
  const appName = inicio.available ? "Central Minho Ferragens" : "Gestão de Produção";
  // Em telemóvel/tablet o menu lateral fica escondido por omissão (vira uma
  // gaveta deslizante aberta pela barra superior); em ecrã de computador o
  // CSS ignora esta flag e o menu está sempre visível.
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();

  // Fecha a gaveta sempre que se navega para outra página.
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  // Nome da página ao passar o rato nos ícones do menu (útil com o menu
  // recolhido só com ícones, 2026-12-11). Usa o texto do próprio link.
  useEffect(() => {
    document.querySelectorAll<HTMLAnchorElement>(".sidebar nav a").forEach((a) => {
      const text = Array.from(a.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? "")
        .join("")
        .trim();
      if (text && a.title !== text) a.title = text;
    });
  });

  // Dentro de um separador da área de trabalho (iframe do próprio programa):
  // só a página, sem menu lateral nem barra do telemóvel (2026-10-24).
  if (typeof window !== "undefined" && window.self !== window.top) {
    return (
      <main className="main-content main-embed">
        <Breadcrumb path={location.pathname} />
        <Outlet />
      </main>
    );
  }

  const isHome = inicio.available && location.pathname === "/";

  // Ecrã inicial: sem menu lateral nem barra do telemóvel; o menu só aparece
  // depois de entrar numa área (pedido do utilizador de 2026-10-20).
  if (isHome && !abas.available) {
    return (
      <>
        <Outlet />
        <ScanOrderHost />
      </>
    );
  }

  const sidebarParts = (
    <>
      <header className="mobile-topbar">
        <button
          className="mobile-menu-btn"
          onClick={() => setMenuOpen(true)}
          aria-label="Abrir menu"
        >
          <IconMenu />
        </button>
        <img src={logoMark} alt="Minho Ferragens" className="mobile-topbar-logo" />
        <span className="mobile-topbar-title">{appName}</span>
      </header>

      {menuOpen && <div className="sidebar-overlay" onClick={() => setMenuOpen(false)} />}

      <aside className={`sidebar${menuOpen ? " open" : ""}`}>
        <div className="sidebar-brand">
          <div className="sidebar-logo">
            <img src={logoMark} alt="Minho Ferragens" />
          </div>
          <div className="sidebar-brand-text">
            <div className="sidebar-brand-name">{inicio.available ? "Central" : "Minho Ferragens"}</div>
            <div className="sidebar-brand-sub">{inicio.available ? "Minho Ferragens" : "Gestão de Produção"}</div>
          </div>
          <button
            className="sidebar-close-btn"
            onClick={() => setMenuOpen(false)}
            aria-label="Fechar menu"
          >
            <IconClose />
          </button>
        </div>

        <nav>
          {/* Menu reorganizado a 2026-12-11 (pedido do João: "organiza melhor
              o programa todo"): menos secções soltas, os mesmos nomes do
              Início e grupos que se podem recolher. As regras de acesso de
              cada entrada são exatamente as de antes. */}
          {inicio.available && (
            <NavLink to="/" end>
              <IconHome /> Início
              {emTeste(inicio) && <TestBadge />}
            </NavLink>
          )}
          {chat.visible && (
            <NavLink to="/chat">
              <IconChat /> Chat
              {chatUnread > 0 && <span className="badge" style={{ marginLeft: "auto", background: "#dc2626", fontSize: 10.5, padding: "1px 7px" }}>{chatUnread}</span>}
              {emTeste(chat) && <TestBadge />}
              {chat.locked && <IconCadeado />}
            </NavLink>
          )}

          {(ordensServico.visible || lerCodigo.visible || planeamento.visible || materialLacagem.visible || cutPlans.visible || listagens.visible) && (
            <NavGroup id="producao" label="Produção">
              {ordensServico.visible && (
                <NavLink to={inicio.available ? "/ordens-servico" : "/"} end>
                  <IconClipboard /> Ordens de Serviço
                  {ordensServico.locked && <IconCadeado />}
                </NavLink>
              )}
              {lerCodigo.visible && (
                <NavLink to="/scan">
                  <IconScan /> Ler Código
                  {lerCodigo.locked && <IconCadeado />}
                </NavLink>
              )}
              {planeamento.visible && (
                <NavLink to="/planeamento">
                  <IconCalendar /> Planeamento Semanal
                  {emTeste(planeamento) && <TestBadge />}
                  {planeamento.locked && <IconCadeado />}
                </NavLink>
              )}
              {materialLacagem.visible && (
                <NavLink to="/material-lacagem">
                  <IconDroplet /> Material em Lacagem
                  {materialLacagem.locked && <IconCadeado />}
                </NavLink>
              )}
              {cutPlans.visible && (
                <NavLink to="/otimizacao-corte">
                  <IconCut /> Otimização de Corte
                  {emTeste(cutPlans) && <TestBadge />}
                  {cutPlans.locked && <IconCadeado />}
                </NavLink>
              )}
              {listagens.visible && (
                <NavLink to="/reports">
                  <IconPrinter /> Listagens Imprimíveis
                  {listagens.locked && <IconCadeado />}
                </NavLink>
              )}
            </NavGroup>
          )}

          {(compras.visible || materialPedir.visible || glassOrders.visible || powderStock.visible) && (
            <NavGroup id="compras" label="Compras">
              {compras.visible && (
                <NavLink to="/compras" end>
                  <IconCart /> Resumo de Compras
                  {emTeste(compras) && <TestBadge />}
                  {compras.locked && <IconCadeado />}
                </NavLink>
              )}
              {materialPedir.visible && (
                <NavLink to="/material-a-pedir">
                  <IconShoppingCart /> Material a Pedir
                  {materialPedir.locked && <IconCadeado />}
                </NavLink>
              )}
              {glassOrders.visible && (
                <NavLink to="/pedidos-vidros">
                  <IconGlass /> Pedidos de Vidros
                  {emTeste(glassOrders) && <TestBadge />}
                  {glassOrders.locked && <IconCadeado />}
                </NavLink>
              )}
              {powderStock.visible && (
                <NavLink to="/po-em-stock">
                  <IconPaintBucket /> Pó em Stock
                  {emTeste(powderStock) && <TestBadge />}
                  {powderStock.locked && <IconCadeado />}
                </NavLink>
              )}
            </NavGroup>
          )}

          {(orcamentos.visible || clientesFt.visible || prospecao.visible) && (
            <NavGroup id="comercial" label="Comercial">
              {clientesFt.visible && (
                <NavLink to="/clientes">
                  <IconBriefcase /> Clientes
                  {emTeste(clientesFt) && <TestBadge />}
                  {clientesFt.locked && <IconCadeado />}
                </NavLink>
              )}
              {prospecao.visible && (
                <NavLink to="/prospecao">
                  <IconUserPlus /> Prospeção
                  {emTeste(prospecao) && <TestBadge />}
                  {prospecao.locked && <IconCadeado />}
                </NavLink>
              )}
              {orcamentos.visible && (
                <NavLink to="/orcamentos">
                  <IconFileText /> Orçamentos
                  {orcamentos.locked && <IconCadeado />}
                </NavLink>
              )}
            </NavGroup>
          )}

          {(horas.visible || kmViaturas.visible) && (
            <NavGroup id="equipa" label="Equipa e Frota">
              {horas.visible && (
                <NavLink to="/controlo-horas">
                  <IconClock /> Controlo de Horas
                  {emTeste(horas) && <TestBadge />}
                  {horas.locked && <IconCadeado />}
                </NavLink>
              )}
              {kmViaturas.visible && (
                <NavLink to="/km-carrinhas">
                  <IconVan /> Km das Carrinhas
                  {emTeste(kmViaturas) && <TestBadge />}
                  {kmViaturas.locked && <IconCadeado />}
                </NavLink>
              )}
            </NavGroup>
          )}

          {(objetivos.visible || relatorios.visible || financeiro.visible || documentos.visible || canManageUsers(user?.role)) && (
            <NavGroup id="gestao" label="Gestão">
              {objetivos.visible && (
                <NavLink to="/objetivos">
                  <IconTarget /> Objetivos
                  {emTeste(objetivos) && <TestBadge />}
                  {objetivos.locked && <IconCadeado />}
                </NavLink>
              )}
              {relatorios.visible && (
                <NavLink to="/relatorios">
                  <IconChart /> Relatório de Produção
                  {relatorios.locked && <IconCadeado />}
                </NavLink>
              )}
              {canManageUsers(user?.role) && (
                <NavLink to="/admin">
                  <IconChartBar /> Dashboard de Gestão
                </NavLink>
              )}
              {financeiro.visible && (
                <NavLink to="/financeiro">
                  <IconWallet /> Cheques passados
                  {financeiro.locked && <IconCadeado />}
                </NavLink>
              )}
              {documentos.visible && (
                <NavLink to="/documentos">
                  <IconFolder /> Catálogos e Tabelas
                  {emTeste(documentos) && <TestBadge />}
                  {documentos.locked && <IconCadeado />}
                </NavLink>
              )}
            </NavGroup>
          )}

          {(canManageConfig(user?.role) || canManageUsers(user?.role)) && (
            <NavGroup id="definicoes" label="Definições" defaultOpen={false}>
              {canManageConfig(user?.role) && (
                <>
                  <NavLink to="/products">
                    <IconBox /> Produtos
                  </NavLink>
                  <NavLink to="/stages">
                    <IconLayers /> Etapas
                  </NavLink>
                  <NavLink to="/production-lines">
                    <IconRoute /> Linhas de Produção
                  </NavLink>
                  <NavLink to="/suppliers">
                    <IconTruck /> Fornecedores
                  </NavLink>
                </>
              )}
              {canManageUsers(user?.role) && (
                <>
                  <NavLink to="/users">
                    <IconUsers /> Utilizadores e Permissões
                  </NavLink>
                  <NavLink to="/acessos">
                    <IconKey /> Acessos
                    {pedidosAcesso > 0 && <span className="badge" style={{ marginLeft: "auto", background: "#dc2626", fontSize: 10.5, padding: "1px 7px" }}>{pedidosAcesso}</span>}
                  </NavLink>
                  <NavLink to="/avisos-telegram">
                    <IconSend /> Avisos Telegram
                  </NavLink>
                  <NavLink to="/emails-automaticos">
                    <IconMail /> Avisos Semanais
                  </NavLink>
                </>
              )}
            </NavGroup>
          )}
        </nav>

        <div className="user-box">
          <div className="avatar">{initials(user?.name)}</div>
          <div className="user-box-text">
            <div className="name">{user?.name}</div>
            <div className="role">{user?.role}</div>
          </div>
          <button onClick={logout} title="Terminar sessão">
            <IconLogout />
          </button>
        </div>
      </aside>
    </>
  );

  const menuHoverBanner = menuHover.available && !menuHover.released && location.pathname === "/ordens-servico" && (
    <FeatureTestBanner featureKey="menuHover" label="o menu lateral que abre ao passar o rato" />
  );

  // Com abas: barra de abas em cima e, por baixo, todas as abas abertas
  // (cada uma com a sua página). O Início continua sem menu lateral.
  if (abas.available) {
    return (
      <TabsProvider>
        <div className="tabs-mode">
          <TabStrip />
          <div className={`app-shell${menuHover.available ? " sb-hover" : ""}${isHome ? " tabs-home" : ""}`}>
            {!isHome && sidebarParts}
            <main className={isHome ? "tabs-home-main" : "main-content"}>
              {!isHome && menuHoverBanner}
              <TabPanes />
            </main>
          </div>
        </div>
      </TabsProvider>
    );
  }

  return (
    <div className={`app-shell${menuHover.available ? " sb-hover" : ""}`}>
      {sidebarParts}
      <main className="main-content">
        {menuHoverBanner}
        <Breadcrumb path={location.pathname} />
        <Outlet />
      </main>
      <ScanOrderHost />
    </div>
  );
}
