import { useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../contexts/AuthContext";
import { useFeatures } from "../contexts/FeaturesContext";
import { AuthUser, FeatureState, UserRole } from "../types";
import { Grupo, PARTES } from "../accessParts";
import { ate, DuracaoAcesso, PedidosLista, useAccessRequests } from "../components/AccessRequests";

// ============================================================================
// Acessos (pedido do utilizador de 2026-10-27: "uma atualização onde eu
// consiga gerir melhor na app o que cada um tem acesso"). Uma tabela com
// cada parte da Central numa linha e cada pessoa numa coluna: um clique dá
// ou tira o acesso a essa pessoa. Também se dá/tira a todos e se muda o
// perfil. Só o administrador.
// 2026-12-23: o acesso dá-se por partes (páginas e separadores, com os nomes
// e a ordem do menu); as funcionalidades de detalhe ficam à parte, fechadas.
// 2026-12-24: ao dar acesso escolhe-se até quando, e os pedidos aparecem em cima.
// ============================================================================

type U = AuthUser & { active?: boolean };
const ROLE_LABEL: Record<UserRole, string> = {
  ADMINISTRADOR: "Administrador",
  SUPERVISOR: "Supervisor",
  OPERARIO: "Operário",
};

function initials(name: string) {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase() || "?";
}

function estado(f: FeatureState) {
  if (f.restricted) return { label: "Restrito", cls: "restrito", hint: "Só quem escolheres. Nunca abre para todos." };
  if (f.released) return { label: "Todos", cls: "todos", hint: "Disponível para toda a equipa." };
  return { label: "Escolhidos", cls: "teste", hint: "Só os administradores e quem escolheres." };
}

export function AcessosPage() {
  const { user } = useAuth();
  const { features, setAccess, refresh } = useFeatures();
  const [users, setUsers] = useState<U[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pedidos = useAccessRequests();
  const [dar, setDar] = useState<{ f: FeatureState; u: U } | null>(null);
  const [pessoa, setPessoa] = useState<string>("todas");

  const loadUsers = () => api.get<U[]>("/users").then(setUsers).catch(() => undefined);
  useEffect(() => {
    loadUsers();
  }, []);

  const ativos = useMemo(
    () =>
      users
        .filter((u) => u.active)
        .sort((a, b) => (a.role === "ADMINISTRADOR" ? -1 : 0) - (b.role === "ADMINISTRADOR" ? -1 : 0) || a.name.localeCompare(b.name)),
    [users]
  );
  const colunas = pessoa === "todas" ? ativos : ativos.filter((u) => u.id === pessoa);

  const byKey = new Map(features.map((f) => [f.key, f]));
  const rotulos = new Map(PARTES.flatMap((g) => g.rows));
  const nome = (f: FeatureState) => rotulos.get(f.key) ?? f.name;
  const partes = features.filter((f) => rotulos.has(f.key));
  // As áreas feitas de separadores não aparecem: cada separador tem a sua linha.
  const detalhes = features.filter((f) => !rotulos.has(f.key) && !f.parts);

  if (user?.role !== "ADMINISTRADOR") return <Navigate to="/" replace />;

  async function run(id: string, fn: () => Promise<unknown>) {
    setBusy(id);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível guardar.");
    } finally {
      setBusy(null);
    }
  }

  // Acesso temporário em vigor (data em que acaba).
  function temporario(f: FeatureState, u: U) {
    if (u.role === "ADMINISTRADOR" || (f.released && !f.restricted) || f.testerUserIds?.includes(u.id)) return undefined;
    return pedidos.temporary.find((t) => t.userId === u.id && t.featureKey === f.key)?.expiresAt;
  }

  function toggle(f: FeatureState, u: U) {
    const cur = f.testerUserIds ?? [];
    if (f.released && !f.restricted) {
      // Está para todos: tirar a uma pessoa passa a parte a "escolhidos",
      // com todas as outras já marcadas.
      if (!window.confirm(`Tirar "${nome(f)}" a ${u.name}? As outras pessoas mantêm o acesso, mas quem entrar de novo só o tem se lho deres.`)) return;
      const outros = ativos.filter((x) => x.role !== "ADMINISTRADOR" && x.id !== u.id).map((x) => x.id);
      run(`${f.key}:${u.id}`, () => setAccess(f.key, { released: false, testerUserIds: outros }));
      return;
    }
    if (cur.includes(u.id)) {
      run(`${f.key}:${u.id}`, () => setAccess(f.key, { testerUserIds: cur.filter((x) => x !== u.id) }));
      return;
    }
    const fim = temporario(f, u);
    if (fim) {
      if (!window.confirm(`${u.name} tem "${nome(f)}" até ${ate(fim)}. Tirar já?`)) return;
      run(`${f.key}:${u.id}`, async () => {
        await api.delete(`/access-requests/acesso/${u.id}/${f.key}`);
        await pedidos.reload();
      });
      return;
    }
    setDar({ f, u });
  }

  function darAcesso(until: string | null) {
    if (!dar) return;
    const { f, u } = dar;
    setDar(null);
    run(`${f.key}:${u.id}`, async () => {
      await api.put("/access-requests/acesso", { userId: u.id, key: f.key, until });
      await Promise.all([pedidos.reload(), refresh()]);
    });
  }

  function toggleTodos(f: FeatureState) {
    const msg = f.released
      ? `Tirar "${nome(f)}" a toda a equipa? Fica só para os administradores, até escolheres pessoa a pessoa.`
      : `Dar "${nome(f)}" a toda a equipa?`;
    if (!window.confirm(msg)) return;
    run(`${f.key}:todos`, async () => {
      await setAccess(f.key, f.released ? { released: false, testerUserIds: [] } : { released: true });
      await pedidos.reload();
    });
  }

  function mudarPerfil(u: U, role: UserRole) {
    if (role === u.role) return;
    if (u.id === user?.id) {
      setError("Não podes mudar o teu próprio perfil aqui.");
      return;
    }
    if (!window.confirm(`Mudar ${u.name} para ${ROLE_LABEL[role]}?`)) return;
    run(`perfil:${u.id}`, async () => {
      await api.put(`/users/${u.id}`, { role });
      await loadUsers();
    });
  }

  function temAcesso(f: FeatureState, u: U) {
    if (u.role === "ADMINISTRADOR") return true;
    if (f.released && !f.restricted) return true;
    return (f.testerUserIds ?? []).includes(u.id) || !!temporario(f, u);
  }

  const tabela = (grupos: Grupo[], total: boolean) => (
    <div className="card acessos-card">
      <div className="acessos-scroll">
        <table className="acessos-table">
          <thead>
            <tr>
              <th className="ac-feat">Parte</th>
              <th className="ac-estado">Para quem</th>
              {colunas.map((u) => (
                <th key={u.id} className="ac-user">
                  <span className="ac-avatar" aria-hidden="true">{initials(u.name)}</span>
                  <span className="ac-name">{u.name}</span>
                  <select
                    className="ac-role"
                    value={u.role}
                    disabled={busy === `perfil:${u.id}` || u.id === user?.id}
                    onChange={(e) => mudarPerfil(u, e.target.value as UserRole)}
                    aria-label={`Perfil de ${u.name}`}
                  >
                    {(Object.keys(ROLE_LABEL) as UserRole[]).map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </select>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grupos.map((g) => {
              const rows = g.rows.map(([k]) => byKey.get(k)).filter(Boolean) as FeatureState[];
              if (!rows.length) return null;
              return [
                <tr key={`g-${g.title}`} className="ac-group">
                  <td colSpan={2 + colunas.length}>{g.title}</td>
                </tr>,
                ...rows.map((f) => {
                  const st = estado(f);
                  return (
                    <tr key={f.key}>
                      <td className="ac-feat">{nome(f)}</td>
                      <td className="ac-estado">
                        <span className={`ac-pill ${st.cls}`} title={st.hint}>{st.label}</span>
                        {!f.restricted && (
                          <button
                            type="button"
                            className="ac-link"
                            disabled={!!busy?.startsWith(`${f.key}:`)}
                            onClick={() => toggleTodos(f)}
                          >
                            {f.released ? "Tirar a todos" : "Dar a todos"}
                          </button>
                        )}
                      </td>
                      {colunas.map((u) => {
                        const admin = u.role === "ADMINISTRADOR";
                        const porTodos = !admin && f.released && !f.restricted;
                        const tem = temAcesso(f, u);
                        const fim = temporario(f, u);
                        return (
                          <td key={u.id} className="ac-cell">
                            <button
                              type="button"
                              className={`ac-check${tem ? (admin || porTodos ? " todos" : " sim") : ""}`}
                              disabled={admin || !!busy?.startsWith(`${f.key}:`)}
                              aria-pressed={tem}
                              aria-label={`${nome(f)} — ${u.name}: ${tem ? "tem acesso" : "sem acesso"}`}
                              title={
                                admin
                                  ? "Administrador: vê sempre tudo"
                                  : porTodos
                                    ? `Está para todos. Carrega para tirar a ${u.name}`
                                    : tem
                                      ? `Tirar acesso a ${u.name}`
                                      : `Dar acesso a ${u.name}`
                              }
                              onClick={() => toggle(f, u)}
                            >
                              {tem && (
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M5 12.5 10 17 19 7" />
                                </svg>
                              )}
                            </button>
                            {fim && <span className="ac-ate">até {ate(fim)}</span>}
                          </td>
                        );
                      })}
                    </tr>
                  );
                }),
              ];
            })}
            {total && (
              <tr className="ac-total">
                <td className="ac-feat">Total de partes</td>
                <td />
                {colunas.map((u) => (
                  <td key={u.id} className="ac-cell">
                    {partes.filter((f) => temAcesso(f, u)).length}/{partes.length}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className="acessos">
      <div className="page-header">
        <h2>Acessos</h2>
      </div>
      <p className="muted acessos-intro">
        Cada linha é uma parte da Central (página ou separador) e cada coluna uma pessoa. Carrega no quadrado para dar ou tirar o acesso a essa pessoa.
        Os administradores veem sempre tudo. Quem não tem uma parte vê-a com um cadeado e pode pedir-te acesso.
      </p>

      <div className="acessos-tools">
        <label>
          Ver
          <select value={pessoa} onChange={(e) => setPessoa(e.target.value)}>
            <option value="todas">Todas as pessoas</option>
            {ativos.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
        <div className="acessos-legenda">
          <span><i className="ac-dot sim" /> tem acesso</span>
          <span><i className="ac-dot todos" /> tem porque está para todos</span>
          <span><i className="ac-dot nao" /> não tem</span>
        </div>
      </div>

      {error && <p className="error-text">{error}</p>}

      {dar && (
        <div className="plan-modal-backdrop" onClick={() => setDar(null)}>
          <div className="plan-modal" role="dialog" aria-modal="true" aria-label="Dar acesso" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>
              Dar “{nome(dar.f)}” a {dar.u.name}
            </h3>
            <DuracaoAcesso onEscolher={darAcesso} />
            <button type="button" className="btn secondary" style={{ marginTop: 14 }} onClick={() => setDar(null)}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      {pedidos.pending.length > 0 && (
        <div className="card">
          <h4 style={{ marginTop: 0 }}>Pedidos de acesso ({pedidos.pending.length})</h4>
          <PedidosLista />
        </div>
      )}

      {tabela(PARTES, true)}

      {detalhes.length > 0 && (
        <details className="acessos-detalhes">
          <summary>Funcionalidades de detalhe e em teste ({detalhes.length})</summary>
          <p className="muted">Pormenores dentro das páginas e novidades por aprovar. No dia a dia não precisas de mexer aqui.</p>
          {tabela([{ title: "Detalhes", rows: detalhes.map((f) => [f.key, f.name]) }], false)}
        </details>
      )}
      <p className="muted acessos-nota">
        Em Clientes, cada comercial só vê os clientes que lhe deste em Clientes › Atribuições, mesmo com acesso ao separador.
      </p>
    </div>
  );
}
