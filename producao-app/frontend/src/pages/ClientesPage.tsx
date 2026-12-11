import React, { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import { Client, ServiceOrderStatus } from "../types";
import { Link } from "react-router-dom";
import { PriorityBadge, StatusBadge } from "../components/Badges";
import { useFeature } from "../contexts/FeaturesContext";
import { useAuth } from "../contexts/AuthContext";

// ---------------------------------------------------------------------------
// Área Comercial — Clientes
// Filtros por zona, comercial, estado e pesquisa livre.
// Requer feature "clientes".
// ---------------------------------------------------------------------------

type Meta = { zonas: string[]; comerciais: string[]; statuses: string[] };
type Analytics = {
  porCliente: { clientId: string | null; name: string; zone: string | null; comercial: string | null; totalOS: number }[];
  porZona: { zona: string; total: number }[];
  porComercial: { comercial: string; total: number }[];
  tendenciaMensal: { mes: string; total: number }[];
  kpis: { totalOSPeriodo: number; totalOSGlobal: number; totalClientesAtivos: number; mediaOSporCliente: number };
};

type Periodo = "mes" | "trimestre" | "ano" | "tudo";

type View = "lista" | "analytics" | "oportunidades" | "atribuicoes";

function Badge({ children, color }: { children: React.ReactNode; color?: string; }) {
  return (
    <span
      style={{
        display: "inline-block",
        padding: "1px 7px",
        borderRadius: 10,
        fontSize: 12,
        fontWeight: 500,
        background: color ?? "var(--color-muted, #e5e7eb)",
        color: "var(--color-fg, inherit)",
        marginLeft: 4,
      }}
    >
      {children}
    </span>
  );
}

function statusColor(status: string | null | undefined) {
  if (!status) return undefined;
  if (status.toLowerCase().includes("ativ")) return "#dcfce7";
  if (status.toLowerCase().includes("inativ") || status.toLowerCase().includes("suspen")) return "#fee2e2";
  return undefined;
}

function WhatsAppIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" style={{ color: "#25d366" }}>
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
  );
}

export function ClientesPage() {
  const clientes = useFeature("clientes");
  const { user } = useAuth();

  const [view, setView] = useState<View>("lista");
  const [clients, setClients] = useState<Client[]>([]);
  const [meta, setMeta] = useState<Meta>({ zonas: [], comerciais: [], statuses: [] });
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [periodo, setPeriodo] = useState<Periodo>("ano");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filtros
  const [q, setQ] = useState("");
  const [zona, setZona] = useState("");
  const [comercialFiltro, setComercialFiltro] = useState("");
  const [statusFiltro, setStatusFiltro] = useState("");

  // Detalhe
  const [selected, setSelected] = useState<Client | null>(null);

  async function loadMeta() {
    try {
      const m = await api.get<Meta>("/clients/comercial/meta");
      setMeta(m);
    } catch {
      /* silencioso */
    }
  }

  async function loadClients() {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      if (zona) params.set("zona", zona);
      if (comercialFiltro) params.set("comercial", comercialFiltro);
      if (statusFiltro) params.set("status", statusFiltro);
      const data = await api.get<Client[]>(`/clients/comercial?${params}`);
      setClients(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao carregar clientes.");
    } finally {
      setLoading(false);
    }
  }

  async function loadAnalytics(p?: Periodo) {
    const per = p ?? periodo;
    try {
      const data = await api.get<Analytics>(`/clients/comercial/analytics?periodo=${per}`);
      setAnalytics(data);
    } catch {
      /* silencioso */
    }
  }

  function handlePeriodo(p: Periodo) {
    setPeriodo(p);
    setAnalytics(null);
    loadAnalytics(p);
  }

  useEffect(() => {
    if (clientes.available) {
      loadMeta();
      loadClients();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientes.available]);

  // Pesquisa com debounce simples
  useEffect(() => {
    if (!clientes.available) return;
    const t = setTimeout(() => loadClients(), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, zona, comercialFiltro, statusFiltro]);

  useEffect(() => {
    if (view === "analytics" && !analytics) loadAnalytics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  const filtered = useMemo(() => clients, [clients]);

  if (!clientes.available && !clientes.loading) {
    return (
      <div style={{ padding: 40, textAlign: "center", color: "var(--color-muted)" }}>
        Acesso à área comercial não disponível.
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Clientes</h2>
          <p className="page-header-sub">Carteira de clientes, notas, oportunidades e atribuições aos comerciais.</p>
        </div>
      </div>

      {/* Subpáginas como separadores (2026-12-11), com a ativa marcada. */}
      <div className="page-tabs" role="tablist">
        {([
          ["lista", "Listagem"],
          ["analytics", "Analytics"],
          ["oportunidades", "Oportunidades"],
          ...(user?.role === "ADMINISTRADOR" ? [["atribuicoes", "Atribuições"]] : []),
        ] as [typeof view, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            className={`page-tab${view === key ? " active" : ""}`}
            onClick={() => setView(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {view === "lista" && (
        <>
          {/* Filtros */}
          <div className="card filters-card" style={{ marginBottom: 16 }}>
            <div className="form-grid" style={{ gridTemplateColumns: "2fr 1fr 1fr 1fr auto" }}>
              <div className="form-group">
                <label>Pesquisa</label>
                <input
                  type="text"
                  placeholder="Nome, NIF, email, telefone…"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label>Zona</label>
                <select value={zona} onChange={(e) => setZona(e.target.value)}>
                  <option value="">Todas</option>
                  {meta.zonas.map((z) => (
                    <option key={z} value={z}>{z}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label>Comercial</label>
                <select value={comercialFiltro} onChange={(e) => setComercialFiltro(e.target.value)}>
                  <option value="">Todos</option>
                  {meta.comerciais.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label>Estado</label>
                <select value={statusFiltro} onChange={(e) => setStatusFiltro(e.target.value)}>
                  <option value="">Todos</option>
                  {meta.statuses.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div className="form-group filters-clear">
                <button
                  type="button"
                  className="btn secondary"
                  disabled={!q && !zona && !comercialFiltro && !statusFiltro}
                  onClick={() => {
                    setQ("");
                    setZona("");
                    setComercialFiltro("");
                    setStatusFiltro("");
                  }}
                >
                  Limpar filtros
                </button>
              </div>
            </div>
          </div>

          {error && <div className="alert alert-error">{error}</div>}

          <div className="card">
            <div style={{ marginBottom: 8, fontSize: 13, color: "var(--color-muted)" }}>
              {loading ? "A carregar…" : `${filtered.length} cliente${filtered.length !== 1 ? "s" : ""}`}
            </div>

            <div style={{ overflowX: "auto" }}>
              <table className="table table-cards">
                <thead>
                  <tr>
                    <th>Nome</th>
                    <th>NIF</th>
                    <th>Zona</th>
                    <th>Comercial</th>
                    <th>Contacto</th>
                    <th>Estado</th>
                    <th>OS</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((c) => (
                    <tr
                      key={c.id}
                      style={{ cursor: "pointer" }}
                      className={c.id === selected?.id ? "client-row-selected" : undefined}
                      onClick={() => setSelected(c.id === selected?.id ? null : c)}
                    >
                      <td data-label="Nome" className="cell-title">
                        <span style={{ fontWeight: 500 }}>{c.name}</span>
                        {c.whatsappactive && (
                          <span style={{ marginLeft: 6 }} title="WhatsApp ativo">
                            <WhatsAppIcon />
                          </span>
                        )}
                      </td>
                      <td data-label="NIF" style={{ color: "var(--color-muted)", fontSize: 13 }}>{c.taxNumber ?? <span className="empty-val">Sem NIF</span>}</td>
                      <td data-label="Zona">{c.zone ?? <span className="empty-val">Sem zona</span>}</td>
                      <td data-label="Comercial">{c.comercial ?? <span className="empty-val">Sem comercial</span>}</td>
                      <td data-label="Contacto" style={{ fontSize: 13 }}>
                        {c.phone && <div>{c.phone}</div>}
                        {c.mobile && <div>{c.mobile}</div>}
                        {!c.phone && !c.mobile && <span className="empty-val">Sem contacto</span>}
                      </td>
                      <td data-label="Estado">
                        {c.status ? (
                          <Badge color={statusColor(c.status)}>{c.status}</Badge>
                        ) : <span className="empty-val">Sem estado</span>}
                      </td>
                      <td data-label="OS" style={{ textAlign: "right" }}>
                        {c._count?.serviceOrders != null ? (
                          <Badge>{c._count.serviceOrders}</Badge>
                        ) : "—"}
                      </td>
                    </tr>
                  ))}
                  {!loading && filtered.length === 0 && (
                    <tr>
                      <td colSpan={7} style={{ textAlign: "center", color: "var(--color-muted)", padding: "24px 0" }}>
                        Nenhum cliente encontrado.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Ficha do cliente — a key força remontagem e limpa o estado ao trocar de cliente */}
          {selected && (() => {
            const idx = filtered.findIndex((c) => c.id === selected.id);
            return (
              <ClientFicha
                key={selected.id}
                client={selected}
                onClose={() => setSelected(null)}
                onPrev={idx > 0 ? () => setSelected(filtered[idx - 1]) : undefined}
                onNext={idx >= 0 && idx < filtered.length - 1 ? () => setSelected(filtered[idx + 1]) : undefined}
                position={idx >= 0 ? `${idx + 1} / ${filtered.length}` : undefined}
              />
            );
          })()}
        </>
      )}

      {view === "analytics" && (
        <AnalyticsView analytics={analytics} periodo={periodo} onPeriodo={handlePeriodo} />
      )}

      {view === "oportunidades" && <OportunidadesView />}

      {view === "atribuicoes" && user?.role === "ADMINISTRADOR" && <AtribuicoesView />}
    </div>
  );
}

function Detail({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <div style={{ fontSize: 11, fontWeight: 600, textTransform: "uppercase", color: "var(--color-muted)", letterSpacing: "0.05em" }}>{label}</div>
      <div style={{ fontSize: 14 }}>{value ?? "—"}</div>
    </div>
  );
}

function BarChart({ value, max, color = "var(--color-primary, #3b82f6)" }: { value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1 }}>
      <div style={{ flex: 1, background: "var(--color-muted-bg, #f3f4f6)", borderRadius: 4, height: 8, overflow: "hidden" }}>
        <div style={{ width: `${pct}%`, background: color, height: "100%", borderRadius: 4, transition: "width 0.3s" }} />
      </div>
      <span style={{ fontSize: 12, fontWeight: 600, minWidth: 28, textAlign: "right" }}>{value}</span>
    </div>
  );
}

function MiniSparkline({ dados }: { dados: { mes: string; total: number }[] }) {
  if (dados.length < 2) return null;
  const max = Math.max(...dados.map(d => d.total));
  const h = 48, w = 180;
  const pts = dados.map((d, i) => {
    const x = (i / (dados.length - 1)) * w;
    const y = max > 0 ? h - (d.total / max) * h : h;
    return `${x},${y}`;
  }).join(" ");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", maxWidth: w, height: h, display: "block" }}>
      <polyline points={pts} fill="none" stroke="var(--color-primary, #3b82f6)" strokeWidth="2" strokeLinejoin="round" />
      {dados.map((d, i) => {
        const x = (i / (dados.length - 1)) * w;
        const y = max > 0 ? h - (d.total / max) * h : h;
        return <circle key={i} cx={x} cy={y} r={3} fill="var(--color-primary, #3b82f6)" />;
      })}
    </svg>
  );
}

const PERIODO_LABELS: Record<Periodo, string> = {
  mes: "Este mês",
  trimestre: "Últimos 3 meses",
  ano: "Este ano",
  tudo: "Tudo",
};

function AnalyticsView({ analytics, periodo, onPeriodo }: {
  analytics: Analytics | null;
  periodo: Periodo;
  onPeriodo: (p: Periodo) => void;
}) {
  return (
    <div>
      {/* Filtro de período */}
      <div style={{ display: "flex", gap: 6, marginBottom: 16, flexWrap: "wrap" }}>
        {(["mes", "trimestre", "ano", "tudo"] as Periodo[]).map((p) => (
          <button
            key={p}
            className={`btn${periodo === p ? " btn-primary" : ""}`}
            style={{ fontSize: 13 }}
            onClick={() => onPeriodo(p)}
          >
            {PERIODO_LABELS[p]}
          </button>
        ))}
      </div>

      {!analytics ? (
        <div className="card" style={{ padding: 32, textAlign: "center", color: "var(--color-muted)" }}>
          A carregar…
        </div>
      ) : (
        <>
          {/* KPIs */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 12, marginBottom: 16 }}>
            {[
              { label: `Encomendas (${PERIODO_LABELS[periodo].toLowerCase()})`, value: analytics.kpis.totalOSPeriodo },
              { label: "Total encomendas", value: analytics.kpis.totalOSGlobal },
              { label: "Clientes com OS", value: analytics.kpis.totalClientesAtivos },
              { label: "Média OS / cliente", value: analytics.kpis.mediaOSporCliente },
            ].map((k) => (
              <div key={k.label} className="card" style={{ padding: "14px 16px" }}>
                <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--color-muted)", marginBottom: 4 }}>
                  {k.label}
                </div>
                <div style={{ fontSize: 26, fontWeight: 700 }}>{k.value}</div>
              </div>
            ))}
          </div>

          {/* Tendência mensal */}
          {analytics.tendenciaMensal.length > 0 && (
            <div className="card" style={{ marginBottom: 16 }}>
              <h3 style={{ marginTop: 0, fontSize: 14 }}>Tendência — últimos 6 meses</h3>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 72 }}>
                {(() => {
                  const max = Math.max(...analytics.tendenciaMensal.map(d => d.total));
                  return analytics.tendenciaMensal.map((d, i) => {
                    const pct = max > 0 ? (d.total / max) * 100 : 0;
                    const mes = new Date(d.mes).toLocaleDateString("pt-PT", { month: "short" });
                    return (
                      <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                        <span style={{ fontSize: 11, fontWeight: 600 }}>{d.total}</span>
                        <div
                          title={`${mes}: ${d.total} OS`}
                          style={{
                            width: "100%",
                            height: `${Math.max(pct, 4)}%`,
                            background: i === analytics.tendenciaMensal.length - 1
                              ? "var(--color-primary, #3b82f6)"
                              : "var(--color-muted, #9ca3af)",
                            borderRadius: "3px 3px 0 0",
                            opacity: 0.85,
                            minHeight: 4,
                          }}
                        />
                        <span style={{ fontSize: 10, color: "var(--color-muted)" }}>{mes}</span>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 16 }}>
            {/* Top clientes */}
            <div className="card" style={{ gridColumn: analytics.porCliente.length > 10 ? "span 2" : undefined }}>
              <h3 style={{ marginTop: 0, fontSize: 14 }}>Top Clientes por Encomendas</h3>
              {analytics.porCliente.length === 0 ? (
                <p style={{ color: "var(--color-muted)", fontSize: 13 }}>Sem dados para o período.</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {analytics.porCliente.slice(0, 15).map((r, i) => {
                    const max = analytics.porCliente[0]?.totalOS ?? 1;
                    return (
                      <div key={i} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span style={{ fontSize: 11, color: "var(--color-muted)", minWidth: 18, textAlign: "right" }}>{i + 1}</span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {r.name}
                          </div>
                          {(r.zone || r.comercial) && (
                            <div style={{ fontSize: 11, color: "var(--color-muted)" }}>
                              {[r.zone, r.comercial].filter(Boolean).join(" · ")}
                            </div>
                          )}
                        </div>
                        <BarChart value={r.totalOS} max={max} />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Por zona */}
            <div className="card">
              <h3 style={{ marginTop: 0, fontSize: 14 }}>Encomendas por Zona</h3>
              {analytics.porZona.length === 0 ? (
                <p style={{ color: "var(--color-muted)", fontSize: 13 }}>Sem dados para o período.</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {analytics.porZona.map((r, i) => {
                    const max = analytics.porZona[0]?.total ?? 1;
                    return (
                      <div key={i} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <div style={{ flex: 1, fontSize: 13 }}>{r.zona}</div>
                        <BarChart value={r.total} max={max} color="var(--color-success, #10b981)" />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Por comercial */}
            <div className="card">
              <h3 style={{ marginTop: 0, fontSize: 14 }}>Encomendas por Comercial</h3>
              {analytics.porComercial.length === 0 ? (
                <p style={{ color: "var(--color-muted)", fontSize: 13 }}>Sem dados para o período.</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {analytics.porComercial.map((r, i) => {
                    const max = analytics.porComercial[0]?.total ?? 1;
                    return (
                      <div key={i} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <div style={{ flex: 1, fontSize: 13 }}>{r.comercial}</div>
                        <BarChart value={r.total} max={max} color="var(--color-warning, #f59e0b)" />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ===========================================================================
// Ficha de Cliente (2026-12-11): documentos à esquerda; valores, material
// regular e alertas à direita. Todos os dados vêm de rotas que validam no
// backend a atribuição do cliente ao comercial autenticado.
// ===========================================================================

type DocRow = { id: string; docType: string; docNumber: string; date: string; net: number; total: number };
type Atividade = {
  osPendentes: {
    id: string; externalId: string; status: ServiceOrderStatus; createdAt: string; deadlineAt: string | null; overdue: boolean;
    product: { name: string } | null; priority: string | null; priorityLabel: string | null; priorityColor: string | null;
  }[];
  encomendasPendentes: {
    available: boolean; nota: string | null;
    items: { docType: string; docNumber: string; date: string; net: number; status: string | null; artigos: { name: string; quantity: number | null; unit: string | null }[] }[];
  };
  faturas: DocRow[];
  encomendasHistoricas: DocRow[];
  orcamentos: { id: string; num: string | null; date: string | null; estado: string | null; base: number | null; total: number | null }[];
  orcamentosNota: string | null;
};
type Valores = { meses: number; mensal: { mes: string; net: number }[]; total: number; anterior: number; variacao: number | null; encomendasPendentesValor: number | null };
type Nota = { id: string; authorId: string | null; authorName: string; content: string; pinned: boolean; createdAt: string; updatedAt: string };
type Material = {
  available: boolean;
  limitation?: string;
  items: {
    articleKey: string; articleName: string; status: string; statusLabel: string; reason?: string;
    habitualQuantity: number | null; habitualIntervalDays: number | null; lastPurchaseAt: string | null;
    lastQuantity: number | null; nextExpectedAt: string | null; daysLate: number;
  }[];
};

const eur = (n: number | null | undefined) => (n == null ? "—" : `${n.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`);
const dt = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("pt-PT") : "—");
const MAT_COLOR: Record<string, string> = {
  ATRASO_SIGNIFICATIVO: "#fecaca",
  EM_ATRASO: "#fee2e2",
  COMPRA_PROXIMA: "#fef3c7",
  ENCOMENDA_PENDENTE: "#dbeafe",
  REGULAR: "#dcfce7",
};

/** Carrega dados de um cliente e descarta respostas de um cliente anterior. */
function useClientData<T>(clientId: string, path: string | null, reloadKey = 0) {
  const [state, setState] = useState<{ id: string; data: T | null; error: string | null }>({ id: clientId, data: null, error: null });
  useEffect(() => {
    if (!path) return;
    let alive = true;
    setState({ id: clientId, data: null, error: null });
    api.get<T>(path)
      .then((data) => alive && setState({ id: clientId, data, error: null }))
      .catch((e) => alive && setState({ id: clientId, data: null, error: e instanceof Error ? e.message : "Erro ao carregar." }));
    return () => {
      alive = false;
    };
  }, [clientId, path, reloadKey]);
  // nunca mostrar dados de outro cliente enquanto o novo carrega
  return state.id === clientId ? state : { id: clientId, data: null, error: null };
}

function Section({ title, count, children, defaultOpen = true }: { title: string; count?: number; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="card" style={{ padding: "12px 14px" }}>
      <div style={{ display: "flex", alignItems: "center", cursor: "pointer" }} onClick={() => setOpen(!open)}>
        <h3 style={{ margin: 0, fontSize: 14, flex: 1 }}>{title}{count != null && <Badge>{count}</Badge>}</h3>
        <span style={{ fontSize: 12, color: "var(--color-muted)" }}>{open ? "▾" : "▸"}</span>
      </div>
      {open && <div style={{ marginTop: 10 }}>{children}</div>}
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p style={{ color: "var(--color-muted)", fontSize: 13, margin: 0 }}>{children}</p>
);

function DocTable({ rows, empty }: { rows: DocRow[]; empty: string }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return <Empty>{empty}</Empty>;
  const shown = all ? rows : rows.slice(0, 8);
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="table" style={{ fontSize: 13 }}>
        <thead><tr><th>Documento</th><th>Data</th><th style={{ textAlign: "right" }}>Líquido</th><th style={{ textAlign: "right" }}>Total</th></tr></thead>
        <tbody>
          {shown.map((d) => (
            <tr key={d.id}>
              <td>{d.docType} {d.docNumber}</td>
              <td>{dt(d.date)}</td>
              <td style={{ textAlign: "right", color: d.net < 0 ? "#b91c1c" : undefined }}>{eur(d.net)}</td>
              <td style={{ textAlign: "right" }}>{eur(d.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > 8 && (
        <button className="btn" style={{ fontSize: 12, marginTop: 6 }} onClick={() => setAll(!all)}>
          {all ? "Mostrar menos" : `Ver todos (${rows.length})`}
        </button>
      )}
    </div>
  );
}

function ClientActivityPanel({ client }: { client: Client }) {
  const { data, error } = useClientData<Atividade>(client.id, `/clients/comercial/${client.id}/atividade`);
  if (error) return <div className="alert alert-error">{error}</div>;
  if (!data) return <div className="card"><Empty>A carregar documentos…</Empty></div>;
  return (
    <>
      <Section title="Encomendas pendentes" count={data.encomendasPendentes.available ? data.encomendasPendentes.items.length : undefined}>
        {!data.encomendasPendentes.available ? <Empty>{data.encomendasPendentes.nota}</Empty> : data.encomendasPendentes.items.length === 0 ? <Empty>Sem encomendas pendentes.</Empty> : (
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th>Encomenda</th><th>Data</th><th>Artigos</th><th style={{ textAlign: "right" }}>Líquido</th><th>Estado</th></tr></thead>
            <tbody>
              {data.encomendasPendentes.items.map((e) => (
                <tr key={`${e.docType}|${e.docNumber}`}>
                  <td>{e.docType} {e.docNumber}</td>
                  <td>{dt(e.date)}</td>
                  <td style={{ fontSize: 12 }}>{e.artigos.map((a) => `${a.name}${a.quantity != null ? ` × ${a.quantity}${a.unit ? ` ${a.unit}` : ""}` : ""}`).join("; ")}</td>
                  <td style={{ textAlign: "right" }}>{eur(e.net)}</td>
                  <td>{e.status ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <Section title="O.S. pendentes" count={data.osPendentes.length}>
        {data.osPendentes.length === 0 ? <Empty>Sem ordens de serviço pendentes.</Empty> : (
          <div style={{ overflowX: "auto" }}>
            <table className="table" style={{ fontSize: 13 }}>
              <thead><tr><th>O.S.</th><th>Produto</th><th>Criada</th><th>Prazo</th><th>Estado</th><th>Prioridade</th></tr></thead>
              <tbody>
                {data.osPendentes.map((o) => (
                  <tr key={o.id}>
                    <td><Link to={`/service-orders/${o.id}`}>{o.externalId}</Link></td>
                    <td>{o.product?.name ?? "—"}</td>
                    <td>{dt(o.createdAt)}</td>
                    <td style={{ color: o.overdue ? "#DC2626" : undefined, fontWeight: o.overdue ? 600 : undefined }}>{dt(o.deadlineAt)}</td>
                    <td><StatusBadge status={o.status} /></td>
                    <td><PriorityBadge priority={o.priority as never} label={o.priorityLabel} color={o.priorityColor} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <Section title="Faturas" count={data.faturas.length}>
        <DocTable rows={data.faturas} empty="Sem faturas importadas para este cliente." />
      </Section>
      <Section title="Orçamentos" count={data.orcamentos.length}>
        {data.orcamentosNota ? <Empty>{data.orcamentosNota}</Empty> : data.orcamentos.length === 0 ? <Empty>Sem orçamentos para o NIF deste cliente.</Empty> : (
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th>Nº</th><th>Data</th><th>Estado</th><th style={{ textAlign: "right" }}>Base</th></tr></thead>
            <tbody>
              {data.orcamentos.map((o) => (
                <tr key={o.id}><td>{o.num ?? "—"}</td><td>{dt(o.date)}</td><td>{o.estado ?? "—"}</td><td style={{ textAlign: "right" }}>{eur(o.base)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </>
  );
}

function ClientNotes({ client }: { client: Client }) {
  const { user } = useAuth();
  const [reload, setReload] = useState(0);
  const { data, error } = useClientData<Nota[]>(client.id, `/clients/comercial/${client.id}/notas`, reload);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setText(""); setEditing(null); setErr(null); }, [client.id]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true); setErr(null);
    try { await fn(); setReload((r) => r + 1); } catch (e) { setErr(e instanceof Error ? e.message : "Erro."); } finally { setBusy(false); }
  }
  const base = `/clients/comercial/${client.id}/notas`;
  const canEdit = (n: Nota) => user?.role === "ADMINISTRADOR" || n.authorId === user?.id;

  return (
    <Section title="Notas do cliente" count={data?.length}>
      {(error || err) && <div className="alert alert-error">{error || err}</div>}
      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        <textarea rows={2} style={{ flex: 1 }} placeholder="Nova nota…" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn btn-primary" disabled={busy || !text.trim()} onClick={() => run(async () => { await api.post(base, { content: text }); setText(""); })}>Guardar</button>
      </div>
      {!data ? <Empty>A carregar…</Empty> : data.length === 0 ? <Empty>Sem notas.</Empty> : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {data.map((n) => (
            <div key={n.id} style={{ border: "1px solid var(--color-border, #e5e7eb)", borderRadius: 6, padding: "6px 8px", background: n.pinned ? "#fffbeb" : undefined }}>
              {editing?.id === n.id ? (
                <div style={{ display: "flex", gap: 6 }}>
                  <textarea rows={2} style={{ flex: 1 }} value={editing.text} onChange={(e) => setEditing({ id: n.id, text: e.target.value })} />
                  <button className="btn btn-primary" disabled={busy || !editing.text.trim()} onClick={() => run(async () => { await api.patch(`${base}/${n.id}`, { content: editing.text }); setEditing(null); })}>OK</button>
                  <button className="btn" onClick={() => setEditing(null)}>Cancelar</button>
                </div>
              ) : (
                <div style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{n.pinned && "📌 "}{n.content}</div>
              )}
              <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 11, color: "var(--color-muted)", marginTop: 4 }}>
                <span style={{ flex: 1 }}>{n.authorName} · {new Date(n.createdAt).toLocaleString("pt-PT")}{n.updatedAt !== n.createdAt && " (editada)"}</span>
                <button className="btn" style={{ fontSize: 11, padding: "1px 6px" }} disabled={busy} onClick={() => run(() => api.patch(`${base}/${n.id}`, { pinned: !n.pinned }))}>{n.pinned ? "Desafixar" : "Fixar"}</button>
                {canEdit(n) && <button className="btn" style={{ fontSize: 11, padding: "1px 6px" }} onClick={() => setEditing({ id: n.id, text: n.content })}>Editar</button>}
                {canEdit(n) && <button className="btn" style={{ fontSize: 11, padding: "1px 6px" }} disabled={busy} onClick={() => confirm("Eliminar esta nota?") && run(() => api.delete(`${base}/${n.id}`))}>Eliminar</button>}
              </div>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

function ClientValuesChart({ client }: { client: Client }) {
  const [meses, setMeses] = useState(12);
  const { data, error } = useClientData<Valores>(client.id, `/clients/comercial/${client.id}/valores?meses=${meses}`);
  const max = data ? Math.max(1, ...data.mensal.map((m) => Math.abs(m.net))) : 1;
  return (
    <Section title="Valores faturados (líquido)">
      <div style={{ display: "flex", gap: 4, marginBottom: 8 }}>
        {[3, 6, 12].map((m) => (
          <button key={m} className={`btn${meses === m ? " btn-primary" : ""}`} style={{ fontSize: 12, padding: "2px 8px" }} onClick={() => setMeses(m)}>{m} meses</button>
        ))}
      </div>
      {error ? <div className="alert alert-error">{error}</div> : !data ? <Empty>A carregar…</Empty> : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginBottom: 10 }}>
            <Detail label={`Total ${data.meses} meses`} value={eur(data.total)} />
            <Detail label="Período anterior" value={eur(data.anterior)} />
            <Detail label="Variação" value={data.variacao == null ? "—" : `${data.variacao > 0 ? "+" : ""}${data.variacao.toLocaleString("pt-PT")} %`} />
          </div>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 90 }}>
            {data.mensal.map((m) => {
              const pct = (Math.abs(m.net) / max) * 100;
              const label = new Date(`${m.mes}-01T00:00:00`).toLocaleDateString("pt-PT", { month: "short" });
              return (
                <div key={m.mes} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 2, height: "100%", justifyContent: "flex-end" }}>
                  <div title={`${m.mes}: ${eur(m.net)}`} style={{ width: "100%", height: `${Math.max(pct, m.net ? 3 : 0)}%`, background: m.net < 0 ? "#f87171" : "var(--color-primary, #3b82f6)", borderRadius: "3px 3px 0 0", opacity: 0.85 }} />
                  <span style={{ fontSize: 10, color: "var(--color-muted)" }}>{label}</span>
                </div>
              );
            })}
          </div>
          <div style={{ fontSize: 11, color: "var(--color-muted)", marginTop: 6 }}>
            Inclui notas de crédito (valor negativo). Valor das encomendas pendentes: {data.encomendasPendentesValor == null ? "indisponível (as OS não têm valor)" : eur(data.encomendasPendentesValor)}.
          </div>
        </>
      )}
    </Section>
  );
}

function useMaterial(client: Client) {
  return useClientData<Material>(client.id, `/clients/comercial/${client.id}/material-regular`);
}

function MaterialRegular({ mat }: { mat: ReturnType<typeof useMaterial> }) {
  const { data, error } = mat;
  return (
    <Section title="Material regular" count={data?.items.length}>
      {error ? <div className="alert alert-error">{error}</div> : !data ? <Empty>A carregar…</Empty> : !data.available ? (
        <div className="alert" style={{ fontSize: 12 }}>{data.limitation}</div>
      ) : data.items.length === 0 ? <Empty>Sem compras de artigos nos últimos 12 meses.</Empty> : (
        <div style={{ overflowX: "auto" }}>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th>Artigo</th><th>Habitual</th><th>Última</th><th>Prevista</th><th>Atraso</th><th>Estado</th></tr></thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.articleKey} title={i.reason}>
                  <td>{i.articleName}</td>
                  <td>{i.habitualQuantity ?? "—"}{i.habitualIntervalDays != null && ` / ${i.habitualIntervalDays} d`}</td>
                  <td>{dt(i.lastPurchaseAt)}{i.lastQuantity != null && ` (${i.lastQuantity})`}</td>
                  <td>{dt(i.nextExpectedAt)}</td>
                  <td>{i.daysLate ? `${i.daysLate} d` : "—"}</td>
                  <td><Badge color={MAT_COLOR[i.status]}>{i.statusLabel}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function PurchaseAlerts({ mat }: { mat: ReturnType<typeof useMaterial> }) {
  const alerts = (mat.data?.items ?? []).filter((i) => i.status === "EM_ATRASO" || i.status === "ATRASO_SIGNIFICATIVO");
  return (
    <Section title="Alertas de compras em atraso" count={mat.data?.available ? alerts.length : undefined}>
      {!mat.data ? <Empty>A carregar…</Empty> : !mat.data.available ? <Empty>Indisponível sem linhas de artigos.</Empty> : alerts.length === 0 ? <Empty>Sem compras em atraso.</Empty> : (
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
          {alerts.map((a) => (
            <li key={a.articleKey}><b>{a.articleName}</b>: {a.daysLate} dias de atraso (habitual {a.habitualQuantity} a cada {a.habitualIntervalDays} dias)</li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function ClientFicha({ client, onClose, onPrev, onNext, position }: {
  client: Client; onClose: () => void; onPrev?: () => void; onNext?: () => void; position?: string;
}) {
  const mat = useMaterial(client);
  // Esc fecha; setas ↑/↓ (fora de campos de texto) mudam de cliente
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowUp" && onPrev) { e.preventDefault(); onPrev(); }
      else if (e.key === "ArrowDown" && onNext) { e.preventDefault(); onNext(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, onPrev, onNext]);
  return (
    <aside className="client-drawer" role="dialog" aria-label={`Ficha de ${client.name}`}>
      <div className="client-drawer-head">
        <h3 title={client.name}>{client.name}</h3>
        {position && <span style={{ fontSize: 12, color: "var(--color-muted)" }}>{position}</span>}
        <button className="btn" disabled={!onPrev} onClick={onPrev} title="Cliente anterior (↑)">‹</button>
        <button className="btn" disabled={!onNext} onClick={onNext} title="Cliente seguinte (↓)">›</button>
        <button className="btn" onClick={onClose} title="Fechar (Esc)">Fechar</button>
      </div>
      <div className="card">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: "8px 24px" }}>
          <Detail label="NIF" value={client.taxNumber} />
          <Detail label="Email" value={client.email} />
          <Detail label="Telefone" value={client.phone} />
          <Detail label="Telemóvel" value={client.mobile} />
          <Detail label="Zona" value={client.zone} />
          <Detail label="Comercial" value={client.comercial} />
          <Detail label="Estado" value={client.status} />
          <Detail label="Newsletter" value={client.newsletter} />
          {client.creditlimit != null && <Detail label="Plafond" value={`${Number(client.creditlimit).toLocaleString("pt-PT")} €`} />}
          <Detail label="WhatsApp" value={client.whatsappactive ? "Sim" : "Não"} />
          <Detail label="OS totais" value={client._count?.serviceOrders?.toString()} />
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", gap: 12, marginTop: 12, alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
          <ClientActivityPanel client={client} />
          <ClientNotes client={client} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
          <ClientValuesChart client={client} />
          <MaterialRegular mat={mat} />
          <PurchaseAlerts mat={mat} />
        </div>
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Oportunidades comerciais (só dos clientes do comercial autenticado)
// ---------------------------------------------------------------------------
type Oportunidade = {
  id: string; clientId: string; articleName: string; lastPurchaseAt: string; expectedAt: string;
  status: string; notes: string | null; daysLate: number; client: { id: string; name: string; comercial: string | null };
};

function OportunidadesView() {
  const [data, setData] = useState<{ available: boolean; limitations: string[]; items: Oportunidade[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function load() {
    try { setData(await api.get("/clients/comercial/oportunidades")); } catch (e) { setError(e instanceof Error ? e.message : "Erro."); }
  }
  useEffect(() => { load(); }, []);
  async function act(id: string, body: Record<string, unknown>) {
    try { await api.patch(`/clients/comercial/oportunidades/${id}`, body); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Erro."); }
  }
  if (error) return <div className="alert alert-error">{error}</div>;
  if (!data) return <div className="card"><Empty>A carregar…</Empty></div>;
  const items = [...data.items].sort((a, b) => b.daysLate - a.daysLate);
  return (
    <div className="card">
      {data.limitations.map((l) => <div key={l} className="alert" style={{ fontSize: 12, marginBottom: 8 }}>{l}</div>)}
      {items.length === 0 ? <Empty>Sem oportunidades em aberto.</Empty> : (
        <div style={{ overflowX: "auto" }}>
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th>Cliente</th><th>Artigo</th><th>Última compra</th><th>Prevista</th><th>Atraso</th><th>Estado</th><th>Observações</th><th /></tr></thead>
            <tbody>
              {items.map((o) => (
                <tr key={o.id}>
                  <td>{o.client.name}</td>
                  <td>{o.articleName}</td>
                  <td>{dt(o.lastPurchaseAt)}</td>
                  <td>{dt(o.expectedAt)}</td>
                  <td>{o.daysLate} d</td>
                  <td><Badge color={o.status === "CONTACTADA" ? "#dcfce7" : "#fee2e2"}>{o.status === "CONTACTADA" ? "Contactado" : "Em aberto"}</Badge></td>
                  <td>
                    <input defaultValue={o.notes ?? ""} placeholder="Observações…" style={{ fontSize: 12, width: 160 }}
                      onBlur={(e) => e.target.value !== (o.notes ?? "") && act(o.id, { action: "observacao", notes: e.target.value })} />
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {o.status !== "CONTACTADA" && <button className="btn" style={{ fontSize: 12 }} onClick={() => act(o.id, { action: "contactado" })}>Contactado</button>}{" "}
                    <button className="btn" style={{ fontSize: 12 }} onClick={() => act(o.id, { action: "adiar" })}>Adiar 7 dias</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Atribuições da carteira comercial (só administrador)
// ---------------------------------------------------------------------------
type AtribUser = {
  id: string; name: string; role: string; comercial: boolean; source: string | null;
  names: string[]; clients: number; suggestion: string | null;
};
type Atrib = {
  map: Record<string, string[]>;
  users: AtribUser[];
  comerciais: { name: string; clients: number; assignedTo: string[] }[];
};

function AtribuicoesView() {
  const [data, setData] = useState<Atrib | null>(null);
  const [draft, setDraft] = useState<Record<string, string[]>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const d = await api.get<Atrib>("/clients/comercial/atribuicoes");
    setData(d);
    setDraft(d.map ?? {});
  }
  useEffect(() => { load().catch((e) => setMsg({ ok: false, text: e instanceof Error ? e.message : "Erro." })); }, []);

  async function save() {
    setBusy(true); setMsg(null);
    try {
      await api.put("/clients/comercial/atribuicoes", { map: draft });
      await load();
      setMsg({ ok: true, text: "Atribuições guardadas." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Erro ao guardar." });
    } finally { setBusy(false); }
  }

  if (!data) return <div className="card">{msg ? <div className="alert alert-error">{msg.text}</div> : <Empty>A carregar…</Empty>}</div>;
  const toggle = (u: AtribUser, on: boolean) => {
    const next = { ...draft };
    if (on) next[u.id] = next[u.id] ?? [];
    else delete next[u.id];
    setDraft(next);
  };
  const setNames = (uid: string, names: string[]) => setDraft({ ...draft, [uid]: names });
  const unassigned = data.comerciais.filter((c) => c.assignedTo.length === 0);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", gap: 12, alignItems: "start" }}>
      <div className="card">
        <h3 style={{ marginTop: 0, fontSize: 14 }}>Utilizadores comerciais</h3>
        <p style={{ fontSize: 12, color: "var(--color-muted)", marginTop: 0 }}>
          Um utilizador marcado como comercial só vê os clientes e as O.S. da sua carteira e deixa de aceder às áreas de produção que mostram OS de todos os clientes.
          Sem nomes escolhidos, usa-se o nome do utilizador se coincidir de forma inequívoca. Os administradores veem sempre tudo.
        </p>
        {msg && <div className={`alert ${msg.ok ? "" : "alert-error"}`}>{msg.text}</div>}
        <datalist id="comerciais-goldylocks">{data.comerciais.map((c) => <option key={c.name} value={c.name} />)}</datalist>
        <table className="table" style={{ fontSize: 13 }}>
          <thead><tr><th>Utilizador</th><th>Comercial</th><th>Nomes no Goldylocks</th><th>Clientes</th></tr></thead>
          <tbody>
            {data.users.filter((u) => u.role !== "ADMINISTRADOR").map((u) => {
              const on = draft[u.id] !== undefined;
              const names = draft[u.id] ?? [];
              return (
                <tr key={u.id}>
                  <td>{u.name}<div style={{ fontSize: 11, color: "var(--color-muted)" }}>{u.role}</div></td>
                  <td><input type="checkbox" checked={on} onChange={(e) => toggle(u, e.target.checked)} /></td>
                  <td>
                    {on ? (
                      <>
                        {names.map((n, i) => (
                          <div key={i} style={{ display: "flex", gap: 4, marginBottom: 2 }}>
                            <input list="comerciais-goldylocks" value={n} style={{ fontSize: 12, flex: 1 }}
                              onChange={(e) => setNames(u.id, names.map((x, j) => (j === i ? e.target.value : x)))} />
                            <button className="btn" style={{ fontSize: 11, padding: "0 6px" }} onClick={() => setNames(u.id, names.filter((_, j) => j !== i))}>×</button>
                          </div>
                        ))}
                        <button className="btn" style={{ fontSize: 11, padding: "1px 6px" }} onClick={() => setNames(u.id, [...names, ""])}>+ nome</button>
                        {names.length === 0 && (
                          <div style={{ fontSize: 11, color: u.source === "sem-correspondencia" ? "#b91c1c" : "var(--color-muted)" }}>
                            {u.source === "sem-correspondencia" ? "Sem correspondência segura pelo nome: sem acesso." : "Pelo nome do utilizador."}
                          </div>
                        )}
                      </>
                    ) : u.suggestion ? <span style={{ fontSize: 11, color: "var(--color-muted)" }}>Sugestão: nome coincide com um comercial</span> : "—"}
                  </td>
                  <td style={{ textAlign: "right" }}>{u.comercial ? u.clients : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <button className="btn btn-primary" disabled={busy} onClick={save}>Guardar</button>
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0, fontSize: 14 }}>Comerciais no Goldylocks</h3>
        {unassigned.length > 0 && <div className="alert" style={{ fontSize: 12 }}>{unassigned.length} sem utilizador atribuído: os seus clientes só são visíveis para administradores.</div>}
        <table className="table" style={{ fontSize: 13 }}>
          <thead><tr><th>Comercial</th><th style={{ textAlign: "right" }}>Clientes</th><th>Utilizador</th></tr></thead>
          <tbody>
            {data.comerciais.map((c) => (
              <tr key={c.name}><td>{c.name}</td><td style={{ textAlign: "right" }}>{c.clients}</td><td>{c.assignedTo.join(", ") || "—"}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
