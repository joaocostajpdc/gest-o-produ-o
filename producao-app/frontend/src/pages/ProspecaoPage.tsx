import React, { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { FeatureTestBanner } from "../components/FeatureTestBanner";
import { useAuth } from "../contexts/AuthContext";
import { useFeature } from "../contexts/FeaturesContext";
import { Badge, Detail, dt, Empty, eur, NotesPanel, Section, useClientData } from "./ClientesPage";

// ---------------------------------------------------------------------------
// Comercial › Prospeção (2026-12-23): potenciais clientes, com ficha lateral
// de orçamentos e notas como nos Clientes. Requer feature "prospecao".
// ---------------------------------------------------------------------------

type Prospect = {
  id: string; name: string; taxNumber: string | null; contactName: string | null; email: string | null; phone: string | null;
  zone: string | null; source: string | null; status: string; nextAction: string | null; nextActionAt: string | null;
  ownerId: string; ownerName: string | null;
};
type Lista = { items: Prospect[]; owners: { id: string; name: string }[]; canCreate: boolean };
type Orc = { id: string; num: string | null; date: string | null; estado: string | null; cliente: string | null; base: number | null; linked: boolean };

const STATUS: Record<string, { label: string; color: string }> = {
  NOVO: { label: "Novo", color: "#e5e7eb" },
  CONTACTADO: { label: "Contactado", color: "#dbeafe" },
  VISITA: { label: "Visita marcada", color: "#ede9fe" },
  PROPOSTA: { label: "Proposta enviada", color: "#fef3c7" },
  GANHO: { label: "Ganho", color: "#dcfce7" },
  PERDIDO: { label: "Perdido", color: "#fee2e2" },
};
const isClosed = (s: string) => s === "GANHO" || s === "PERDIDO";
const localToday = () => new Date().toLocaleDateString("sv-SE");
const isLate = (p: Prospect) => !isClosed(p.status) && !!p.nextActionAt && p.nextActionAt.slice(0, 10) < localToday();
const msgOf = (e: unknown) => (e instanceof Error ? e.message : "Erro.");

export function ProspecaoPage() {
  const feature = useFeature("prospecao");
  const [data, setData] = useState<Lista | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [owner, setOwner] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  async function load() {
    try { setData(await api.get<Lista>("/prospects")); setError(null); } catch (e) { setError(msgOf(e)); }
  }
  useEffect(() => { if (feature.available) load(); }, [feature.available]);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.items ?? []).filter((p) =>
      (!status || p.status === status) && (!owner || p.ownerId === owner) &&
      (!t || [p.name, p.taxNumber, p.contactName, p.email, p.phone, p.zone].join(" ").toLowerCase().includes(t)));
  }, [data, q, status, owner]);
  const selected = data?.items.find((p) => p.id === selectedId) ?? null;

  if (!feature.available) return feature.loading ? null : <div className="card"><Empty>Prospeção não disponível.</Empty></div>;

  return (
    <div>
      <FeatureTestBanner featureKey="prospecao" label="a Prospeção" />
      <div className="page-header">
        <div>
          <h2>Prospeção</h2>
          <p className="page-header-sub">Potenciais clientes, com os respetivos orçamentos e notas.</p>
        </div>
        {data?.canCreate && <button className="btn btn-primary" onClick={() => { setSelectedId(null); setCreating(true); }}>Novo contacto</button>}
      </div>

      <div className="card filters-card" style={{ marginBottom: 16 }}>
        <div className="form-grid" style={{ gridTemplateColumns: `2fr 1fr ${data?.owners.length ? "1fr " : ""}auto` }}>
          <div className="form-group">
            <label>Pesquisa</label>
            <input type="text" placeholder="Nome, NIF, contacto, zona…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="form-group">
            <label>Estado</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Todos</option>
              {Object.entries(STATUS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
            </select>
          </div>
          {!!data?.owners.length && (
            <div className="form-group">
              <label>Responsável</label>
              <select value={owner} onChange={(e) => setOwner(e.target.value)}>
                <option value="">Todos</option>
                {data.owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </div>
          )}
          <div className="form-group filters-clear">
            <button type="button" className="btn secondary" disabled={!q && !status && !owner} onClick={() => { setQ(""); setStatus(""); setOwner(""); }}>Limpar filtros</button>
          </div>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="card">
        <div style={{ marginBottom: 8, fontSize: 13, color: "var(--color-muted)" }}>
          {data ? `${rows.length} contacto${rows.length !== 1 ? "s" : ""}` : "A carregar…"}
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="table table-cards">
            <thead><tr><th>Nome</th><th>Contacto</th><th>Zona</th><th>Responsável</th><th>Próxima ação</th><th>Estado</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} style={{ cursor: "pointer" }} className={p.id === selectedId ? "client-row-selected" : undefined}
                  onClick={() => { setCreating(false); setSelectedId(p.id === selectedId ? null : p.id); }}>
                  <td data-label="Nome" className="cell-title"><span style={{ fontWeight: 500 }}>{p.name}</span></td>
                  <td data-label="Contacto" style={{ fontSize: 13 }}>
                    {p.contactName && <div>{p.contactName}</div>}
                    {p.phone && <div>{p.phone}</div>}
                    {!p.contactName && !p.phone && <span className="empty-val">Sem contacto</span>}
                  </td>
                  <td data-label="Zona">{p.zone ?? <span className="empty-val">Sem zona</span>}</td>
                  <td data-label="Responsável">{p.ownerName ?? "—"}</td>
                  <td data-label="Próxima ação" style={{ fontSize: 13 }}>
                    {p.nextAction || p.nextActionAt ? (
                      <>
                        {p.nextAction}
                        {p.nextActionAt && <div style={{ color: isLate(p) ? "#DC2626" : "var(--color-muted)", fontWeight: isLate(p) ? 600 : undefined }}>{dt(p.nextActionAt)}{isLate(p) && " (em atraso)"}</div>}
                      </>
                    ) : <span className="empty-val">Por marcar</span>}
                  </td>
                  <td data-label="Estado"><Badge color={STATUS[p.status]?.color}>{STATUS[p.status]?.label ?? p.status}</Badge></td>
                </tr>
              ))}
              {data && rows.length === 0 && (
                <tr><td colSpan={6} style={{ textAlign: "center", color: "var(--color-muted)", padding: "24px 0" }}>
                  {data.items.length ? "Nenhum contacto corresponde aos filtros." : "Ainda não há contactos de prospeção."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {(creating || selected) && (
        <ProspectFicha
          key={creating ? "novo" : selected!.id}
          prospect={creating ? null : selected}
          owners={data?.owners ?? []}
          onClose={() => { setCreating(false); setSelectedId(null); }}
          onSaved={async (id) => { await load(); setCreating(false); setSelectedId(id); }}
        />
      )}
    </div>
  );
}

function ProspectFicha({ prospect, owners, onClose, onSaved }: {
  prospect: Prospect | null; owners: Lista["owners"]; onClose: () => void; onSaved: (id: string | null) => Promise<void>;
}) {
  const [editing, setEditing] = useState(!prospect);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key === "Escape" && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function remove() {
    if (!prospect || !confirm(`Eliminar "${prospect.name}" e as suas notas? Os orçamentos não são apagados.`)) return;
    try { await api.delete(`/prospects/${prospect.id}`); await onSaved(null); } catch (e) { setErr(msgOf(e)); }
  }
  async function changeStatus(status: string) {
    try { await api.patch(`/prospects/${prospect!.id}`, { status }); await onSaved(prospect!.id); setErr(null); } catch (e) { setErr(msgOf(e)); }
  }

  return (
    <aside className="client-drawer" role="dialog" aria-label={prospect ? `Ficha de ${prospect.name}` : "Novo contacto"}>
      <div className="client-drawer-head">
        <h3 title={prospect?.name}>{prospect?.name ?? "Novo contacto"}</h3>
        {prospect && !editing && <button className="btn" onClick={() => setEditing(true)}>Editar</button>}
        {prospect && !editing && <button className="btn" onClick={remove}>Eliminar</button>}
        <button className="btn" onClick={onClose} title="Fechar (Esc)">Fechar</button>
      </div>
      {err && <div className="alert alert-error">{err}</div>}
      <div className="card">
        {editing ? (
          <ProspectForm prospect={prospect} owners={owners} onCancel={prospect ? () => setEditing(false) : onClose}
            onSaved={async (id) => { await onSaved(id); setEditing(false); }} />
        ) : prospect && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: "8px 24px" }}>
            <div className="form-group" style={{ margin: 0 }}>
              <label>Estado</label>
              <select value={prospect.status} onChange={(e) => changeStatus(e.target.value)}>
                {Object.entries(STATUS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
              </select>
            </div>
            <Detail label="Próxima ação" value={prospect.nextAction} />
            <Detail label="Data da próxima ação" value={prospect.nextActionAt ? `${dt(prospect.nextActionAt)}${isLate(prospect) ? " (em atraso)" : ""}` : null} />
            <Detail label="Pessoa de contacto" value={prospect.contactName} />
            <Detail label="Telefone" value={prospect.phone} />
            <Detail label="Email" value={prospect.email} />
            <Detail label="NIF" value={prospect.taxNumber} />
            <Detail label="Zona" value={prospect.zone} />
            <Detail label="Origem" value={prospect.source} />
            <Detail label="Responsável" value={prospect.ownerName} />
          </div>
        )}
      </div>
      {prospect && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", gap: 12, marginTop: 12, alignItems: "start" }}>
          <ProspectQuotes prospect={prospect} />
          <NotesPanel ownerId={prospect.id} base={`/prospects/${prospect.id}/notas`} title="Notas" />
        </div>
      )}
    </aside>
  );
}

const FIELDS: [keyof Prospect, string, string?][] = [
  ["contactName", "Pessoa de contacto"],
  ["phone", "Telefone", "tel"],
  ["email", "Email", "email"],
  ["taxNumber", "NIF"],
  ["zone", "Zona"],
  ["source", "Origem"],
  ["nextAction", "Próxima ação"],
  ["nextActionAt", "Data da próxima ação", "date"],
];

function ProspectForm({ prospect, owners, onCancel, onSaved }: {
  prospect: Prospect | null; owners: Lista["owners"]; onCancel: () => void; onSaved: (id: string) => Promise<void>;
}) {
  const { user } = useAuth();
  const [form, setForm] = useState<Record<string, string>>(() => ({
    name: prospect?.name ?? "",
    ownerId: prospect?.ownerId ?? user?.id ?? "",
    ...Object.fromEntries(FIELDS.map(([k]) => [k, k === "nextActionAt" ? prospect?.nextActionAt?.slice(0, 10) ?? "" : prospect?.[k] ?? ""])),
  }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const { ownerId, ...rest } = form;
    const body = { ...rest, nextActionAt: form.nextActionAt || null, ...(owners.length && ownerId !== prospect?.ownerId ? { ownerId } : {}) };
    try {
      const saved = prospect ? await api.patch<Prospect>(`/prospects/${prospect.id}`, body) : await api.post<Prospect>("/prospects", body);
      await onSaved(saved.id);
    } catch (e2) { setErr(msgOf(e2)); setBusy(false); }
  }

  return (
    <form onSubmit={submit}>
      {err && <div className="alert alert-error">{err}</div>}
      <div className="form-group">
        <label htmlFor="pr-name">Nome / empresa *</label>
        <input id="pr-name" autoFocus required maxLength={200} value={form.name} onChange={set("name")} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: "0 16px" }}>
        {FIELDS.map(([k, label, type]) => (
          <div className="form-group" key={k}>
            <label htmlFor={`pr-${k}`}>{label}</label>
            <input id={`pr-${k}`} type={type ?? "text"} value={form[k]} onChange={set(k)} placeholder={k === "source" ? "Ex.: feira, recomendação, site…" : undefined} />
          </div>
        ))}
        {owners.length > 0 && (
          <div className="form-group">
            <label htmlFor="pr-owner">Responsável</label>
            <select id="pr-owner" value={form.ownerId} onChange={set("ownerId")}>
              {!owners.some((o) => o.id === form.ownerId) && <option value={form.ownerId}>{prospect?.ownerName ?? "—"}</option>}
              {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </div>
        )}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn btn-primary" disabled={busy || !form.name.trim()}>Guardar</button>
        <button type="button" className="btn" onClick={onCancel}>Cancelar</button>
      </div>
    </form>
  );
}

function ProspectQuotes({ prospect }: { prospect: Prospect }) {
  const navigate = useNavigate();
  const orcFt = useFeature("orcamentos");
  const [reload, setReload] = useState(0);
  const base = `/prospects/${prospect.id}/orcamentos`;
  const { data, error } = useClientData<{ items: Orc[]; available: Orc[] }>(prospect.id, base, reload);
  const [err, setErr] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>) {
    try { await fn(); setErr(null); setReload((r) => r + 1); } catch (e) { setErr(msgOf(e)); }
  }
  // o id é definido aqui para que recarregar a página de Orçamentos não crie outro
  const create = (tipo: string) => navigate(`/orcamentos?novo=${tipo}&id=p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}&prospeto=${prospect.id}`);

  return (
    <Section title="Orçamentos" count={data?.items.length}>
      {(error || err) && <div className="alert alert-error">{error || err}</div>}
      {orcFt.available && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
          <button className="btn btn-primary" style={{ fontSize: 12 }} onClick={() => create("paineis")}>+ Painéis</button>
          <button className="btn btn-primary" style={{ fontSize: 12 }} onClick={() => create("chapas")}>+ Chapas quinadas</button>
          {!!data?.available.length && (
            <select aria-label="Associar orçamento existente" style={{ fontSize: 12, flex: 1, minWidth: 160 }} value=""
              onChange={(e) => { const id = e.target.value; if (id) run(() => api.put(`${base}/${encodeURIComponent(id)}`)); }}>
              <option value="">Associar existente…</option>
              {data.available.map((o) => <option key={o.id} value={o.id}>{o.num ?? "Sem nº"} · {o.cliente || "sem cliente"} · {eur(o.base)}</option>)}
            </select>
          )}
        </div>
      )}
      {!data ? !error && <Empty>A carregar…</Empty> : data.items.length === 0 ? <Empty>Sem orçamentos para este contacto.</Empty> : (
        <div style={{ overflowX: "auto" }}>
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th>Nº</th><th>Data</th><th>Estado</th><th style={{ textAlign: "right" }}>Base</th><th /></tr></thead>
            <tbody>
              {data.items.map((o) => (
                <tr key={o.id}>
                  <td>{orcFt.available ? <Link to={`/orcamentos?abrir=${encodeURIComponent(o.id)}`}>{o.num ?? "Abrir"}</Link> : o.num ?? "—"}</td>
                  <td>{dt(o.date)}</td>
                  <td>{o.estado ?? "—"}</td>
                  <td style={{ textAlign: "right" }}>{eur(o.base)}</td>
                  <td style={{ textAlign: "right" }}>
                    {o.linked
                      ? <button className="btn" style={{ fontSize: 11, padding: "1px 6px" }} onClick={() => run(() => api.delete(`${base}/${encodeURIComponent(o.id)}`))}>Desassociar</button>
                      : <span style={{ fontSize: 11, color: "var(--color-muted)" }}>pelo NIF</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
