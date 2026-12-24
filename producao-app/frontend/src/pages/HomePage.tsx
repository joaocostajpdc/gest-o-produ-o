import { ReactNode, useEffect, useState } from "react";
import { api } from "../api/client";
import { Link, useSearchParams } from "react-router-dom";
import { useTabs } from "../contexts/TabsContext";
import { canManageConfig, canManageUsers, useAuth } from "../contexts/AuthContext";
import { IconCadeado } from "../components/AccessRequests";
import { useFeature } from "../contexts/FeaturesContext";
import { FeatureTestBanner } from "../components/FeatureTestBanner";
import logoMark from "../assets/logo-mark.png";
import { HomepageCentral } from "./HomepageCentral";

// ============================================================================
// Ecrã inicial "Central Minho Ferragens" — pedido do utilizador de 2026-10-20.
// Ecrã de entrada sem menu lateral (o menu só aparece depois de entrar numa
// área), com barra superior própria, resumo das ordens e mosaicos agrupados
// por área: Produção, Compras e Orçamentação. Fica em teste só para o
// administrador até ser aprovado (feature "inicio").
// ============================================================================

const S = {
  width: 22,
  height: 22,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

const icons = {
  planeamento: <svg {...S}><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4M7.5 14h3M13.5 14h3M7.5 17h3" /></svg>,
  os: <svg {...S}><rect x="6" y="4" width="12" height="17" rx="2" /><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3" /></svg>,
  scan: <svg {...S}><path d="M4 8V5a1 1 0 0 1 1-1h3M20 8V5a1 1 0 0 0-1-1h-3M4 16v3a1 1 0 0 0 1 1h3M20 16v3a1 1 0 0 1-1 1h-3" /><path d="M7 12h10" /></svg>,
  cut: <svg {...S}><rect x="3" y="5" width="18" height="14" rx="1" /><path d="M3 12h18M10 5v7M15 12v7" strokeDasharray="2.5 2" /></svg>,
  lacagem: <svg {...S}><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" /></svg>,
  listagens: <svg {...S}><path d="M6 9V3h12v6" /><rect x="3" y="9" width="18" height="8" rx="2" /><path d="M6 14h12v7H6z" /></svg>,
  compras: <svg {...S}><path d="M6 7h12l-1 13H7z" /><path d="M9 7a3 3 0 0 1 6 0" /></svg>,
  pedir: <svg {...S}><path d="M3 4h2l2.5 11h11L21 7H7" /><circle cx="9" cy="19.5" r="1.5" /><circle cx="17" cy="19.5" r="1.5" /></svg>,
  vidros: <svg {...S}><rect x="4" y="3" width="16" height="18" rx="1" /><path d="M9 3v18M15 3v18" /></svg>,
  po: <svg {...S}><path d="M5 7h14l-1.5 12.5a1.5 1.5 0 0 1-1.5 1.5H8a1.5 1.5 0 0 1-1.5-1.5L5 7Z" /><ellipse cx="12" cy="7" rx="7" ry="2.5" /></svg>,
  orcamentos: <svg {...S}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>,
  horas: <svg {...S}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>,
  carrinha: <svg {...S}><path d="M2 17V7a1 1 0 0 1 1-1h11v11" /><path d="M14 9h4l4 4v4h-2" /><circle cx="7" cy="17.5" r="2" /><circle cx="17" cy="17.5" r="2" /><path d="M9 17.5h6" /></svg>,
  lock: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>,
  arrow: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>,
  back: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>,
  newTab: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="7" width="14" height="14" rx="2" /><path d="M10 3h11v11M21 3l-8 8" /></svg>,
  logout: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11" /></svg>,
};

interface Tile {
  to: string;
  title: string;
  sub: string;
  icon: ReactNode;
  badge?: ReactNode;
  // Sem acesso: aparece com cadeado e abre em "Acesso negado".
  locked?: boolean;
}

interface Area {
  key: string;
  title: string;
  desc: string;
  icon: ReactNode;
  color: string;
  soft: string;
  tiles: Tile[];
  /** Área que abre logo uma página (ex.: Chat), sem submenu. */
  link?: string;
  badge?: ReactNode;
}

function initials(name?: string) {
  if (!name) return "?";
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
}

function greeting() {
  const h = new Date().getHours();
  if (h < 13) return "Bom dia";
  if (h < 20) return "Boa tarde";
  return "Boa noite";
}

const today = () =>
  new Date().toLocaleDateString("pt-PT", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

const areaIcons = {
  producao: <svg {...S}><path d="M3 21V10l5 3V10l5 3V10l5 3V4h3v17z" /><path d="M7 17h2M12 17h2M17 17h1" /></svg>,
  compras: <svg {...S}><path d="M3 4h2l2.5 11h11L21 7H7" /><circle cx="9" cy="19.5" r="1.5" /><circle cx="17" cy="19.5" r="1.5" /></svg>,
  equipa: <svg {...S}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><circle cx="17" cy="9" r="2.5" /><path d="M16 14a5 5 0 0 1 6 5" /></svg>,
  financeiro: <svg {...S}><rect x="2.5" y="6" width="19" height="13" rx="2" /><path d="M2.5 10h19M6.5 15h4" /></svg>,
  config: <svg {...S}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>,
  gestao: <svg {...S}><path d="M3 3v18h18" /><path d="M7 15v2M11 11v6M15 8v9M19 5v12" /></svg>,
  chat: <svg {...S}><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z" /><path d="M8.5 11h7M8.5 14.5h4.5" /></svg>,
  orcamentacao: <svg {...S}><rect x="5" y="2" width="14" height="20" rx="2" /><path d="M15 8.5a3 3 0 1 0 0 5M8.5 10h5M8.5 12.5h5M8 17h8" /></svg>,
};

export const CENTRAL_UI_KEY = "central_ui";

const configSubs: Record<string, string> = {
  "/products": "Produtos e medidas",
  "/stages": "Etapas da produção",
  "/production-lines": "Linhas e sequência de etapas",
  "/suppliers": "Fornecedores e lacagens",
  "/users": "Quem entra e o perfil",
  "/acessos": "O que cada pessoa vê",
  "/avisos-telegram": "Avisos por Telegram",
  "/emails-automaticos": "Avisos semanais em PDF",
};

export function HomePage() {
  const { user, logout } = useAuth();
  const inicio = useFeature("inicio");
  const homepageCentral = useFeature("homepageCentral");

  const cutPlans = useFeature("cutPlans");
  const planeamento = useFeature("planeamento");
  const ordensServico = useFeature("ordensServico");
  const lerCodigo = useFeature("lerCodigo");
  const materialLacagem = useFeature("materialLacagem");
  const listagens = useFeature("listagens");
  const materialPedir = useFeature("materialPedir");
  const objetivos = useFeature("objetivos");
  const compras = useFeature("compras");
  const glassOrders = useFeature("glassOrders");
  const powderStock = useFeature("powderStock");
  const orcamentos = useFeature("orcamentos");
  const horas = useFeature("horas");
  const kmViaturas = useFeature("kmViaturas");
  const financeiro = useFeature("financeiro");
  const relatorios = useFeature("relatorios");
  const abas = useFeature("abas");
  const documentos = useFeature("documentos");
  const clientesFt = useFeature("clientes");
  const prospecao = useFeature("prospecao");
  const chat = useFeature("chat");
  const [chatUnread, setChatUnread] = useState(0);
  useEffect(() => {
    if (!chat.available) return;
    api.get<{ total: number }>("/chat/unread").then((r) => setChatUnread(r.total)).catch(() => undefined);
  }, [chat.available]);
  const tabs = useTabs();
  const [params, setParams] = useSearchParams();

  const areas: Area[] = [
    {
      key: "producao",
      title: "Produção",
      desc: "Ordens de serviço, corte e lacagem",
      icon: areaIcons.producao,
      color: "#1d4ed8",
      soft: "#e8eeff",
      tiles: [
        ...(ordensServico.visible ? [{ to: "/ordens-servico", title: "Ordens de Serviço", sub: "Lançar OS, prioridades e prazos", icon: icons.os, locked: ordensServico.locked }] : []),
        ...(planeamento.visible ? [{ to: "/planeamento", title: "Planeamento Semanal", sub: "OS, equipas, entregas e lacagens por dia", icon: icons.planeamento, locked: planeamento.locked }] : []),
        ...(lerCodigo.visible ? [{ to: "/scan", title: "Ler Código", sub: "Entradas e saídas por código", icon: icons.scan, locked: lerCodigo.locked }] : []),
        ...(cutPlans.visible ? [{ to: "/otimizacao-corte", title: "Otimização de Corte", sub: "Mosquiteiras, chapas e perfis", icon: icons.cut, locked: cutPlans.locked }] : []),
        ...(materialLacagem.visible ? [{ to: "/material-lacagem", title: "Material em Lacagem", sub: "O que está fora a lacar", icon: icons.lacagem, locked: materialLacagem.locked }] : []),
        ...(listagens.visible ? [{ to: "/reports", title: "Listagens Imprimíveis", sub: "Listas para imprimir", icon: icons.listagens, locked: listagens.locked }] : []),
      ],
    },
    {
      key: "compras",
      title: "Compras",
      desc: "Fornecedores, material e stock",
      icon: areaIcons.compras,
      color: "#c2410c",
      soft: "#fdeee5",
      tiles: [
        ...(compras.visible ? [{ to: "/compras", title: "Resumo de Compras", sub: "Tudo o que está por pedir", icon: icons.compras, locked: compras.locked }] : []),
        ...(materialPedir.visible ? [{ to: "/material-a-pedir", title: "Material a Pedir", sub: "Pedidos a fornecedores", icon: icons.pedir, locked: materialPedir.locked }] : []),
        ...(glassOrders.visible ? [{ to: "/pedidos-vidros", title: "Pedidos de Vidros", sub: "Encomendados e a receber", icon: icons.vidros, locked: glassOrders.locked }] : []),
        ...(powderStock.visible ? [{ to: "/po-em-stock", title: "Pó em Stock", sub: "Tintas em pó por RAL e local", icon: icons.po, locked: powderStock.locked }] : []),
      ],
    },
  ].filter((a) => a.tiles.length > 0);
  if (horas.visible || kmViaturas.visible) {
    areas.push({
      key: "equipa",
      title: "Equipa e Frota",
      desc: "Horas dos colaboradores e carrinhas",
      icon: areaIcons.equipa,
      color: "#6d28d9",
      soft: "#f1ebff",
      tiles: [
        ...(horas.visible ? [{ to: "/controlo-horas", title: "Controlo de Horas", sub: "Entradas, saídas, extras e ausências", icon: icons.horas, locked: horas.locked }] : []),
        ...(kmViaturas.visible ? [{ to: "/km-carrinhas", title: "Km das Carrinhas", sub: "Resumos por carrinha e por condutor", icon: icons.carrinha, locked: kmViaturas.locked }] : []),
      ],
    });
  }
  // Comercial (reorganização 2026-12-11): Clientes e Orçamentos juntos,
  // com o mesmo nome que no menu lateral.
  if (orcamentos.visible || clientesFt.visible || prospecao.visible) {
    areas.push({
      key: "comercial",
      title: "Comercial",
      desc: "Clientes e orçamentos",
      icon: areaIcons.orcamentacao,
      color: "#047857",
      soft: "#e3f5ee",
      tiles: [
        ...(clientesFt.visible ? [{ to: "/clientes", title: "Clientes", sub: "Ficha, notas e oportunidades", icon: areaIcons.equipa, locked: clientesFt.locked }] : []),
        ...(prospecao.visible ? [{ to: "/prospecao", title: "Prospeção", sub: "Potenciais clientes, orçamentos e notas", icon: areaIcons.equipa, locked: prospecao.locked }] : []),
        ...(orcamentos.visible ? [{ to: "/orcamentos", title: "Orçamentos", sub: "Painéis e chapas quinadas", icon: icons.orcamentos, locked: orcamentos.locked }] : []),
      ],
    });
  }

  // Gestão (reorganização 2026-12-11): Objetivos, relatórios, cheques e
  // documentos numa só área, como no menu lateral.
  const restrito = <span className="home-lock" title="Acesso restrito">{icons.lock} Restrito</span>;
  const folder = (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
    </svg>
  );
  const target = <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.2" /></svg>;
  const gestaoTiles: Tile[] = [
    ...(objetivos.visible ? [{ to: "/objetivos", title: "Objetivos", sub: "Os nossos números do mês, trimestre e ano", icon: target, locked: objetivos.locked }] : []),
    ...(relatorios.visible ? [{ to: "/relatorios", title: "Relatório de Produção", sub: "Números, etapas, paragens, pessoas e atividade", icon: areaIcons.gestao, badge: restrito, locked: relatorios.locked }] : []),
    ...(canManageUsers(user?.role) ? [{ to: "/admin", title: "Dashboard de Gestão", sub: "Indicadores da empresa", icon: areaIcons.gestao, badge: restrito }] : []),
    ...(financeiro.visible ? [{ to: "/financeiro", title: "Cheques passados", sub: "O que vai sair do banco e quando", icon: areaIcons.financeiro, badge: restrito, locked: financeiro.locked }] : []),
    ...(documentos.visible ? [{ to: "/documentos", title: "Catálogos e Tabelas", sub: "Comercial, Produção, Compras e Administrativo", icon: folder, locked: documentos.locked }] : []),
  ];
  if (gestaoTiles.length) {
    areas.push({
      key: "gestao",
      title: "Gestão",
      desc: "Objetivos, relatórios, financeiro e documentos",
      icon: areaIcons.gestao,
      color: "#b42318",
      soft: "#fdecea",
      tiles: gestaoTiles,
    });
  }

  const config: { to: string; label: string }[] = [];
  if (canManageConfig(user?.role)) {
    config.push(
      { to: "/products", label: "Produtos" },
      { to: "/stages", label: "Etapas" },
      { to: "/production-lines", label: "Linhas de Produção" },
      { to: "/suppliers", label: "Fornecedores" }
    );
  }
  if (canManageUsers(user?.role)) {
    config.push({ to: "/users", label: "Utilizadores e Permissões" }, { to: "/acessos", label: "Acessos" }, { to: "/avisos-telegram", label: "Avisos Telegram" }, { to: "/emails-automaticos", label: "Avisos Semanais" });
  }

  // Lembra neste computador que já há acesso ao novo visual, para o ecrã de
  // entrada também aparecer novo aqui enquanto está em teste.
  // ATENÇÃO: tem de ficar ANTES de qualquer return condicional (regras dos hooks).
  useEffect(() => {
    try {
      localStorage.setItem(CENTRAL_UI_KEY, "1");
    } catch {
      /* sem armazenamento: não faz mal */
    }
  }, []);

  // Nova homepage simplificada por departamentos (2026-11-19) — só para testers.
  if (homepageCentral.available) {
    return <HomepageCentral />;
  }

  const firstName = user?.name?.split(" ")[0];

  // Novo Início só com os ícones das áreas (2026-10-25), junto com as abas.
  if (abas.available) {
    const allAreas: Area[] = [...areas];
    // Chat no Início (pedido de 2026-10-26: "falta o chat").
    if (chat.visible) {
      allAreas.push({
        key: "chat",
        title: "Chat",
        desc: "Mensagens e documentos da equipa",
        icon: areaIcons.chat,
        color: "#0369a1",
        soft: "#e0f2fe",
        tiles: [],
        link: "/chat",
        badge: chat.locked ? <IconCadeado /> : chatUnread > 0 ? <span className="badge" style={{ background: "#dc2626", color: "#fff", fontSize: 11, padding: "1px 7px", marginLeft: 8 }}>{chatUnread}</span> : undefined,
      });
    }
    if (config.length > 0) {
      allAreas.push({
        key: "config",
        title: "Definições",
        desc: "Produtos, etapas, utilizadores e avisos",
        icon: areaIcons.config,
        color: "#475467",
        soft: "#eef0f4",
        tiles: config.map((c) => ({ to: c.to, title: c.label, sub: configSubs[c.to] ?? "", icon: areaIcons.config })),
      });
    }
    const openKey = params.get("area");
    const open = allAreas.find((a) => a.key === openKey);
    return (
      <div className="home home-tabs">
        <div className="home-band">
          <section className="home-hero home-hero-compact">
            {open ? (
              <>
                <button type="button" className="home-back" onClick={() => setParams({})}>
                  {icons.back} Início
                </button>
                <h1>{open.title}</h1>
                <p className="home-company">{open.desc}</p>
              </>
            ) : (
              <>
                <p className="home-date">{today()}</p>
                <h1>
                  {greeting()}
                  {firstName ? `, ${firstName}` : ""}
                </h1>
                <p className="home-company">Escolhe a área em que vais trabalhar.</p>
              </>
            )}
          </section>
        </div>

        <div className="home-body">
          {!abas.released && !open && (
            <div style={{ marginBottom: 24 }}>
              <FeatureTestBanner featureKey="abas" label="o Início só com ícones e as abas" />
            </div>
          )}

          {!open && (
            <div className="home-icons">
              {allAreas.map((area) =>
                area.link ? (
                  <Link
                    key={area.key}
                    to={area.link}
                    className="home-icon-tile"
                    style={{ ["--accent" as string]: area.color, ["--accent-soft" as string]: area.soft }}
                  >
                    <span className="home-icon-big">{area.icon}</span>
                    <span className="home-icon-title">
                      {area.title}
                      {area.badge}
                    </span>
                    <span className="home-icon-sub">{area.desc}</span>
                  </Link>
                ) : (
                <button
                  key={area.key}
                  type="button"
                  className="home-icon-tile"
                  style={{ ["--accent" as string]: area.color, ["--accent-soft" as string]: area.soft }}
                  onClick={() => setParams({ area: area.key })}
                >
                  <span className="home-icon-big">{area.icon}</span>
                  <span className="home-icon-title">{area.title}</span>
                  <span className="home-icon-sub">{area.desc}</span>
                </button>
                )
              )}
            </div>
          )}

          {open && (
            <div
              className="home-icons"
              style={{ ["--accent" as string]: open.color, ["--accent-soft" as string]: open.soft }}
            >
              {open.tiles.map((t) => (
                <div key={t.to} className="home-icon-tile-wrap">
                  <Link to={t.to} className="home-icon-tile">
                    <span className="home-icon-big">{t.icon}</span>
                    <span className="home-icon-title">
                      {t.title}
                      {t.locked ? <IconCadeado /> : t.badge}
                    </span>
                    {t.sub && <span className="home-icon-sub">{t.sub}</span>}
                  </Link>
                  {tabs && (
                    <button
                      type="button"
                      className="home-newtab"
                      title="Abrir numa aba nova"
                      aria-label={`Abrir ${t.title} numa aba nova`}
                      onClick={() => tabs.openTab(t.to)}
                    >
                      {icons.newTab}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <p className="home-tip">
            Dica: <kbd>Ctrl</kbd> + clique (ou o botão do meio do rato) abre numa aba nova, sem sair desta. O <strong>+</strong> lá
            em cima abre uma aba nova no Início.
          </p>

          <footer className="home-foot">Central Minho Ferragens · JPDC - Mynhoferragens, Lda.</footer>
        </div>
      </div>
    );
  }

  return (
    <div className="home">
      <div className="home-band">
        <header className="home-topbar">
          <div className="home-brand">
            <span className="home-brand-logo">
              <img src={logoMark} alt="" />
            </span>
            <span className="home-brand-text">
              <strong>Central</strong>
              <span>Minho Ferragens</span>
            </span>
          </div>
          <div className="home-user">
            <span className="home-avatar" aria-hidden="true">{initials(user?.name)}</span>
            <span className="home-user-text">
              <strong>{user?.name}</strong>
              <span>{user?.role}</span>
            </span>
            <button type="button" className="home-logout" onClick={logout} aria-label="Terminar sessão" title="Terminar sessão">
              {icons.logout}
            </button>
          </div>
        </header>

        <section className="home-hero">
          <p className="home-date">{today()}</p>
          <h1>
            {greeting()}
            {firstName ? `, ${firstName}` : ""}
          </h1>
          <p className="home-company">Escolhe a área em que vais trabalhar.</p>
        </section>
      </div>

      <div className="home-body">
        {!inicio.released && (
          <div style={{ marginBottom: 24 }}>
            <FeatureTestBanner featureKey="inicio" label="o novo ecrã inicial" />
          </div>
        )}

        <div className="home-areas">
          {areas.map((area) => (
            <section
              key={area.key}
              className="home-panel"
              aria-labelledby={`area-${area.key}`}
              style={{ ["--accent" as string]: area.color, ["--accent-soft" as string]: area.soft }}
            >
              <div className="home-panel-head">
                <span className="home-panel-icon">{area.icon}</span>
                <div className="home-panel-title">
                  <h2 id={`area-${area.key}`}>{area.title}</h2>
                  <p>{area.desc}</p>
                </div>
              </div>
              <nav className="home-panel-links" aria-label={area.title}>
                {area.tiles.map((t) => (
                  <Link key={t.to} to={t.to} className="home-link">
                    <span className="home-link-icon">{t.icon}</span>
                    <span className="home-link-text">
                      <span className="home-link-title">
                        {t.title}
                        {t.locked ? <IconCadeado /> : t.badge}
                      </span>
                      <span className="home-link-sub">{t.sub}</span>
                    </span>
                    <span className="home-link-arrow">{icons.arrow}</span>
                  </Link>
                ))}
              </nav>
            </section>
          ))}
        </div>

        {config.length > 0 && (
          <section className="home-config-wrap" aria-labelledby="area-config">
            <h2 id="area-config">Configuração</h2>
            <div className="home-config">
              {config.map((c) => (
                <Link key={c.to} to={c.to} className="home-chip">
                  {c.label}
                </Link>
              ))}
            </div>
          </section>
        )}

        <footer className="home-foot">Central Minho Ferragens · JPDC - Mynhoferragens, Lda.</footer>
      </div>
    </div>
  );
}
