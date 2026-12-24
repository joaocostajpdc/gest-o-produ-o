import React, { useEffect, useMemo, useRef, useState } from "react";
import { api, downloadBlob } from "../api/client";
import { Client, ServiceOrderStatus } from "../types";
import { Link } from "react-router-dom";
import { PriorityBadge, StatusBadge } from "../components/Badges";
import { AcessoNegado, IconCadeado } from "../components/AccessRequests";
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

export function Badge({ children, color }: { children: React.ReactNode; color?: string; }) {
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
  // Um acesso por separador (2026-12-23), dado em Acessos.
  const listagem = useFeature("clientesListagem").available;
  const analyticsFt = useFeature("clientesAnalytics").available;
  const oportunidadesFt = useFeature("clientesOportunidades").available;
  const { user } = useAuth();

  const [escolhida, setView] = useState<View | null>(null);
  // Sem Listagem, abre no primeiro separador a que a pessoa tem acesso.
  const view: View = escolhida ?? (listagem ? "lista" : analyticsFt ? "analytics" : oportunidadesFt ? "oportunidades" : "lista");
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
  const [retirados, setRetirados] = useState(false);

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
      if (retirados) params.set("retirados", "1");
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
    if (listagem) {
      loadMeta();
      loadClients();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listagem]);

  // Pesquisa com debounce simples
  useEffect(() => {
    if (!listagem) return;
    const t = setTimeout(() => loadClients(), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, zona, comercialFiltro, statusFiltro, retirados]);

  useEffect(() => {
    if (view === "analytics" && analyticsFt && !analytics) loadAnalytics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, analyticsFt]);

  const filtered = useMemo(() => clients, [clients]);

  // Abre a ficha a partir de outro separador (a ficha vive na Listagem).
  async function openClient(id: string) {
    try {
      const c = clients.find((x) => x.id === id) ?? (await api.get<Client[]>("/clients/comercial")).find((x) => x.id === id);
      if (!c) return;
      setSelected(c);
      setView("lista");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao abrir o cliente.");
    }
  }

  if (clientes.loading) return null;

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
          ["lista", "Listagem", listagem],
          ["analytics", "Analytics", analyticsFt],
          ["oportunidades", "Oportunidades", oportunidadesFt],
          ...(user?.role === "ADMINISTRADOR" ? [["atribuicoes", "Atribuições", true]] : []),
        ] as [typeof view, string, boolean][]).map(([key, label, tem]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            className={`page-tab${view === key ? " active" : ""}`}
            onClick={() => setView(key)}
          >
            {label}
            {!tem && <IconCadeado />}
          </button>
        ))}
      </div>

      {view === "lista" && !listagem && <AcessoNegado k="clientesListagem" />}
      {view === "analytics" && !analyticsFt && <AcessoNegado k="clientesAnalytics" />}
      {view === "oportunidades" && !oportunidadesFt && <AcessoNegado k="clientesOportunidades" />}

      {view === "lista" && listagem && (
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
              {user?.role === "ADMINISTRADOR" && (
                <div className="form-group">
                  <label>&nbsp;</label>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 400 }}>
                    <input type="checkbox" checked={retirados} onChange={(e) => { setRetirados(e.target.checked); setSelected(null); }} />
                    Mostrar retirados
                  </label>
                </div>
              )}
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
                onUpdated={(u) => {
                  // Retirado/reposto: sai da lista que está a ser vista e fecha a ficha.
                  if ("archivedAt" in u && !!u.archivedAt !== retirados) {
                    setClients((cs) => cs.filter((x) => x.id !== u.id));
                    setSelected(null);
                    return;
                  }
                  setClients((cs) => cs.map((x) => (x.id === u.id ? { ...x, ...u } : x)));
                  setSelected((cur) => (cur && cur.id === u.id ? { ...cur, ...u } : cur));
                }}
              />
            );
          })()}
        </>
      )}

      {view === "analytics" && analyticsFt && (
        <AnalyticsView analytics={analytics} periodo={periodo} onPeriodo={handlePeriodo} />
      )}

      {view === "oportunidades" && oportunidadesFt && <OportunidadesView onOpenClient={listagem ? openClient : undefined} />}

      {view === "atribuicoes" && user?.role === "ADMINISTRADOR" && <AtribuicoesView />}
    </div>
  );
}

export function Detail({ label, value }: { label: string; value?: string | null }) {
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
  faturas: DocRow[];
  encomendasHistoricas: DocRow[];
  orcamentos: { id: string; num: string | null; date: string | null; estado: string | null; base: number | null; total: number | null }[];
  orcamentosNota: string | null;
};
type OrdersSummary = {
  pendingCount: number; pendingOnlyCount: number; partialCount: number; pendingValue: number; partialPendingValue: number;
  validationCount: number; validationValue: number; deliveredCount: number; cancelledCount: number; unlinkedCreditNotes: number;
};
type Valores = { meses: number; mensal: { mes: string; net: number }[]; total: number; anterior: number; variacao: number | null; encomendasPendentes: OrdersSummary };
type OrderInvoice = { docType: string; docNumber: string; date: string; net: number; method: string; methodLabel: string; value: number; decidedBy: string | null };
type Order = {
  docType: string; docNumber: string; date: string; status: "PENDENTE" | "PARCIAL" | "FATURADA" | "ANULADA"; statusLabel: string;
  total: number; invoicedValue: number; pendingValue: number; quantity: number | null; invoicedQty: number | null; pendingQty: number | null;
  hasLines: boolean;
  lines: { lineNo: number; articleRef: string | null; articleName: string; unit: string | null; net: number; cancelled: boolean; quantity: number | null; invoicedQty: number | null; pendingQty: number | null }[];
  invoices: OrderInvoice[]; suggestions: OrderInvoice[]; validation: string[];
  source: { filename: string | null; importedAt: string | null } | null;
};
type Encomendas = { orders: Order[]; summary: OrdersSummary };
type Nota = { id: string; authorId: string | null; authorName: string; content: string; pinned: boolean; createdAt: string; updatedAt: string };
type Material = {
  available: boolean;
  limitation?: string;
  items: {
    articleKey: string; articleName: string; status: string; statusLabel: string; reason?: string;
    habitualQuantity: number | null; habitualIntervalDays: number | null; lastPurchaseAt: string | null;
    lastQuantity: number | null; nextExpectedAt: string | null; daysLate: number;
    articleRef?: string | null; orderedQty?: number; invoicedQty?: number; pendingQty?: number;
    orderedValue?: number; invoicedValue?: number; purchaseCount?: number; origin?: "SO_ENCOMENDADO" | "SO_FATURADO" | "ENCOMENDADO_FATURADO";
  }[];
};

export const eur = (n: number | null | undefined) => (n == null ? "—" : `${n.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`);
export const dt = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("pt-PT") : "—");
const MAT_COLOR: Record<string, string> = {
  ATRASO_SIGNIFICATIVO: "#fecaca",
  EM_ATRASO: "#fee2e2",
  COMPRA_PROXIMA: "#fef3c7",
  ENCOMENDA_PENDENTE: "#dbeafe",
  REGULAR: "#dcfce7",
};

/** Carrega dados de um cliente e descarta respostas de um cliente anterior. */
export function useClientData<T>(clientId: string, path: string | null, reloadKey = 0) {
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

export function Section({ title, count, children, defaultOpen = true }: { title: string; count?: number; children: React.ReactNode; defaultOpen?: boolean }) {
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

export const Empty = ({ children }: { children: React.ReactNode }) => (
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

const ORDER_COLOR: Record<Order["status"], string> = { PENDENTE: "#fef3c7", PARCIAL: "#dbeafe", FATURADA: "#dcfce7", ANULADA: "#e5e7eb" };
const qty = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString("pt-PT", { maximumFractionDigits: 3 }));
type OrderTab = "pendentes" | "entregues" | "anuladas" | "todas";

/**
 * Encomendas do cliente (2026-12-14): documentos de encomendas importados em
 * Objetivos, cruzados no backend com as faturas. Pendentes por omissão; as
 * entregues e anuladas ficam no histórico (nada é apagado).
 */
function ClientOrders({ client }: { client: Client }) {
  const [reload, setReload] = useState(0);
  const { data, error } = useClientData<Encomendas>(client.id, `/clients/comercial/${client.id}/encomendas`, reload);
  const [tab, setTab] = useState<OrderTab>("pendentes");
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setTab("pendentes"); setOpen(null); setAll(false); setErr(null); }, [client.id]);

  async function decide(o: Order, i: OrderInvoice, decision: "CONFIRMADA" | "REJEITADA" | null) {
    setBusy(true); setErr(null);
    try {
      await api.post(`/clients/comercial/${client.id}/encomendas/correspondencia`, {
        orderDocType: o.docType, orderDocNumber: o.docNumber, invoiceDocType: i.docType, invoiceDocNumber: i.docNumber, decision,
      });
      setReload((r) => r + 1);
    } catch (e) { setErr(e instanceof Error ? e.message : "Erro."); } finally { setBusy(false); }
  }

  const orders = data?.orders ?? [];
  const inTab = (o: Order) =>
    tab === "todas" || (tab === "pendentes" ? o.status === "PENDENTE" || o.status === "PARCIAL" : tab === "entregues" ? o.status === "FATURADA" : o.status === "ANULADA");
  const rows = orders.filter(inTab);
  const shown = all ? rows : rows.slice(0, 15);
  // colunas de quantidades só quando há linhas de artigos (documentos só com totais não as têm)
  const withQty = rows.some((o) => o.quantity != null);
  const count = (t: OrderTab) => orders.filter((o) => t === "todas" || (t === "pendentes" ? o.status === "PENDENTE" || o.status === "PARCIAL" : t === "entregues" ? o.status === "FATURADA" : o.status === "ANULADA")).length;
  const tabs: [OrderTab, string][] = [["pendentes", "Pendentes"], ["entregues", "Entregues"], ["anuladas", "Anuladas"], ["todas", "Todas"]];

  return (
    <Section title="Encomendas pendentes" count={data ? data.summary.pendingCount : undefined}>
      {(error || err) && <div className="alert alert-error">{error || err}</div>}
      {!data ? <Empty>A carregar…</Empty> : orders.length === 0 ? <Empty>Sem encomendas importadas em Objetivos para este cliente.</Empty> : (
        <>
          <div style={{ display: "flex", gap: 4, marginBottom: 8, flexWrap: "wrap", alignItems: "center" }}>
            {tabs.map(([k, label]) => (
              <button key={k} className={`btn${tab === k ? " btn-primary" : ""}`} style={{ fontSize: 12, padding: "2px 8px" }} onClick={() => { setTab(k); setOpen(null); setAll(false); }}>
                {label} ({count(k)})
              </button>
            ))}
            {data.summary.validationCount > 0 && (
              <span style={{ fontSize: 12, color: "#92400e", marginLeft: "auto" }} title="Encomendas pendentes sem fatura correspondente fiável">⚠ {data.summary.validationCount} a validar</span>
            )}
          </div>
          {!withQty && rows.length > 0 && <div style={{ fontSize: 11, color: "var(--color-muted)", marginBottom: 6 }}>Documentos importados só com totais: sem artigos nem quantidades.</div>}
          {rows.length === 0 ? <Empty>{tab === "pendentes" ? "Sem encomendas pendentes." : "Sem encomendas."}</Empty> : (
            <div style={{ overflowX: "auto" }}>
              <table className="table" style={{ fontSize: 12 }}>
                <thead>
                  <tr>
                    <th>Encomenda</th><th>Data</th>
                    {withQty && <><th>Artigos</th><th style={{ textAlign: "right" }}>Qtd. enc.</th><th style={{ textAlign: "right" }}>Qtd. fat.</th><th style={{ textAlign: "right" }}>Qtd. pend.</th></>}
                    <th style={{ textAlign: "right" }}>Valor total</th><th style={{ textAlign: "right" }}>Valor pend.</th><th>Estado</th><th>Fatura</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((o) => {
                    const k = `${o.docType}|${o.docNumber}`;
                    const live = o.lines.filter((l) => !l.cancelled);
                    return (
                      <React.Fragment key={k}>
                        <tr style={{ cursor: "pointer" }} onClick={() => setOpen(open === k ? null : k)} title="Ver artigos e documentos">
                          <td style={{ whiteSpace: "nowrap" }}>{open === k ? "▾" : "▸"} {o.docNumber}{o.validation.length > 0 && <span title={o.validation.join("\n")} style={{ color: "#b45309" }}> ⚠</span>}</td>
                          <td>{dt(o.date)}</td>
                          {withQty && <>
                            <td>{!o.hasLines ? <span style={{ color: "var(--color-muted)" }}>só totais</span> : `${(live.length || o.lines.length)} artigo${(live.length || o.lines.length) === 1 ? "" : "s"}`}</td>
                            <td style={{ textAlign: "right" }}>{qty(o.quantity)}</td>
                            <td style={{ textAlign: "right" }}>{qty(o.invoicedQty)}</td>
                            <td style={{ textAlign: "right" }}>{qty(o.pendingQty)}</td>
                          </>}
                          <td style={{ textAlign: "right" }}>{eur(o.total)}</td>
                          <td style={{ textAlign: "right", fontWeight: o.pendingValue > 0 ? 600 : undefined }}>{eur(o.pendingValue)}</td>
                          <td><Badge color={ORDER_COLOR[o.status]}>{o.statusLabel}</Badge></td>
                          <td style={{ whiteSpace: "nowrap" }}>{o.invoices.length ? o.invoices.map((i) => i.docNumber).join(", ") : o.suggestions.length ? <span style={{ color: "#b45309" }}>sugestão</span> : "—"}</td>
                        </tr>
                        {open === k && (
                          <tr>
                            <td colSpan={withQty ? 10 : 6} style={{ whiteSpace: "normal", background: "var(--color-surface-2, #f9fafb)" }}>
                              <OrderDetail o={o} busy={busy} onDecide={(i, d) => decide(o, i, d)} />
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
              {rows.length > 15 && (
                <button className="btn" style={{ fontSize: 12, marginTop: 6 }} onClick={() => setAll(!all)}>
                  {all ? "Mostrar menos" : `Ver todas (${rows.length})`}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Section>
  );
}

function OrderDetail({ o, busy, onDecide }: { o: Order; busy: boolean; onDecide: (i: OrderInvoice, d: "CONFIRMADA" | "REJEITADA" | null) => void }) {
  const small = { fontSize: 11, padding: "1px 6px" };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "4px 0" }}>
      {o.validation.map((v, n) => <div key={n} className="alert" style={{ fontSize: 12, margin: 0 }}>⚠ {v}</div>)}
      {o.hasLines ? (
        <table className="table" style={{ fontSize: 12, margin: 0 }}>
          <thead><tr><th>Ref.</th><th>Artigo</th><th style={{ textAlign: "right" }}>Encomendada</th><th style={{ textAlign: "right" }}>Faturada</th><th style={{ textAlign: "right" }}>Pendente</th><th style={{ textAlign: "right" }}>Líquido</th></tr></thead>
          <tbody>
            {o.lines.map((l) => (
              <tr key={l.lineNo} style={{ textDecoration: l.cancelled ? "line-through" : undefined, color: l.cancelled ? "var(--color-muted)" : undefined }}>
                <td>{l.articleRef ?? "—"}</td><td>{l.articleName}</td>
                <td style={{ textAlign: "right" }}>{qty(l.quantity)}{l.unit ? ` ${l.unit}` : ""}</td>
                <td style={{ textAlign: "right" }}>{qty(l.invoicedQty)}</td>
                <td style={{ textAlign: "right" }}>{qty(l.pendingQty)}</td>
                <td style={{ textAlign: "right" }}>{eur(l.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <Empty>Documento importado só com totais (sem linhas de artigos). Para ver os artigos, importar em Objetivos o relatório de linhas deste período.</Empty>}
      <div style={{ fontSize: 12 }}>
        <b>Faturas associadas</b>
        {o.invoices.length === 0 && o.suggestions.length === 0 && <div style={{ color: "var(--color-muted)" }}>Nenhuma fatura correspondente identificada.</div>}
        {o.invoices.map((i) => (
          <div key={`f${i.docType}${i.docNumber}`} style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 4 }}>
            <span style={{ flex: 1 }}>{i.docType} {i.docNumber} · {dt(i.date)} · {eur(i.net)} — {i.methodLabel}{i.decidedBy ? ` (${i.decidedBy})` : ""}{i.value !== i.net ? ` · atribuído ${eur(i.value)}` : ""}</span>
            {i.method === "CONFIRMADA"
              ? <button className="btn" style={small} disabled={busy} onClick={() => onDecide(i, null)}>Desfazer</button>
              : <button className="btn" style={small} disabled={busy} onClick={() => confirm(`Esta encomenda não corresponde à ${i.docType} ${i.docNumber}?`) && onDecide(i, "REJEITADA")}>Não corresponde</button>}
          </div>
        ))}
        {o.suggestions.map((i) => (
          <div key={`s${i.docType}${i.docNumber}`} style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 4, color: "#92400e" }}>
            <span style={{ flex: 1 }}>Possível: {i.docType} {i.docNumber} · {dt(i.date)} · {eur(i.net)}</span>
            <button className="btn btn-primary" style={small} disabled={busy} onClick={() => onDecide(i, "CONFIRMADA")}>Confirmar</button>
            <button className="btn" style={small} disabled={busy} onClick={() => onDecide(i, "REJEITADA")}>Rejeitar</button>
          </div>
        ))}
      </div>
      {o.source && <div style={{ fontSize: 11, color: "var(--color-muted)" }}>Origem: {o.source.filename ?? "importação"}{o.source.importedAt ? `, importado em ${new Date(o.source.importedAt).toLocaleString("pt-PT")}` : ""}</div>}
    </div>
  );
}

function ClientActivityPanel({ client }: { client: Client }) {
  const { data, error } = useClientData<Atividade>(client.id, `/clients/comercial/${client.id}/atividade`);
  if (error) return <div className="alert alert-error">{error}</div>;
  if (!data) return <div className="card"><Empty>A carregar documentos…</Empty></div>;
  return (
    <>
      <ClientOrders client={client} />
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

/** Notas de uma ficha (cliente ou prospeção); base = rota da API das notas. */
export function NotesPanel({ ownerId, base, title }: { ownerId: string; base: string; title: string }) {
  const { user } = useAuth();
  const [reload, setReload] = useState(0);
  const { data, error } = useClientData<Nota[]>(ownerId, base, reload);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setText(""); setEditing(null); setErr(null); }, [ownerId]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true); setErr(null);
    try { await fn(); setReload((r) => r + 1); } catch (e) { setErr(e instanceof Error ? e.message : "Erro."); } finally { setBusy(false); }
  }
  const canEdit = (n: Nota) => user?.role === "ADMINISTRADOR" || n.authorId === user?.id;

  return (
    <Section title={title} count={data?.length}>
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

type ClientFile = { id: string; filename: string; mimeType: string; size: number; uploadedById: string | null; uploadedByName: string; createdAt: string };
const CLIENT_FILE_MAX = 20 * 1024 * 1024;
const fileSize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB`);
// Abrem num separador; HTML abre numa janela isolada; o resto é descarregado.
const TAB_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"];

function ClientFiles({ client }: { client: Client }) {
  const { user } = useAuth();
  const [reload, setReload] = useState(0);
  const base = `/clients/comercial/${client.id}/documentos`;
  const { data, error } = useClientData<ClientFile[]>(client.id, base, reload);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [html, setHtml] = useState<{ name: string; content: string } | null>(null);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e) { setErr(e instanceof Error ? e.message : "Erro."); } finally { setBusy(false); }
  }

  const upload = (files: File[]) => run(async () => {
    try {
      for (const f of files) {
        if (f.size > CLIENT_FILE_MAX) throw new Error(`"${f.name}" tem mais de 20 MB.`);
        await api.postFile(`${base}?${new URLSearchParams({ name: f.name, type: f.type })}`, f, "application/octet-stream");
      }
    } finally {
      setReload((r) => r + 1);
    }
  });

  function open(f: ClientFile) {
    // o separador tem de ser aberto no clique, antes do pedido, para não ser bloqueado
    const tab = TAB_TYPES.includes(f.mimeType) ? window.open("", "_blank") : null;
    run(async () => {
      try {
        const blob = await api.getBlob(`${base}/${f.id}`);
        if (tab) {
          const url = URL.createObjectURL(new Blob([blob], { type: f.mimeType }));
          tab.location.href = url;
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } else if (f.mimeType === "text/html") setHtml({ name: f.filename, content: await blob.text() });
        else downloadBlob(blob, f.filename);
      } catch (e) {
        tab?.close();
        throw e;
      }
    });
  }

  useEffect(() => {
    if (!html) return;
    // Esc fecha primeiro o documento, não a ficha
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopImmediatePropagation(); setHtml(null); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [html]);

  return (
    <Section title="Ficha de abertura e documentos" count={data?.length}>
      {(error || err) && <div className="alert alert-error">{error || err}</div>}
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const fs = [...e.dataTransfer.files]; if (fs.length && !busy) upload(fs); }}
        style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", border: "1px dashed var(--color-border, #cbd5e1)", borderRadius: 6, padding: 8, marginBottom: 8, background: over ? "#eff6ff" : undefined }}
      >
        <input ref={input} type="file" multiple hidden onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ""; if (fs.length) upload(fs); }} />
        <button className="btn btn-primary" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Aguarde…" : "Anexar ficheiro"}</button>
        <span style={{ fontSize: 12, color: "var(--color-muted)" }}>ou arraste para aqui (PDF, imagem, e-mail, Word… até 20 MB)</span>
      </div>
      {!data ? !error && <Empty>A carregar…</Empty> : data.length === 0 ? <Empty>Sem documentos anexados.</Empty> : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {data.map((f) => (
            <div key={f.id} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", border: "1px solid var(--color-border, #e5e7eb)", borderRadius: 6, padding: "6px 8px" }}>
              <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                <div style={{ fontSize: 13, overflowWrap: "anywhere" }}>{f.filename}</div>
                <div style={{ fontSize: 11, color: "var(--color-muted)" }}>{fileSize(f.size)} · {f.uploadedByName} · {new Date(f.createdAt).toLocaleString("pt-PT")}</div>
              </div>
              <button className="btn" style={{ fontSize: 11, padding: "1px 6px" }} disabled={busy} onClick={() => open(f)}>Abrir</button>
              <button className="btn" style={{ fontSize: 11, padding: "1px 6px" }} disabled={busy} onClick={() => run(async () => downloadBlob(await api.getBlob(`${base}/${f.id}`), f.filename))}>Descarregar</button>
              {(user?.role === "ADMINISTRADOR" || f.uploadedById === user?.id) && (
                <button className="btn" style={{ fontSize: 11, padding: "1px 6px" }} disabled={busy} onClick={() => confirm(`Eliminar "${f.filename}"?`) && run(async () => { await api.delete(`${base}/${f.id}`); setReload((r) => r + 1); })}>Eliminar</button>
              )}
            </div>
          ))}
        </div>
      )}
      {html && (
        <div role="dialog" aria-label={html.name} style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,.5)", padding: 16, display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", background: "#fff", padding: "8px 12px", borderRadius: "6px 6px 0 0" }}>
            <strong style={{ flex: 1, fontSize: 13, overflowWrap: "anywhere" }}>{html.name}</strong>
            <button className="btn" onClick={() => setHtml(null)}>Fechar documento</button>
          </div>
          {/* sandbox vazio: sem scripts nem acesso à sessão da app */}
          <iframe title={html.name} sandbox="" srcDoc={html.content} style={{ flex: 1, border: 0, background: "#fff", borderRadius: "0 0 6px 6px" }} />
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
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginBottom: 10 }}>
            <Detail label="Encomendas pendentes (valor)" value={eur(data.encomendasPendentes.pendingValue)} />
            <Detail label="Parciais por entregar" value={eur(data.encomendasPendentes.partialPendingValue)} />
            <Detail label="Nº encomendas pendentes" value={String(data.encomendasPendentes.pendingCount)} />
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
            Faturado: inclui notas de crédito (valor negativo). Pendentes: encomendas importadas em Objetivos ainda não faturadas (não as OS), sem IVA, separadas do faturado.
            {data.encomendasPendentes.validationCount > 0 && ` Inclui ${eur(data.encomendasPendentes.validationValue)} em ${data.encomendasPendentes.validationCount} encomenda(s) a validar.`}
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
            <thead><tr><th>Ref.</th><th>Artigo</th><th style={{ textAlign: "right" }}>Encomendado</th><th style={{ textAlign: "right" }}>Faturado</th><th>Frequência</th><th>Última</th><th style={{ textAlign: "right" }}>Valor acumulado</th><th>Estado</th></tr></thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.articleKey} title={i.reason}>
                  <td>{i.articleRef ?? "—"}</td>
                  <td>
                    {i.articleName}
                    {i.origin === "SO_ENCOMENDADO" && <span style={{ fontSize: 10, color: "#92400e" }}> · só encomendado</span>}
                    {i.origin === "SO_FATURADO" && <span style={{ fontSize: 10, color: "var(--color-muted)" }}> · só faturado</span>}
                  </td>
                  <td style={{ textAlign: "right" }}>{qty(i.orderedQty)}</td>
                  <td style={{ textAlign: "right" }}>{qty(i.invoicedQty)}</td>
                  <td>{i.purchaseCount != null ? `${i.purchaseCount}×` : ""}{i.habitualIntervalDays != null ? ` / ${i.habitualIntervalDays} d` : ""}</td>
                  <td>{dt(i.lastPurchaseAt)}</td>
                  <td style={{ textAlign: "right" }} title={`Encomendado ${eur(i.orderedValue)} · faturado ${eur(i.invoicedValue)}`}>{eur(i.invoicedValue ? i.invoicedValue : i.orderedValue)}</td>
                  <td><Badge color={MAT_COLOR[i.status]}>{i.statusLabel}</Badge>{i.daysLate ? <span style={{ fontSize: 11 }}> {i.daysLate} d</span> : null}</td>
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

const fmtEuro = (v: number | string | null | undefined) =>
  v != null && v !== "" ? `${Number(v).toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` : null;

type ClientForm = Record<"taxNumber" | "email" | "phone" | "mobile" | "zone" | "comercial" | "status" | "newsletter" | "creditlimit" | "paymentTerms", string> & { whatsappactive: boolean };
const FORM_FIELDS: { key: Exclude<keyof ClientForm, "whatsappactive">; label: string }[] = [
  { key: "taxNumber", label: "NIF" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Telefone" },
  { key: "mobile", label: "Telemóvel" },
  { key: "zone", label: "Zona" },
  { key: "comercial", label: "Comercial" },
  { key: "status", label: "Estado" },
  { key: "newsletter", label: "Newsletter" },
  { key: "creditlimit", label: "Plafond (€)" },
  { key: "paymentTerms", label: "Condições de pagamento" },
];
const toForm = (c: Client): ClientForm => ({
  taxNumber: c.taxNumber ?? "", email: c.email ?? "", phone: c.phone ?? "", mobile: c.mobile ?? "",
  zone: c.zone ?? "", comercial: c.comercial ?? "", status: c.status ?? "", newsletter: c.newsletter ?? "",
  creditlimit: c.creditlimit != null ? String(c.creditlimit) : "", paymentTerms: c.paymentTerms ?? "",
  whatsappactive: !!c.whatsappactive,
});

/** Dados do cliente: o administrador edita os campos e pode retirar/repor o cliente na lista. */
function ClientData({ client, onUpdated }: { client: Client; onUpdated?: (c: Partial<Client> & { id: string }) => void }) {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMINISTRADOR";
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<ClientForm>(() => toForm(client));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setEditing(false); setErr(null); }, [client.id]);

  async function send(body: Record<string, unknown>) {
    setBusy(true); setErr(null);
    try {
      const r = await api.patch<Partial<Client> & { id: string }>(`/clients/comercial/${client.id}/dados`, body);
      onUpdated?.(r);
      return true;
    } catch (e) { setErr(e instanceof Error ? e.message : "Erro ao guardar."); return false; } finally { setBusy(false); }
  }
  async function save() {
    if (await send({ ...form })) setEditing(false);
  }
  async function toggleArchived() {
    const archive = !client.archivedAt;
    if (archive && !window.confirm(`Retirar "${client.name}" da lista de clientes?\n\nO histórico (OS, documentos, notas e anexos) mantém-se e pode repor o cliente mais tarde em "Mostrar retirados".`)) return;
    await send({ archived: archive });
  }

  const labelStyle = { fontSize: 11, fontWeight: 600, textTransform: "uppercase", color: "var(--color-muted)", letterSpacing: "0.05em" } as const;
  return (
    <div className="card">
      {client.archivedAt && (
        <div style={{ fontSize: 13, color: "#92400e", background: "#fef3c7", padding: "4px 8px", borderRadius: 4, marginBottom: 8 }}>
          Retirado da lista de clientes em {new Date(client.archivedAt).toLocaleDateString("pt-PT")}.
        </div>
      )}
      {editing ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: "8px 24px" }}>
          {FORM_FIELDS.map(({ key, label }) => (
            <label key={key} style={{ display: "block" }}>
              <div style={labelStyle}>{label}</div>
              <input value={form[key]} inputMode={key === "creditlimit" ? "decimal" : undefined} style={{ fontSize: 13, width: "100%" }}
                onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { e.stopPropagation(); setEditing(false); } }} />
            </label>
          ))}
          <label style={{ display: "block" }}>
            <div style={labelStyle}>WhatsApp</div>
            <input type="checkbox" checked={form.whatsappactive} onChange={(e) => setForm((f) => ({ ...f, whatsappactive: e.target.checked }))} /> Sim
          </label>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: "8px 24px" }}>
          <Detail label="NIF" value={client.taxNumber} />
          <Detail label="Email" value={client.email} />
          <Detail label="Telefone" value={client.phone} />
          <Detail label="Telemóvel" value={client.mobile} />
          <Detail label="Zona" value={client.zone} />
          <Detail label="Comercial" value={client.comercial} />
          <Detail label="Estado" value={client.status} />
          <Detail label="Newsletter" value={client.newsletter} />
          <Detail label="Plafond" value={fmtEuro(client.creditlimit)} />
          <Detail label="Condições de pagamento" value={client.paymentTerms} />
          <Detail label="WhatsApp" value={client.whatsappactive ? "Sim" : "Não"} />
          <Detail label="OS totais" value={client._count?.serviceOrders?.toString()} />
        </div>
      )}
      {isAdmin && (
        <div style={{ display: "flex", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
          {editing ? (
            <>
              <button className="btn btn-primary" disabled={busy} onClick={save}>Guardar</button>
              <button className="btn" disabled={busy} onClick={() => setEditing(false)}>Cancelar</button>
            </>
          ) : (
            <>
              <button className="btn" disabled={busy} onClick={() => { setForm(toForm(client)); setEditing(true); }}>Editar dados</button>
              <button className="btn" disabled={busy} onClick={toggleArchived}>
                {client.archivedAt ? "Repor na lista de clientes" : "Retirar da lista de clientes"}
              </button>
            </>
          )}
        </div>
      )}
      {err && <div style={{ fontSize: 12, color: "#b91c1c", marginTop: 4 }}>{err}</div>}
    </div>
  );
}

function ClientFicha({ client, onClose, onPrev, onNext, position, onUpdated }: {
  client: Client; onClose: () => void; onPrev?: () => void; onNext?: () => void; position?: string;
  onUpdated?: (c: Partial<Client> & { id: string }) => void;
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
      <ClientData client={client} onUpdated={onUpdated} />
      <div style={{ marginTop: 12 }}>
        <ClientFiles key={client.id} client={client} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", gap: 12, marginTop: 12, alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
          <ClientActivityPanel client={client} />
          <NotesPanel ownerId={client.id} base={`/clients/comercial/${client.id}/notas`} title="Notas do cliente" />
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
type OppCliente = { id: string; name: string; comercial: string | null; phone: string | null; mobile: string | null };
type Oportunidade = {
  id: string; clientId: string; articleName: string; lastPurchaseAt: string; expectedAt: string;
  status: string; notes: string | null; daysLate: number; client: OppCliente;
};
type MotivoCliente = "ATRASADO" | "QUEBRA" | "PARADO";
type OportunidadeCliente = {
  id: string; clientId: string; status: string; notes: string | null; contactedAt: string | null; client: OppCliente;
  reasons: MotivoCliente[]; lastOrderAt: string; daysSince: number; habitualIntervalDays: number | null;
  valueNow: number; valueLastYear: number; valueAtStake: number;
};
type OportunidadesData = {
  available: boolean; limitations: string[]; items: Oportunidade[]; clientes: OportunidadeCliente[]; dataUntil: string | null;
};

const MOTIVO: Record<MotivoCliente, { label: string; color: string }> = {
  ATRASADO: { label: "Atrasado", color: "#fee2e2" },
  QUEBRA: { label: "Em quebra", color: "#fef3c7" },
  PARADO: { label: "Parado", color: "#e5e7eb" },
};

function motivoDetalhe(o: OportunidadeCliente, m: MotivoCliente) {
  if (m === "ATRASADO") return `Costuma encomendar a cada ${Math.round(o.habitualIntervalDays ?? 0)} dias; não encomenda há ${o.daysSince}.`;
  if (m === "QUEBRA") return `${eur(o.valueNow)} em 90 dias; no ano passado, ${eur(o.valueLastYear)}.`;
  return `Sem encomendas há ${o.daysSince} dias.`;
}

function OportunidadesView({ onOpenClient }: { onOpenClient?: (id: string) => void }) {
  const [data, setData] = useState<OportunidadesData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [motivo, setMotivo] = useState<MotivoCliente | null>(null);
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
  const contactado = (o: { status: string }) => (o.status === "CONTACTADA" ? 1 : 0);
  const clientes = data.clientes
    .filter((o) => !motivo || o.reasons.includes(motivo))
    .sort((a, b) => contactado(a) - contactado(b) || b.valueAtStake - a.valueAtStake);

  const seguimento = (o: { id: string; status: string; notes: string | null }) => (
    <>
      <td data-label="Estado" style={{ whiteSpace: "nowrap" }}><Badge color={o.status === "CONTACTADA" ? "#dcfce7" : "#fee2e2"}>{o.status === "CONTACTADA" ? "Contactado" : "Em aberto"}</Badge></td>
      <td data-label="Observações">
        <input defaultValue={o.notes ?? ""} placeholder="Observações…" aria-label="Observações" style={{ fontSize: 12, width: 160 }}
          onBlur={(e) => e.target.value !== (o.notes ?? "") && act(o.id, { action: "observacao", notes: e.target.value })} />
      </td>
      <td style={{ whiteSpace: "nowrap" }}>
        {o.status !== "CONTACTADA" && <button className="btn" style={{ fontSize: 12 }} onClick={() => act(o.id, { action: "contactado" })}>Contactado</button>}{" "}
        <button className="btn secondary" style={{ fontSize: 12 }} onClick={() => act(o.id, { action: "adiar" })}>Adiar 7 dias</button>
      </td>
    </>
  );
  const nomeCliente = (c: OppCliente) => (
    <button type="button" disabled={!onOpenClient} onClick={() => onOpenClient?.(c.id)} title={onOpenClient ? "Abrir ficha do cliente" : undefined}
      style={{ background: "none", border: 0, padding: 0, font: "inherit", fontWeight: 500, color: "var(--color-primary)", cursor: "pointer", textAlign: "left" }}>
      {c.name}
    </button>
  );

  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0, marginBottom: 4 }}>Clientes a contactar</h3>
        <p style={{ fontSize: 12, color: "var(--color-muted)", margin: "0 0 12px" }}>
          {data.dataUntil ? `Calculado com as encomendas importadas em Objetivos até ${dt(data.dataUntil)}.` : "Ainda não há encomendas importadas em Objetivos."}
        </p>
        {data.clientes.length > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            {([null, "ATRASADO", "QUEBRA", "PARADO"] as (MotivoCliente | null)[]).map((m) => (
              <button key={m ?? "todos"} type="button" aria-pressed={motivo === m} className={`btn${motivo === m ? "" : " secondary"}`}
                style={{ fontSize: 12 }} onClick={() => setMotivo(m)}>
                {m ? MOTIVO[m].label : "Todos"} ({m ? data.clientes.filter((o) => o.reasons.includes(m)).length : data.clientes.length})
              </button>
            ))}
          </div>
        )}
        {clientes.length === 0 ? <Empty>Sem clientes a contactar.</Empty> : (
          <div style={{ overflowX: "auto" }}>
            <table className="table table-cards" style={{ fontSize: 13 }}>
              <thead><tr><th>Cliente</th><th>Motivo</th><th>Última encomenda</th>
                <th title="Em quebra: diferença para o mesmo período do ano passado. Restantes: valor habitual de uma encomenda.">Valor em causa</th>
                <th>Comercial</th><th>Estado</th><th>Observações</th><th /></tr></thead>
              <tbody>
                {clientes.map((o) => (
                  <tr key={o.id}>
                    <td data-label="Cliente" className="cell-title">
                      <div>
                        {nomeCliente(o.client)}
                        <div style={{ fontSize: 12, color: "var(--color-muted)" }}>{o.client.mobile || o.client.phone || "Sem contacto"}</div>
                      </div>
                    </td>
                    <td data-label="Motivo">
                      <div style={{ minWidth: 0, whiteSpace: "normal" }}>
                        {o.reasons.map((m) => (
                          <div key={m} style={{ marginBottom: 2 }}>
                            <Badge color={MOTIVO[m].color}>{MOTIVO[m].label}</Badge>{" "}
                            <span style={{ fontSize: 12 }}>{motivoDetalhe(o, m)}</span>
                          </div>
                        ))}
                      </div>
                    </td>
                    <td data-label="Última encomenda">{dt(o.lastOrderAt)}</td>
                    <td data-label="Valor em causa" style={{ whiteSpace: "nowrap" }}>{eur(o.valueAtStake)}</td>
                    <td data-label="Comercial">{o.client.comercial ?? <span className="empty-val">Sem comercial</span>}</td>
                    {seguimento(o)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0, marginBottom: 8 }}>Artigos em atraso</h3>
        {data.limitations.map((l) => <div key={l} className="alert" style={{ fontSize: 12, marginBottom: 8 }}>{l}</div>)}
        {items.length === 0 ? (data.available && <Empty>Sem artigos em atraso.</Empty>) : (
          <div style={{ overflowX: "auto" }}>
            <table className="table table-cards" style={{ fontSize: 13 }}>
              <thead><tr><th>Cliente</th><th>Artigo</th><th>Última compra</th><th>Prevista</th><th>Atraso</th><th>Estado</th><th>Observações</th><th /></tr></thead>
              <tbody>
                {items.map((o) => (
                  <tr key={o.id}>
                    <td data-label="Cliente" className="cell-title">{nomeCliente(o.client)}</td>
                    <td data-label="Artigo">{o.articleName}</td>
                    <td data-label="Última compra">{dt(o.lastPurchaseAt)}</td>
                    <td data-label="Prevista">{dt(o.expectedAt)}</td>
                    <td data-label="Atraso">{o.daysLate} d</td>
                    {seguimento(o)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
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
